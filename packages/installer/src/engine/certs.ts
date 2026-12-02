// Facts about the certificates in a signing identity that need X.509 parsing, where the runtime has it.
// Written for TizenShelf (GPL-3.0).

import * as crypto from "node:crypto";
import type { SigningIdentity, SigningKey } from "@tizenshelf/core/dist/pkcs12";

interface X509 {
  publicKey: crypto.KeyObject;
  verify(key: crypto.KeyObject): boolean;
}
type X509Constructor = new (der: Buffer) => X509;

// Node has it; the browser versions of crypto (the Android app) do not, and the checks that need it are skipped there.
function x509(): X509Constructor | null {
  const found = (crypto as unknown as { X509Certificate?: X509Constructor }).X509Certificate;
  return typeof found === "function" ? found : null;
}

function spki(key: crypto.KeyObject): Buffer {
  return key.export({ type: "spki", format: "der" });
}

interface Span {
  tag: number;
  start: number;
  end: number;
}

// The issuer and the subject names of a certificate as raw DER, for the runtimes without X509Certificate.
function names(der: Buffer): { issuer: string; subject: string } | null {
  const node = (offset: number): Span | null => {
    if (offset + 2 > der.length) return null;
    let length = der[offset + 1];
    let start = offset + 2;
    if (length & 0x80) {
      const bytes = length & 0x7f;
      if (bytes < 1 || bytes > 3 || start + bytes > der.length) return null;
      length = 0;
      for (let i = 0; i < bytes; i += 1) length = length * 256 + der[start + i];
      start += bytes;
    }
    return start + length > der.length ? null : { tag: der[offset], start, end: start + length };
  };
  const certificate = node(0);
  const tbs = certificate ? node(certificate.start) : null;
  if (!tbs) return null;
  let field = node(tbs.start);
  if (field?.tag === 0xa0) field = node(field.end);
  // serial, signature algorithm, then the issuer, the validity and the subject
  const fields: Span[] = [];
  for (let at = field; at && fields.length < 5; at = node(at.end)) fields.push(at);
  if (fields.length < 5) return null;
  const raw = (span: Span): string => der.toString("binary", span.start, span.end);
  return { issuer: raw(fields[2]), subject: raw(fields[4]) };
}

// Without X.509 support: the leaf is the certificate that issued none of the others.
function leafByNames(chain: Buffer[]): number {
  const all = chain.map(names);
  const at = all.findIndex(
    (one, i) => one !== null && all.every((other, j) => j === i || other?.issuer !== one.subject)
  );
  return at < 0 ? 0 : at;
}

/**
 * The key with its certificates ordered leaf first: the leaf is the one that holds the key's public half.
 * Null when no certificate matches the key. Without X.509 support the leaf is found by the names in the
 * certificates, since the key cannot be matched there.
 */
export function leafFirst(key: SigningKey): SigningKey | null {
  const Certificate = x509();
  if (!Certificate) {
    const first = leafByNames(key.chain);
    return {
      keyPem: key.keyPem,
      chain: [key.chain[first], ...key.chain.filter((_, i) => i !== first)]
    };
  }
  let wanted: Buffer;
  try {
    wanted = spki(crypto.createPublicKey(key.keyPem));
  } catch {
    return null;
  }
  const at = key.chain.findIndex(function (der) {
    try {
      return spki(new Certificate(der).publicKey).equals(wanted);
    } catch {
      return false;
    }
  });
  if (at < 0) return null;
  return { keyPem: key.keyPem, chain: [key.chain[at], ...key.chain.filter((_, i) => i !== at)] };
}

/** Whether the leaf of `key` was signed by the CA certificate `caPem`; true when X.509 is not available. */
export function issuedBy(key: SigningKey, caPem: string): boolean {
  const Certificate = x509();
  if (!Certificate) return true;
  try {
    const ca = new crypto.X509Certificate(caPem);
    return new Certificate(key.chain[0]).verify(ca.publicKey);
  } catch {
    return false;
  }
}

/** The identity with each key's certificates leaf first, or null when a key matches none of its certificates. */
export function ordered(identity: SigningIdentity): SigningIdentity | null {
  const author = leafFirst(identity.author);
  const distributor = leafFirst(identity.distributor);
  return author && distributor ? { author, distributor } : null;
}
