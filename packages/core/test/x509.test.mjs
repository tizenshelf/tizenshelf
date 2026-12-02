import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { x509 } = require("../dist/index.js");
const { parseCertificate, issuedBy, sanUris, isCodeSigning, verifyEcdsaSpki, utf8Extension } = x509;

// DER, built in the test: an element, an object identifier and the parts of a certificate.
const der = (tag, ...parts) => {
  const body = Buffer.concat(
    parts.map((part) => (typeof part === "string" ? Buffer.from(part) : part))
  );
  const length = body.length < 0x80 ? [body.length] : [0x82, body.length >> 8, body.length & 0xff];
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
const TRUE = der(0x01, Buffer.from([0xff]));
const FALSE = der(0x01, Buffer.from([0x00]));
const ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const SAN = "2.5.29.17";
const EKU = "2.5.29.37";
const BASIC = "2.5.29.19";
const CODE_SIGNING = "1.3.6.1.5.5.7.3.3";
const extension = (id, value, critical) =>
  seq(oid(id), ...(critical === undefined ? [] : [critical]), der(0x04, value));
const name = (text) => seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, text))));

const ca = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const leafKeys = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const spki = (keys) => keys.publicKey.export({ type: "spki", format: "der" });

// A certificate signed by `signer`; every part can be replaced to break it on purpose.
function certificate(options = {}) {
  const {
    version = der(0xa0, der(0x02, "\x02")),
    issuer = name("ca"),
    subject = name("leaf"),
    validity = seq(der(0x17, "260101000000Z"), der(0x17, "491231235959Z")),
    extensions = [],
    trailing = [],
    signer = ca.privateKey,
    keys = leafKeys,
    unusedBits = 0,
    algorithm = ECDSA_SHA256
  } = options;
  const tbs = seq(
    version,
    der(0x02, "\x01"),
    seq(oid(algorithm)),
    issuer,
    validity,
    subject,
    spki(keys),
    ...trailing,
    ...(extensions.length ? [der(0xa3, seq(...extensions))] : [])
  );
  const signature = crypto.sign("sha256", tbs, signer);
  return seq(tbs, seq(oid(algorithm)), der(0x03, Buffer.from([unusedBits]), signature));
}
const caCert = parseCertificate(
  certificate({ subject: name("ca"), version: Buffer.alloc(0), keys: ca })
);

test("a certificate is read: names, validity, key and extensions; its signature checks", () => {
  const data = certificate({
    extensions: [
      extension(SAN, seq(der(0x86, "https://github.com/a/b"), der(0x82, "dns.example"))),
      extension(EKU, seq(oid(CODE_SIGNING)), TRUE),
      extension("1.3.6.1.4.1.57264.1.8", der(0x0c, "https://token.actions.githubusercontent.com"))
    ],
    // An issuer unique id ([1]) sits before the extensions and is passed over.
    trailing: [der(0x81, "\x00\x01")]
  });
  const cert = parseCertificate(data);
  assert.equal(cert.notBefore, Date.UTC(2026, 0, 1));
  assert.equal(cert.notAfter, Date.UTC(2049, 11, 31, 23, 59, 59));
  assert.deepEqual(cert.publicKey, spki(leafKeys));
  assert.deepEqual(sanUris(cert), ["https://github.com/a/b"]);
  assert.equal(
    utf8Extension(cert, "1.3.6.1.4.1.57264.1.8"),
    "https://token.actions.githubusercontent.com"
  );
  assert.equal(isCodeSigning(cert), true);
  assert.equal(issuedBy(cert, caCert), true);
  // Another key, another issuer name or another algorithm is not the issuer.
  assert.equal(
    issuedBy(parseCertificate(certificate({ signer: leafKeys.privateKey })), caCert),
    false
  );
  assert.equal(issuedBy(parseCertificate(certificate({ issuer: name("other") })), caCert), false);
  assert.equal(
    issuedBy(parseCertificate(certificate({ algorithm: "1.2.840.113549.1.1.11" })), caCert),
    false
  );
});

test("both time forms are read, UTCTime years below 50 in this century", () => {
  const read = (notBefore, notAfter) =>
    parseCertificate(certificate({ validity: seq(notBefore, notAfter) }));
  const cert = read(der(0x17, "990101000000Z"), der(0x18, "20510101000000Z"));
  assert.equal(cert.notBefore, Date.UTC(1999, 0, 1));
  assert.equal(cert.notAfter, Date.UTC(2051, 0, 1));
});

test("without a SAN, a key usage or with a CA flag, the certificate names nothing and signs no code", () => {
  const plain = parseCertificate(certificate());
  assert.deepEqual(sanUris(plain), []);
  assert.equal(utf8Extension(plain, "1.3.6.1.4.1.57264.1.8"), null);
  assert.equal(isCodeSigning(plain), false);
  const usage = extension(EKU, seq(oid(CODE_SIGNING)));
  const withConstraints = (constraints) =>
    isCodeSigning(
      parseCertificate(certificate({ extensions: [usage, extension(BASIC, constraints, TRUE)] }))
    );
  assert.equal(withConstraints(seq(TRUE)), false);
  assert.equal(withConstraints(seq(FALSE)), true);
  assert.equal(withConstraints(seq()), true);
  assert.equal(
    isCodeSigning(
      parseCertificate(certificate({ extensions: [extension(EKU, seq(oid("1.3.6.1.5.5.7.3.1")))] }))
    ),
    false
  );
});

test("a key or signature that is not one does not verify, and does not throw", () => {
  assert.equal(
    verifyEcdsaSpki(Buffer.from("no key"), "sha256", Buffer.from("x"), Buffer.alloc(8)),
    false
  );
});

test("damaged certificates are refused with BAD_CERTIFICATE", () => {
  const good = certificate();
  const cases = [
    // Lengths: a lone tag, an indefinite or four-byte length, a length past the end, extra bytes.
    [Buffer.from([0x30]), /structure/],
    [Buffer.from([0x30, 0x80]), /length/],
    [Buffer.from([0x30, 0x84, 0, 0, 0, 1, 0]), /length/],
    [Buffer.from([0x30, 0x82, 0x01]), /length/],
    [Buffer.from([0x30, 0x05, 0x00]), /length/],
    [Buffer.concat([good, Buffer.from([0])]), /structure/],
    // Structure: not a sequence, no signature, unused signature bits, a missing key, no fields.
    [der(0x31, good.subarray(2)), /certificate/],
    [seq(seq()), /signature/],
    [certificate({ unusedBits: 1 }), /signature/],
    [certificate({ subject: Buffer.alloc(0), trailing: [] }), /public key/],
    [seq(seq(), seq(), der(0x03, "\x00")), /validity/],
    // Validity: not a time, a time in another form.
    [certificate({ validity: seq(der(0x04, "x"), der(0x17, "491231235959Z")) }), /validity/],
    [
      certificate({ validity: seq(der(0x17, "2026-01-01Z"), der(0x17, "491231235959Z")) }),
      /validity/
    ],
    // Extensions: too few fields, an unknown critical one, one repeated, an empty OID.
    [certificate({ extensions: [seq(oid(SAN))] }), /extension/],
    [
      certificate({ extensions: [extension("1.2.3.4", seq(), TRUE)] }),
      /critical extension 1\.2\.3\.4/
    ],
    [certificate({ extensions: [extension(SAN, seq()), extension(SAN, seq())] }), /twice/],
    [certificate({ extensions: [seq(der(0x06, ""), der(0x04, ""))] }), /object identifier/]
  ];
  for (const [index, [data, message]] of cases.entries()) {
    assert.throws(
      () => parseCertificate(data),
      (error) => error.code === "BAD_CERTIFICATE" && message.test(error.message),
      "case " + index
    );
  }
});
