// SPDX-License-Identifier: GPL-3.0-only
// Reads the parts of an X.509 certificate that Sigstore verification needs, and checks ECDSA signatures.

// Node 4.4.3 has no X509Certificate, so this walks the DER itself: only what
// a Fulcio certificate holds (ECDSA keys and signatures, a SAN URI, Fulcio's
// OIDC extensions). Every failure is a coded BAD_CERTIFICATE error.

import * as crypto from "crypto";
import { codedError } from "./errors";

export interface Certificate {
  der: Buffer;
  /** The signed part, as the issuer signed it. */
  tbs: Buffer;
  signatureOid: string;
  signature: Buffer;
  issuer: Buffer;
  subject: Buffer;
  notBefore: number;
  notAfter: number;
  /** The SubjectPublicKeyInfo, DER. */
  publicKey: Buffer;
  /** Extension values (the content of their OCTET STRING) by OID. */
  extensions: Record<string, Buffer | undefined>;
}

interface Node {
  tag: number;
  /** The whole element, header included. */
  der: Buffer;
  value: Buffer;
}

const ECDSA_HASHES: Record<string, string | undefined> = {
  "1.2.840.10045.4.3.2": "sha256",
  "1.2.840.10045.4.3.3": "sha384"
};

// Extensions a Fulcio certificate marks critical; any other critical one is refused (RFC 5280 4.2).
const KNOWN_CRITICAL = ["2.5.29.15", "2.5.29.17", "2.5.29.19", "2.5.29.37"];

function bad(what: string): Error {
  return codedError("BAD_CERTIFICATE", "The certificate has no valid " + what);
}

function readNode(buffer: Buffer, offset: number): Node {
  if (offset + 2 > buffer.length) throw bad("structure");
  let length = buffer[offset + 1];
  let start = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 3 || start + count > buffer.length) throw bad("length");
    length = 0;
    for (let i = 0; i < count; i += 1) length = length * 256 + buffer[start + i];
    start += count;
  }
  if (start + length > buffer.length) throw bad("length");
  return {
    tag: buffer[offset],
    der: buffer.slice(offset, start + length),
    value: buffer.slice(start, start + length)
  };
}

function children(node: Node): Node[] {
  const result: Node[] = [];
  for (let offset = 0; offset < node.value.length;) {
    const child = readNode(node.value, offset);
    result.push(child);
    offset += child.der.length;
  }
  return result;
}

function expect(node: Node | undefined, tag: number, what: string): Node {
  if (node?.tag !== tag) throw bad(what);
  return node;
}

function oid(node: Node | undefined): string {
  const bytes = expect(node, 0x06, "object identifier").value;
  if (!bytes.length) throw bad("object identifier");
  const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let value = 0;
  for (let i = 1; i < bytes.length; i += 1) {
    value = value * 128 + (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join(".");
}

function time(node: Node | undefined): number {
  if (!node || (node.tag !== 0x17 && node.tag !== 0x18)) throw bad("validity");
  const text = node.value.toString("ascii");
  const match =
    node.tag === 0x17
      ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text)
      : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text);
  if (!match) throw bad("validity");
  let year = Number(match[1]);
  // RFC 5280: a two-digit year below 50 is 20xx.
  if (node.tag === 0x17) year += year < 50 ? 2000 : 1900;
  const n = match.map(Number);
  return Date.UTC(year, n[2] - 1, n[3], n[4], n[5], n[6]);
}

/** Parses a DER certificate. */
export function parseCertificate(der: Buffer): Certificate {
  const top = readNode(der, 0);
  if (top.der.length !== der.length) throw bad("structure");
  const parts = children(expect(top, 0x30, "certificate"));
  const tbsNode = expect(parts[0], 0x30, "signed part");
  const signatureBits = expect(parts[2], 0x03, "signature").value;
  if (signatureBits[0] !== 0) throw bad("signature");
  const tbs = children(tbsNode);
  // The version is optional and explicit ([0]); everything after it is positional.
  const at = tbs.length > 0 && tbs[0].tag === 0xa0 ? 1 : 0;
  const validity = children(expect(tbs[at + 3], 0x30, "validity"));
  const extensions = Object.create(null) as Record<string, Buffer | undefined>;
  tbs.slice(at + 6).forEach(function (node) {
    if (node.tag !== 0xa3) return;
    children(expect(children(node)[0], 0x30, "extensions")).forEach(function (extension) {
      const fields = children(expect(extension, 0x30, "extension"));
      if (fields.length < 2) throw bad("extension");
      const id = oid(fields[0]);
      const critical = fields[1].tag === 0x01 && fields[1].value[0] !== 0;
      const known = KNOWN_CRITICAL.some(function (oid) {
        return oid === id;
      });
      if (critical && !known) throw bad("critical extension " + id);
      if (extensions[id]) throw bad("extension list (" + id + " twice)");
      extensions[id] = expect(fields[fields.length - 1], 0x04, "extension value").value;
    });
  });
  return {
    der: der,
    tbs: tbsNode.der,
    signatureOid: oid(children(expect(parts[1], 0x30, "signature algorithm"))[0]),
    signature: signatureBits.slice(1),
    issuer: expect(tbs[at + 2], 0x30, "issuer").der,
    subject: expect(tbs[at + 4], 0x30, "subject").der,
    notBefore: time(validity[0]),
    notAfter: time(validity[1]),
    publicKey: expect(tbs[at + 5], 0x30, "public key").der,
    extensions: extensions
  };
}

/** The signed part, the public key and the signature of a DER certificate request (PKCS#10). */
export function parseCsr(der: Buffer): { info: Buffer; publicKey: Buffer; signature: Buffer } {
  const top = readNode(der, 0);
  if (top.der.length !== der.length) throw bad("structure");
  const parts = children(expect(top, 0x30, "request"));
  const info = expect(parts[0], 0x30, "signed part");
  const signatureBits = expect(parts[2], 0x03, "signature").value;
  if (signatureBits[0] !== 0) throw bad("signature");
  return {
    info: info.der,
    publicKey: expect(children(info)[2], 0x30, "public key").der,
    signature: signatureBits.slice(1)
  };
}

/** A DER SubjectPublicKeyInfo as the PEM that Node 4's crypto takes. */
export function publicKeyPem(spki: Buffer): string {
  const body = spki.toString("base64").replace(/(.{64})/g, "$1\n");
  return "-----BEGIN PUBLIC KEY-----\n" + body.replace(/\n?$/, "\n") + "-----END PUBLIC KEY-----\n";
}

/** Whether `signature` (DER ECDSA) by `spki` over `data` verifies with `hash`. */
export function verifyEcdsaSpki(
  spki: Buffer,
  hash: string,
  data: Buffer,
  signature: Buffer
): boolean {
  try {
    return crypto.createVerify(hash).update(data).verify(publicKeyPem(spki), signature);
  } catch {
    return false;
  }
}

/** Whether `issuer`'s key signed `cert` (ECDSA with SHA-256 or SHA-384) and names it as issuer. */
export function issuedBy(cert: Certificate, issuer: Certificate): boolean {
  const hash = ECDSA_HASHES[cert.signatureOid];
  return (
    hash !== undefined &&
    cert.issuer.equals(issuer.subject) &&
    verifyEcdsaSpki(issuer.publicKey, hash, cert.tbs, cert.signature)
  );
}

/** The URIs of the subject alternative name. */
export function sanUris(cert: Certificate): string[] {
  const value = cert.extensions["2.5.29.17"];
  if (!value) return [];
  return children(expect(readNode(value, 0), 0x30, "subject alternative name"))
    .filter(function (name) {
      return name.tag === 0x86;
    })
    .map(function (name) {
      return name.value.toString("utf8");
    });
}

/** An extension that holds a DER UTF8String (Fulcio's newer OIDs), or null. */
export function utf8Extension(cert: Certificate, id: string): string | null {
  const value = cert.extensions[id];
  if (!value) return null;
  return expect(readNode(value, 0), 0x0c, "extension " + id).value.toString("utf8");
}

/** Whether the certificate may sign code: extended key usage code signing, and not a CA. */
export function isCodeSigning(cert: Certificate): boolean {
  const usage = cert.extensions["2.5.29.37"];
  if (!usage) return false;
  const constraints = cert.extensions["2.5.29.19"];
  if (constraints) {
    const fields = children(expect(readNode(constraints, 0), 0x30, "basic constraints"));
    if (fields.length > 0 && fields[0].tag === 0x01 && fields[0].value[0] !== 0) return false;
  }
  return children(expect(readNode(usage, 0), 0x30, "key usage")).some(function (node) {
    return oid(node) === "1.3.6.1.5.5.7.3.3";
  });
}
