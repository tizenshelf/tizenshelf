import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const { device } = require("../dist/index.js");
const { certificateDeviceIds, certificateNotAfter, parseDuid } = device;

// A DER subject alternative name URI ([6] IA5String).
const san = (value) => Buffer.concat([Buffer.from([0x86, value.length]), Buffer.from(value)]);

test("device ids are read from a certificate", () => {
  assert.deepEqual(
    certificateDeviceIds(
      Buffer.concat([Buffer.from([0x30, 0x10]), san("URN:tizen:deviceid=ABC123/+="), san("URN:x")])
    ),
    ["ABC123/+="]
  );
});

test("duid is parsed from getduid output", () => {
  assert.equal(parseDuid("\n  QWERTY0987  \n"), "QWERTY0987");
  assert.equal(parseDuid("0 getduid\nABCDEF123456XYZ\n"), "ABCDEF123456XYZ");
  assert.equal(parseDuid("short"), null);
  assert.equal(parseDuid(""), null);
});

test("the expiry of a certificate is read from its validity", () => {
  const fixtures = JSON.parse(readFileSync(path.join(fixtureDir, "identities.json"), "utf8"));
  for (const chain of [fixtures.author, fixtures.distributor]) {
    const leaf = Buffer.from(chain[0], "base64");
    const notAfter = certificateNotAfter(leaf);
    assert.ok(notAfter instanceof Date);
    assert.equal(notAfter.getTime(), Date.parse(new crypto.X509Certificate(leaf).validTo));
  }
  assert.equal(certificateNotAfter(Buffer.from("not a certificate")), null);
});

test("device ids come from a real certificate's subject alternative names", () => {
  const real = readFileSync(path.join(fixtureDir, "distributor-san.der"));
  assert.deepEqual(certificateDeviceIds(real), ["TESTDUID01"]);
  const fixtures = JSON.parse(readFileSync(path.join(fixtureDir, "identities.json"), "utf8"));
  // The throw-away forge distributor certificate names no TV, so it is not judged.
  assert.deepEqual(certificateDeviceIds(Buffer.from(fixtures.distributor[0], "base64")), []);
  assert.equal(
    certificateNotAfter(real).getTime(),
    Date.parse(new crypto.X509Certificate(real).validTo)
  );
});

test("a length byte shorter than the prefix, or past the end, names no device", () => {
  const short = Buffer.concat([Buffer.from([0x86, 5]), Buffer.from("URN:tizen:deviceid=ABC")]);
  assert.deepEqual(certificateDeviceIds(short), []);
  const past = Buffer.concat([Buffer.from([0x86, 0x7f]), Buffer.from("URN:tizen:deviceid=ABC")]);
  assert.deepEqual(certificateDeviceIds(past), []);
});

test("an error line is not a duid", () => {
  assert.equal(parseDuid("error: closed\n"), null);
  assert.equal(parseDuid("ABCDEF123456XYZ\nerror: closed\n"), null);
});

// A DER element; contents of 128 bytes or more get a two-byte long-form length.
const der = (tag, ...parts) => {
  const body = Buffer.concat(
    parts.map((part) => (typeof part === "string" ? Buffer.from(part) : part))
  );
  const length = body.length < 0x80 ? [body.length] : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
// Certificate > tbsCertificate > [version], serial, signature, issuer, validity { notBefore, notAfter }.
const certificate = ({ version = true, validity }) =>
  der(
    0x30,
    der(
      0x30,
      version ? der(0xa0, der(0x02, "\x02")) : Buffer.alloc(0),
      der(0x02, "\x01"),
      der(0x30, der(0x06, "x")),
      der(0x30, der(0x31, "issuer".repeat(30))),
      validity
    )
  );
const times = (notBefore, notAfter) => der(0x30, notBefore, notAfter);

test("the expiry is read from UTCTime and GeneralizedTime, with or without a version field", () => {
  const start = der(0x17, "200101000000Z");
  const expiry = (notAfter, version) =>
    certificateNotAfter(certificate({ version, validity: times(start, notAfter) }))?.toISOString();
  // UTCTime two-digit years: 50-99 are 19xx, 00-49 are 20xx; seconds may be left out.
  assert.equal(expiry(der(0x17, "491231235959Z"), true), "2049-12-31T23:59:59.000Z");
  assert.equal(expiry(der(0x17, "500101000000Z"), false), "1950-01-01T00:00:00.000Z");
  assert.equal(expiry(der(0x17, "4912312359Z"), true), "2049-12-31T23:59:00.000Z");
  assert.equal(expiry(der(0x18, "20511231235959Z"), true), "2051-12-31T23:59:59.000Z");
});

test("a certificate whose validity cannot be read has no expiry", () => {
  const start = der(0x17, "200101000000Z");
  const broken = [
    // notAfter is not a time, or a time in another format.
    certificate({ validity: times(start, der(0x04, "491231235959Z")) }),
    certificate({ validity: times(start, der(0x17, "2049-12-31Z")) }),
    // No notAfter, no notBefore, or no validity sequence at all.
    certificate({ validity: der(0x30, start) }),
    certificate({ validity: der(0x30) }),
    certificate({ validity: der(0x31, start, start) }),
    certificate({ validity: Buffer.alloc(0) }),
    // An outer element that is not a sequence, a tbsCertificate that is not one or is empty.
    der(0x31, der(0x30)),
    der(0x30, der(0x31)),
    der(0x30, der(0x30)),
    // Lengths that run past the end: a truncated header, an indefinite length, a five-byte
    // length and a long-form length cut short.
    Buffer.from([0x30]),
    Buffer.from([0x30, 0x80, 0x30, 0x00]),
    Buffer.from([0x30, 0x85, 0, 0, 0, 0, 4]),
    Buffer.from([0x30, 0x82, 0x01])
  ];
  for (const [index, cert] of broken.entries()) {
    assert.equal(certificateNotAfter(cert), null, "case " + index);
  }
});
