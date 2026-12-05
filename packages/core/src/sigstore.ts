// SPDX-License-Identifier: GPL-3.0-only
// Verifies a Sigstore bundle offline: Fulcio certificate, signer identity, Rekor promise and inclusion proof.

// No sigstore-js here: this runs on Node 4.4.3 in ES5. It takes a bundle with
// one message signature, one Fulcio leaf certificate and one Rekor v1
// hashedrekord entry that carries both a signed entry timestamp (SET) and an
// inclusion proof with a signed checkpoint; that is what `cosign sign-blob
// --new-bundle-format` writes. A bundle checks out when:
//   - the leaf signed exactly `data` and the digest in the bundle is its SHA-256;
//   - a Fulcio CA of the trusted root issued the leaf;
//   - a Rekor key of the trusted root signed the SET over the entry, and the
//     entry is this signature, this digest and this certificate;
//   - the inclusion proof leads to the root hash of a checkpoint that key signed;
//   - the leaf, its CA and the Rekor key were all valid at the integrated time
//     the SET vouches for (Fulcio leaves live ten minutes);
//   - the leaf is for code signing, its SAN URI is one of `policy.identities`,
//     and its OIDC issuer, source repository and ref are the policy's.
// Failures are coded: BAD_METADATA for a bundle of the wrong shape,
// BAD_SIGNATURE for anything that does not verify, WRONG_SIGNER for a valid
// signature by someone the policy does not name.

import * as crypto from "crypto";
import * as buffers from "./buffers";
import { canonicalJson } from "./canonical-json";
import { codedError } from "./errors";
import {
  isCodeSigning,
  issuedBy,
  parseCertificate,
  sanUris,
  utf8Extension,
  verifyEcdsaSpki,
  type Certificate
} from "./x509";

/** Who may sign: the Fulcio certificate fields a signature must carry. */
export interface SignerPolicy {
  /** SAN URIs, e.g. https://github.com/OWNER/REPO/.github/workflows/publish.yml@refs/heads/main. */
  identities: string[];
  /** The OIDC issuer, e.g. https://token.actions.githubusercontent.com. */
  issuer: string;
  /** The repository the workflow ran for, e.g. https://github.com/OWNER/REPO. */
  repository: string;
  /** The git ref it ran on, e.g. refs/heads/main. */
  ref: string;
}

export interface Verified {
  identity: string;
  /** Seconds since the epoch, as Rekor recorded it. */
  integratedTime: number;
}

type Obj = Record<string, unknown>;

const MEDIA_TYPES = [
  "application/vnd.dev.sigstore.bundle+json;version=0.1",
  "application/vnd.dev.sigstore.bundle+json;version=0.2",
  "application/vnd.dev.sigstore.bundle+json;version=0.3",
  "application/vnd.dev.sigstore.bundle.v0.3+json"
];

// Fulcio's certificate extensions (OID 1.3.6.1.4.1.57264.1.x).
const OID_ISSUER_V1 = "1.3.6.1.4.1.57264.1.1";
const OID_ISSUER_V2 = "1.3.6.1.4.1.57264.1.8";
const OID_SOURCE_REPOSITORY_URI = "1.3.6.1.4.1.57264.1.12";
const OID_SOURCE_REPOSITORY_REF = "1.3.6.1.4.1.57264.1.14";

function bad(what: string): Error {
  return codedError("BAD_METADATA", "The signature bundle has no valid " + what);
}

function invalid(what: string): Error {
  return codedError("BAD_SIGNATURE", "The signature bundle does not verify: " + what);
}

function obj(value: unknown, what: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad(what);
  return value as Obj;
}

function str(value: unknown, what: string): string {
  if (typeof value !== "string") throw bad(what);
  return value;
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw bad(what);
  return value as unknown[];
}

function base64(value: unknown, what: string): Buffer {
  const text = str(value, what);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) throw bad(what);
  return buffers.fromString(text, "base64");
}

// Protobuf JSON writes 64-bit integers as decimal strings.
function int(value: unknown, what: string): number {
  const text = typeof value === "number" ? String(value) : str(value, what);
  if (!/^\d{1,15}$/.test(text)) throw bad(what);
  return Number(text);
}

function sha256(...parts: Buffer[]): Buffer {
  const hash = crypto.createHash("sha256");
  parts.forEach(function (part) {
    hash.update(part);
  });
  return hash.digest();
}

// RFC 3339 as the trusted root writes it; old V8 does not parse more than milliseconds.
function parseTime(value: unknown, what: string): number {
  const ms = Date.parse(str(value, what).replace(/(\.\d{3})\d+/, "$1"));
  if (isNaN(ms)) throw bad(what);
  return ms;
}

// A trusted root's validFor window holds `ms` (both ends included; no end is open).
function validAt(entry: Obj, ms: number): boolean {
  const window = obj(entry.validFor, "validity window");
  const end =
    window.end === undefined || window.end === null
      ? Infinity
      : parseTime(window.end, "validity end");
  return parseTime(window.start, "validity start") <= ms && ms <= end;
}

function leafCertificate(material: Obj): Certificate {
  if (material.certificate !== undefined) {
    return parseCertificate(
      base64(obj(material.certificate, "certificate").rawBytes, "certificate")
    );
  }
  const chain = list(
    obj(material.x509CertificateChain, "certificate").certificates,
    "certificate chain"
  );
  // The bundle carries the leaf alone; the CA comes from the trusted root, never from the bundle.
  if (chain.length !== 1) throw bad("certificate chain (one leaf certificate)");
  return parseCertificate(base64(obj(chain[0], "certificate").rawBytes, "certificate"));
}

interface Tlog {
  key: Buffer;
  logId: Buffer;
}

function findTlog(root: Obj, logId: Buffer, ms: number): Tlog {
  const found: Tlog[] = [];
  list(root.tlogs, "trusted root tlogs").forEach(function (item) {
    const tlog = obj(item, "trusted root tlog");
    const id = base64(obj(tlog.logId, "tlog id").keyId, "tlog id");
    const key = obj(tlog.publicKey, "tlog key");
    if (!id.equals(logId) || key.keyDetails !== "PKIX_ECDSA_P256_SHA_256") return;
    if (!validAt(key, ms)) return;
    found.push({ key: base64(key.rawBytes, "tlog key"), logId: id });
  });
  if (!found.length) throw invalid("no trusted transparency log key for the entry at its time");
  return found[0];
}

function checkIssuer(root: Obj, leaf: Certificate, ms: number): void {
  const trusted = list(root.certificateAuthorities, "trusted root CAs").some(function (item) {
    const ca = obj(item, "trusted root CA");
    if (!validAt(ca, ms)) return false;
    const chain = list(obj(ca.certChain, "CA chain").certificates, "CA chain");
    if (!chain.length) return false;
    const issuer = parseCertificate(base64(obj(chain[0], "CA certificate").rawBytes, "CA"));
    return issuer.notBefore <= ms && ms <= issuer.notAfter && issuedBy(leaf, issuer);
  });
  if (!trusted) throw invalid("no trusted Fulcio CA issued the certificate");
}

// RFC 9162 2.1.3.2, in arithmetic rather than 32-bit bit operations: log indexes pass 2^31.
function merkleRoot(index: number, size: number, leaf: Buffer, path: Buffer[]): Buffer {
  if (index >= size) throw invalid("inclusion proof index outside the tree");
  const node = buffers.fromBytes([1]);
  let fn = index;
  let sn = size - 1;
  let hash = leaf;
  path.forEach(function (sibling) {
    if (sn === 0) throw invalid("inclusion proof too long");
    if (fn % 2 === 1 || fn === sn) {
      hash = sha256(node, sibling, hash);
      if (fn % 2 === 0) {
        while (fn % 2 === 0 && fn !== 0) {
          fn = Math.floor(fn / 2);
          sn = Math.floor(sn / 2);
        }
      }
    } else {
      hash = sha256(node, hash, sibling);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  });
  if (sn !== 0) throw invalid("inclusion proof too short");
  return hash;
}

function checkInclusion(entry: Obj, body: Buffer, tlog: Tlog): void {
  const proof = obj(entry.inclusionProof, "inclusion proof");
  const treeSize = int(proof.treeSize, "tree size");
  const rootHash = base64(proof.rootHash, "root hash");
  const path = list(proof.hashes, "proof hashes").map(function (item) {
    return base64(item, "proof hash");
  });
  const leaf = sha256(buffers.fromBytes([0]), body);
  if (!merkleRoot(int(proof.logIndex, "proof index"), treeSize, leaf, path).equals(rootHash)) {
    throw invalid("the inclusion proof does not lead to the root hash");
  }
  // The checkpoint is a signed note: origin, tree size, root hash, a blank line, signatures.
  const envelope = str(obj(proof.checkpoint, "checkpoint").envelope, "checkpoint");
  const split = envelope.indexOf("\n\n");
  if (split < 0) throw bad("checkpoint");
  const note = envelope.slice(0, split + 1);
  const lines = note.split("\n");
  if (lines.length < 4 || lines[1] !== String(treeSize)) {
    throw invalid("the checkpoint is for another tree size");
  }
  if (!base64(lines[2], "checkpoint root hash").equals(rootHash)) {
    throw invalid("the checkpoint is for another root hash");
  }
  const hint = tlog.logId.slice(0, 4);
  const signed = envelope
    .slice(split + 2)
    .split("\n")
    .some(function (line) {
      const match = /^— \S+ ([A-Za-z0-9+/=]+)$/.exec(line);
      if (!match) return false;
      const bytes = buffers.fromString(match[1], "base64");
      return (
        bytes.length > 4 &&
        bytes.slice(0, 4).equals(hint) &&
        verifyEcdsaSpki(tlog.key, "sha256", buffers.fromString(note), bytes.slice(4))
      );
    });
  if (!signed) throw invalid("the checkpoint is not signed by the log");
}

// The Rekor entry must be this very signature: digest, signature and certificate.
function checkBody(body: Buffer, digest: Buffer, signature: Buffer, leaf: Certificate): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    throw bad("log entry body");
  }
  const entry = obj(parsed, "log entry body");
  if (entry.kind !== "hashedrekord" || entry.apiVersion !== "0.0.1") throw bad("log entry kind");
  const spec = obj(entry.spec, "log entry spec");
  const hash = obj(obj(spec.data, "log entry data").hash, "log entry hash");
  const sig = obj(spec.signature, "log entry signature");
  const pem = base64(obj(sig.publicKey, "log entry key").content, "log entry key").toString("utf8");
  const match = /-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----/.exec(pem);
  if (
    hash.algorithm !== "sha256" ||
    str(hash.value, "log entry hash") !== digest.toString("hex") ||
    !base64(sig.content, "log entry signature").equals(signature) ||
    !match ||
    !buffers.fromString(match[1].replace(/\s+/g, ""), "base64").equals(leaf.der)
  ) {
    throw invalid("the log entry is for another signature");
  }
}

function checkIdentity(leaf: Certificate, policy: SignerPolicy): string {
  if (!isCodeSigning(leaf)) throw invalid("the certificate is not for code signing");
  const uris = sanUris(leaf);
  const wrong = function (what: string): Error {
    return codedError("WRONG_SIGNER", "The signature is not by the catalog's workflow: " + what);
  };
  const named = policy.identities.some(function (identity) {
    return identity === uris[0];
  });
  if (uris.length !== 1 || !named) {
    throw wrong("identity " + uris.join(", "));
  }
  const v1 = leaf.extensions[OID_ISSUER_V1];
  const issuer = utf8Extension(leaf, OID_ISSUER_V2) ?? (v1 ? v1.toString("utf8") : null);
  if (issuer !== policy.issuer) throw wrong("issuer " + String(issuer));
  // A reusable workflow called from another repository has the same SAN; these name the caller.
  const repository = utf8Extension(leaf, OID_SOURCE_REPOSITORY_URI);
  if (repository !== policy.repository) throw wrong("repository " + String(repository));
  const ref = utf8Extension(leaf, OID_SOURCE_REPOSITORY_REF);
  if (ref !== policy.ref) throw wrong("ref " + String(ref));
  return uris[0];
}

/**
 * Verifies `bundle` (a parsed Sigstore bundle) as a signature over exactly
 * `data`, against `trustedRoot` (Sigstore's trusted_root.json, parsed) and
 * `policy`. Throws a coded error; returns who signed and when Rekor saw it.
 */
export function verifyBundle(
  bundle: unknown,
  data: Buffer,
  trustedRoot: object,
  policy: SignerPolicy
): Verified {
  const top = obj(bundle, "bundle");
  const mediaType = str(top.mediaType, "media type");
  if (
    !MEDIA_TYPES.some(function (known) {
      return known === mediaType;
    })
  ) {
    throw bad("media type");
  }
  const material = obj(top.verificationMaterial, "verification material");
  const message = obj(top.messageSignature, "message signature");
  const digest = obj(message.messageDigest, "message digest");
  const signature = base64(message.signature, "signature");
  const entries = list(material.tlogEntries, "log entries");
  if (entries.length !== 1) throw bad("log entry (exactly one)");
  const entry = obj(entries[0], "log entry");
  const kind = obj(entry.kindVersion, "log entry kind");
  if (kind.kind !== "hashedrekord" || kind.version !== "0.0.1") throw bad("log entry kind");
  const root = obj(trustedRoot, "trusted root");

  const expected = sha256(data);
  if (digest.algorithm !== "SHA2_256" || !base64(digest.digest, "digest").equals(expected)) {
    throw invalid("the digest is not the one of the signed data");
  }
  const leaf = leafCertificate(material);
  if (!verifyEcdsaSpki(leaf.publicKey, "sha256", data, signature)) {
    throw invalid("the signature is not over the signed data");
  }

  const body = base64(entry.canonicalizedBody, "log entry body");
  checkBody(body, expected, signature, leaf);
  const integratedTime = int(entry.integratedTime, "integrated time");
  const ms = integratedTime * 1000;
  const logId = base64(obj(entry.logId, "log id").keyId, "log id");
  const tlog = findTlog(root, logId, ms);
  const promise = canonicalJson({
    body: body.toString("base64"),
    integratedTime: integratedTime,
    logID: logId.toString("hex"),
    logIndex: int(entry.logIndex, "log index")
  });
  const set = base64(
    obj(entry.inclusionPromise, "signed entry timestamp").signedEntryTimestamp,
    "signed entry timestamp"
  );
  if (!verifyEcdsaSpki(tlog.key, "sha256", buffers.fromString(promise), set)) {
    throw invalid("the signed entry timestamp is not the log's");
  }
  checkInclusion(entry, body, tlog);

  if (ms < leaf.notBefore || ms > leaf.notAfter) {
    throw invalid("the certificate was not valid when the log recorded the signature");
  }
  checkIssuer(root, leaf, ms);
  return { identity: checkIdentity(leaf, policy), integratedTime: integratedTime };
}
