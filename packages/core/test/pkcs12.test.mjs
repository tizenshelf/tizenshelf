import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The fixtures are throw-away identities; fixtures/README.md says how each one
// was made.
const require = createRequire(import.meta.url);
const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const { readPkcs12 } = require("../dist/index.js");
const identities = JSON.parse(readFileSync(path.join(fixtureDir, "identities.json"), "utf8"));
const { password } = identities;

function fixture(...parts) {
  return readFileSync(path.join(fixtureDir, ...parts));
}

function assertUsableIdentity(identity, expectedChain) {
  assert.deepEqual(
    identity.chain.map((der) => der.toString("base64")),
    expectedChain
  );
  assert.match(identity.keyPem, /^-----BEGIN PRIVATE KEY-----\n/);
  const signature = crypto.createSign("RSA-SHA512").update("x").sign(identity.keyPem);
  const leafPem = new crypto.X509Certificate(identity.chain[0]).toString();
  assert.ok(crypto.createVerify("RSA-SHA512").update("x").verify(leafPem, signature));
}

test("reads forge default identity", () => {
  assertUsableIdentity(readPkcs12(fixture("author-forge.p12"), password), identities.author);
  assertUsableIdentity(
    readPkcs12(fixture("distributor-forge.p12"), password),
    identities.distributor
  );
});

test("reads openssl AES identity", () => {
  assertUsableIdentity(readPkcs12(fixture("author-openssl.p12"), password), identities.author);
});

test("reads a 3DES identity", () => {
  assertUsableIdentity(readPkcs12(fixture("author-3des.p12"), password), identities.author);
});

test("wrong password", () => {
  for (const name of ["author-forge.p12", "author-3des.p12"]) {
    assert.throws(
      () => readPkcs12(fixture(name), "not-the-password"),
      (error) => error.code === "BAD_PASSWORD",
      name
    );
  }
});

test("damaged data is reported as unsupported", () => {
  assert.throws(
    () => readPkcs12(fixture("author-forge.p12").subarray(0, 200), password),
    (error) => error.code === "UNSUPPORTED_IDENTITY_FORMAT"
  );
});

// Rewrites the two-byte round count that follows an algorithm identifier, so a
// real fixture stands in for a file written by another app.
function withRounds(p12, oidHex, rounds) {
  const copy = Buffer.from(p12);
  const oid = Buffer.from(oidHex, "hex");
  let i = copy.indexOf(oid) + oid.length;
  while (!(copy[i] === 0x02 && copy[i + 1] === 0x02)) i += 1;
  copy.writeUInt16BE(rounds, i + 2);
  return copy;
}

const PBE_3DES_OID = "2a864886f70d010c0103";

test("a PBKDF2 round count far above any real identity is refused before it runs", (t) => {
  // author-slow.p12: openssl, AES-128-CBC, 300000 rounds.
  const derive = t.mock.method(crypto, "pbkdf2Sync");
  assert.throws(
    () => readPkcs12(fixture("author-slow.p12"), password),
    (error) => error.code === "UNSUPPORTED_IDENTITY_FORMAT" && /round count/.test(error.message)
  );
  assert.equal(derive.mock.callCount(), 0);
});

test("a 3DES round count above the cap is refused, the stock count is read", () => {
  const stock = fixture("author-3des.p12");
  assert.ok(readPkcs12(withRounds(stock, PBE_3DES_OID, 2048), password).chain.length > 0);
  // A changed count derives another key: the cap is checked before any derivation.
  assert.throws(
    () => readPkcs12(withRounds(stock, PBE_3DES_OID, 10000), password),
    (error) => error.code === "BAD_PASSWORD"
  );
  assert.throws(
    () => readPkcs12(withRounds(stock, PBE_3DES_OID, 10001), password),
    (error) => error.code === "UNSUPPORTED_IDENTITY_FORMAT" && /round count/.test(error.message)
  );
});

test("a missing password is a wrong password, not a crash", () => {
  for (const name of ["author-forge.p12", "author-3des.p12"]) {
    for (const missing of [undefined, null, ""]) {
      assert.throws(
        () => readPkcs12(fixture(name), missing),
        (error) => error.code === "BAD_PASSWORD",
        name
      );
    }
  }
});

test("a wrong password is also caught with the SHA-256 PBKDF2 of openssl", () => {
  assert.throws(
    () => readPkcs12(fixture("author-openssl.p12"), "not-the-password"),
    (error) => error.code === "BAD_PASSWORD"
  );
});

// A PKCS#12 file built in the test, the way other apps may write one: DER elements, object
// identifiers and the bags around a key and a certificate.
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const length =
    body.length < 0x80
      ? [body.length]
      : body.length < 0x100
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const oid = (text) => {
  const [first, second, ...rest] = text.split(".").map(Number);
  const bytes = [first * 40 + second];
  for (const part of rest) {
    const group = [part & 0x7f];
    for (let value = part >> 7; value; value >>= 7) group.unshift((value & 0x7f) | 0x80);
    bytes.push(...group);
  }
  return der(0x06, Buffer.from(bytes));
};
const seq = (...parts) => der(0x30, ...parts);
const explicit = (...parts) => der(0xa0, ...parts);
const octets = (data) => der(0x04, data);
const int = (value) => der(0x02, Buffer.from(value < 0x80 ? [value] : [value >> 8, value & 0xff]));
const DATA = "1.2.840.113549.1.7.1";
const bag = (id, value) => seq(oid(id), explicit(value));
const keyBag = (pkcs8) => bag("1.2.840.113549.1.12.10.1.1", pkcs8);
const certBag = (certificate, type = "1.2.840.113549.1.9.22.1") =>
  bag("1.2.840.113549.1.12.10.1.3", seq(oid(type), explicit(octets(certificate))));
const content = (...bags) => seq(oid(DATA), explicit(octets(seq(...bags))));
const pfx = (contents, authSafeType = DATA) =>
  seq(int(3), seq(oid(authSafeType), explicit(octets(seq(...contents)))));
// A shrouded key bag with PBES2: PBKDF2 (optionally with a named PRF) and a cipher by OID.
function shrouded(plain, options = {}) {
  const {
    kdf = "1.2.840.113549.1.5.12",
    prf,
    cipher = "2.16.840.1.101.3.4.1.42",
    scheme = "1.2.840.113549.1.5.13"
  } = options;
  const salt = Buffer.alloc(8, 7);
  const iv = Buffer.alloc(16, 9);
  const key = crypto.pbkdf2Sync(password, salt, 2048, 32, prf ? "sha256" : "sha1");
  const cipherText = crypto.createCipheriv("aes-256-cbc", key, iv);
  const encrypted = Buffer.concat([cipherText.update(plain), cipherText.final()]);
  const kdfParams = seq(octets(salt), int(2048), ...(prf ? [seq(oid(prf), der(0x05))] : []));
  const algorithm = seq(oid(scheme), seq(seq(oid(kdf), kdfParams), seq(oid(cipher), octets(iv))));
  return bag("1.2.840.113549.1.12.10.1.2", seq(algorithm, octets(encrypted)));
}

const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" });
const leaf = Buffer.from(identities.author[0], "base64");
const unsupported = (message) => (error) =>
  error.code === "UNSUPPORTED_IDENTITY_FORMAT" && message.test(error.message);

test("a plain key bag and a PBES2 key with a named PRF are read; other certificates are skipped", () => {
  const sdsiCertificate = certBag(Buffer.from("not x509"), "1.2.840.113549.1.9.22.2");
  for (const keyPart of [
    keyBag(pkcs8),
    shrouded(pkcs8, { prf: "1.2.840.113549.2.9" }),
    shrouded(pkcs8)
  ]) {
    const identity = readPkcs12(pfx([content(keyPart, sdsiCertificate, certBag(leaf))]), password);
    assert.deepEqual(identity.chain, [leaf]);
    assert.deepEqual(
      crypto.createPrivateKey(identity.keyPem).export({ type: "pkcs8", format: "der" }),
      pkcs8
    );
  }
});

test("a file without a key or a certificate, or with signed or encrypted parts, is unsupported", () => {
  const cases = [
    [pfx([content(certBag(leaf))]), /no private key/],
    [pfx([content(keyBag(pkcs8))]), /no certificate/],
    [pfx([content(keyBag(pkcs8), certBag(leaf))], "1.2.840.113549.1.7.2"), /Signed/],
    [
      pfx([seq(oid("1.2.840.113549.1.7.6"), explicit(seq())), content(keyBag(pkcs8))]),
      /Encrypted certificate bags/
    ]
  ];
  for (const [file, message] of cases) {
    assert.throws(() => readPkcs12(file, password), unsupported(message), String(message));
  }
});

test("a key encrypted with an unknown scheme, KDF, PRF or cipher is unsupported", () => {
  const cases = [
    [{ scheme: "1.2.840.113549.1.12.1.6" }, /Unsupported signing key encryption/],
    [{ kdf: "1.2.840.113549.1.5.99" }, /Only PBKDF2/],
    [{ prf: "1.2.840.113549.2.11" }, /PBKDF2 PRF/],
    [{ cipher: "1.2.840.113549.3.7" }, /signing key cipher/]
  ];
  for (const [options, message] of cases) {
    const file = pfx([content(shrouded(pkcs8, options), certBag(leaf))]);
    assert.throws(() => readPkcs12(file, password), unsupported(message), String(message));
  }
});

test("a key that decrypts to something other than a key is a wrong password", () => {
  const file = pfx([content(shrouded(Buffer.from("garbage, not DER")), certBag(leaf))]);
  assert.throws(
    () => readPkcs12(file, password),
    (error) => error.code === "BAD_PASSWORD"
  );
});

test("damaged DER is unsupported: lengths, a missing part, an unexpected tag", () => {
  const cases = [
    [Buffer.from([0x30]), /truncated/],
    [Buffer.from([0x30, 0x80, 0x00, 0x00]), /DER length/],
    [Buffer.from([0x30, 0x85, 0, 0, 0, 0, 1]), /DER length/],
    [seq(int(3)), /Unexpected DER structure/],
    [der(0x31, int(3)), /Unexpected DER structure/]
  ];
  for (const [file, message] of cases) {
    assert.throws(() => readPkcs12(file, password), unsupported(message), String(message));
  }
});
