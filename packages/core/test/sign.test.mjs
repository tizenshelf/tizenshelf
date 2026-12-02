import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

// signer/author-signature.xml and signer/signature1.xml were written by
// NuvioTVSmart-Installer's packageSigner.js for signer/unsigned-widget.bin with
// the throw-away identities in fixtures/, so these tests pin the signer to the
// output the installer already ships.
const require = createRequire(import.meta.url);
const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const { readPkcs12, signCheckedWgt, signFiles, signWgt, zip } = require("../dist/index.js");
const { password } = JSON.parse(readFileSync(path.join(fixtureDir, "identities.json"), "utf8"));

function fixture(...parts) {
  return readFileSync(path.join(fixtureDir, ...parts));
}

const identity = {
  author: readPkcs12(fixture("author-forge.p12"), password),
  distributor: readPkcs12(fixture("distributor-forge.p12"), password)
};

function entryText(entries, name) {
  const entry = entries.find((item) => item.name === name);
  assert.ok(entry, `${name} is missing`);
  return zip.inflateEntry(entry).toString("utf8");
}

test("author signature matches installer byte for byte", () => {
  const signed = zip.readZip(signWgt(fixture("signer", "unsigned-widget.bin"), identity));
  assert.equal(
    entryText(signed, "author-signature.xml"),
    fixture("signer", "author-signature.xml").toString("utf8")
  );
});

test("distributor signature matches installer byte for byte", () => {
  const signed = zip.readZip(signWgt(fixture("signer", "unsigned-widget.bin"), identity));
  assert.equal(
    entryText(signed, "signature1.xml"),
    fixture("signer", "signature1.xml").toString("utf8")
  );
});

test("keeps other entries raw", () => {
  const source = zip.readZip(fixture("signer", "unsigned-widget.bin"));
  const signed = zip.readZip(signWgt(fixture("signer", "unsigned-widget.bin"), identity));
  source.forEach((entry) => {
    const copy = signed.find((item) => item.name === entry.name);
    assert.ok(copy, `${entry.name} was dropped`);
    assert.ok(copy.raw.equals(entry.raw), `${entry.name} was recompressed`);
  });
});

test("replaces old signatures", () => {
  const once = signWgt(fixture("signer", "unsigned-widget.bin"), identity);
  const withExtra = zip.writeZip(
    zip.readZip(once).concat([{ name: "signature2.xml", data: Buffer.from("<old/>") }])
  );
  const twice = zip.readZip(signWgt(withExtra, identity));
  const names = twice.map((entry) => entry.name);
  assert.equal(names.filter((name) => name === "author-signature.xml").length, 1);
  assert.equal(names.filter((name) => /^signature\d+\.xml$/.test(name)).length, 1);
  assert.equal(
    entryText(twice, "signature1.xml"),
    fixture("signer", "signature1.xml").toString("utf8")
  );
});

test("re-signing a signed widget gives the bytes of signing the unsigned one", () => {
  const unsigned = fixture("signer", "unsigned-widget.bin");
  const once = signWgt(unsigned, identity);
  assert.ok(signWgt(once, identity).equals(once));
});

test("signFiles gives the bytes of signing the archive of the same files", () => {
  const files = new Map([
    ["config.xml", Buffer.from("<widget/>")],
    ["a/", Buffer.alloc(0)],
    ["a/b/c.js", Buffer.from("1")],
    ["author-signature.xml", Buffer.from("old")],
    ["res/ïcon.png", Buffer.from([1, 2, 3])]
  ]);
  const archive = zip.writeZip([...files].map(([name, data]) => ({ name, data })));
  assert.ok(signFiles(files, identity).equals(signWgt(archive, identity)));
});

test("nested and non-ascii names are referenced URI-encoded, as the installer does", () => {
  const unsigned = zip.writeZip([
    { name: "config.xml", data: Buffer.from("<widget/>") },
    { name: "a/b/c.js", data: Buffer.from("1") },
    { name: "res/ïcon.png", data: Buffer.from([1, 2, 3]) }
  ]);
  const signed = zip.readZip(signWgt(unsigned, identity));
  const xml = entryText(signed, "author-signature.xml");
  const references = xml.match(/Reference URI="[^"]*"/g);
  // The installer encodes the whole name, so "/" becomes %2F (see
  // signer/signature1.xml, "js%2Fapp.js").
  assert.deepEqual(references, [
    'Reference URI="config.xml"',
    'Reference URI="a%2Fb%2Fc.js"',
    'Reference URI="res%2F%C3%AFcon.png"',
    'Reference URI="#prop"'
  ]);
  assert.deepEqual(
    signed.map((entry) => entry.name),
    ["signature1.xml", "author-signature.xml", "config.xml", "a/b/c.js", "res/ïcon.png"]
  );
});

test("signature verifies with the leaf certificate", () => {
  const signed = zip.readZip(signWgt(fixture("signer", "unsigned-widget.bin"), identity));
  const xml = entryText(signed, "author-signature.xml");
  const signedInfo = xml
    .slice(xml.indexOf("<SignedInfo>"), xml.indexOf("</SignedInfo>") + "</SignedInfo>".length)
    .replace("<SignedInfo>", '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">');
  const value = xml.match(/<SignatureValue>([\s\S]*?)<\/SignatureValue>/)[1].replace(/\s+/g, "");
  const leafPem = new crypto.X509Certificate(identity.author.chain[0]).toString();
  assert.ok(crypto.createVerify("RSA-SHA512").update(signedInfo).verify(leafPem, value, "base64"));
});

test("signCheckedWgt signs a sound archive like signWgt", async () => {
  const unsigned = fixture("signer", "unsigned-widget.bin");
  assert.ok((await signCheckedWgt(unsigned, identity)).equals(signWgt(unsigned, identity)));
});

test("signCheckedWgt rejects a zip bomb before inflating it", async () => {
  const bomb = Buffer.alloc(8 * 1024 * 1024);
  const archive = zip.writeZip([
    {
      name: "config.xml",
      method: 8,
      raw: zlib.deflateRawSync(bomb),
      size: 10,
      crc32: zip.crc32(bomb)
    }
  ]);
  await assert.rejects(signCheckedWgt(archive, identity), { code: "UNSUPPORTED_ZIP" });
});

test("every reference carries the digest of its file", () => {
  const files = [
    { name: "config.xml", data: Buffer.from("<widget/>") },
    { name: "empty.txt", data: Buffer.alloc(0) },
    { name: "res/ïcon & more.png", data: Buffer.from([0, 255, 1, 2]) }
  ];
  const unsigned = zip.writeZip(files.concat([{ name: "res/", data: Buffer.alloc(0) }]));
  const signed = zip.readZip(signWgt(unsigned, identity));
  const digestOf = (data) => crypto.createHash("sha512").update(data).digest("base64");
  const author = entryText(signed, "author-signature.xml");
  const distributor = entryText(signed, "signature1.xml");
  const references = (xml) =>
    [
      ...xml.matchAll(
        /<Reference URI="([^"#][^"]*)">[\s\S]*?<DigestValue>([\s\S]*?)<\/DigestValue>/g
      )
    ].map((match) => [decodeURIComponent(match[1]), match[2].replace(/\s+/g, "")]);
  assert.deepEqual(
    references(author),
    files.map((file) => [file.name, digestOf(file.data)])
  );
  // The distributor also signs the author signature itself, first.
  assert.deepEqual(references(distributor), [
    ["author-signature.xml", digestOf(Buffer.from(author))],
    ...files.map((file) => [file.name, digestOf(file.data)])
  ]);
});
