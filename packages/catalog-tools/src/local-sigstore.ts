// SPDX-License-Identifier: GPL-3.0-only
// A stand-in for Fulcio and Rekor with throw-away keys: bundles of the real shape, for tests and laptop checks.

// A store build trusts it only when its trusted root replaces Sigstore's
// (a test build); nothing it signs verifies against the real one.

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject
} from "node:crypto";
import { CATALOG_SIGNERS, canonicalJson, der, type CatalogTrust } from "@tizenshelf/core";
import type { Signer } from "./signer.js";

export interface LocalSignOptions {
  /** The SAN URI; the catalog's publish workflow when left out. */
  identity?: string;
  /** null leaves the extension out. */
  issuer?: string | null;
  repository?: string | null;
  ref?: string | null;
  /** Seconds since the epoch; now when left out. */
  integratedTime?: number;
  /** The leaf's validity in seconds; a minute before to ten minutes after the integrated time. */
  notBefore?: number;
  notAfter?: number;
  /** False leaves out the code signing key usage. */
  codeSigning?: boolean;
}

export interface LocalSigstore {
  /** A Sigstore trusted_root.json with this CA and log. */
  trustedRoot: object;
  /** The trusted root with the catalog's own signer policy. */
  trust: CatalogTrust;
  sign(data: Buffer, options?: LocalSignOptions): object;
  signer: Signer;
  /** PKCS#8 PEMs of the CA and log keys: the same keys give the same trusted root. */
  keys: { ca: string; log: string };
}

const OIDS = {
  ecdsaSha256: "1.2.840.10045.4.3.2",
  commonName: "2.5.4.3",
  keyUsage: "2.5.29.15",
  subjectAltName: "2.5.29.17",
  basicConstraints: "2.5.29.19",
  extKeyUsage: "2.5.29.37",
  codeSigning: "1.3.6.1.5.5.7.3.3",
  issuer: "1.3.6.1.4.1.57264.1.8",
  repository: "1.3.6.1.4.1.57264.1.12",
  ref: "1.3.6.1.4.1.57264.1.14"
};

function time(seconds: number): Buffer {
  const text = new Date(seconds * 1000).toISOString().replace(/[-:T]|\.\d+/g, "");
  // UTCTime up to 2049, GeneralizedTime after (RFC 5280).
  return text < "2050"
    ? der.tlv(0x17, Buffer.from(text.slice(2)))
    : der.tlv(0x18, Buffer.from(text));
}

function utf8(text: string): Buffer {
  return der.tlv(0x0c, Buffer.from(text));
}

function extension(oid: string, value: Buffer, critical = false): Buffer {
  return der.sequence([
    der.objectIdentifier(oid),
    ...(critical ? [der.tlv(0x01, Buffer.from([0xff]))] : []),
    der.octetString(value)
  ]);
}

function nameOf(common: string): Buffer {
  return der.sequence([
    der.set([der.sequence([der.objectIdentifier(OIDS.commonName), utf8(common)])])
  ]);
}

function spki(key: KeyObject): Buffer {
  return createPublicKey(key).export({ type: "spki", format: "der" });
}

function certificate(options: {
  serial: number;
  issuer: Buffer;
  subject: Buffer;
  notBefore: number;
  notAfter: number;
  publicKey: KeyObject;
  signingKey: KeyObject;
  extensions: Buffer[];
}): Buffer {
  const algorithm = der.sequence([der.objectIdentifier(OIDS.ecdsaSha256)]);
  const tbs = der.sequence([
    der.contextTag(0, der.integer(2), true),
    der.integer(options.serial),
    algorithm,
    options.issuer,
    der.sequence([time(options.notBefore), time(options.notAfter)]),
    options.subject,
    spki(options.publicKey),
    der.contextTag(3, der.sequence(options.extensions), true)
  ]);
  return der.sequence([tbs, algorithm, der.bitString(sign("sha256", tbs, options.signingKey))]);
}

function newKey(): KeyObject {
  return generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
}

function pkcs8(key: KeyObject): string {
  return key.export({ type: "pkcs8", format: "pem" }).toString();
}

const CA_NAME = nameOf("tizenshelf local fulcio");
const FOREVER = { start: "2000-01-01T00:00:00Z" };

/** A local CA and log; give `keys` to get the same ones again (another process, say). */
export function localSigstore(keys?: { ca: string; log: string }): LocalSigstore {
  const caKey = keys ? createPrivateKey(keys.ca) : newKey();
  const logKey = keys ? createPrivateKey(keys.log) : newKey();
  const logSpki = spki(logKey);
  const logId = createHash("sha256").update(logSpki).digest();
  const ca = certificate({
    serial: 1,
    issuer: CA_NAME,
    subject: CA_NAME,
    notBefore: 946684800,
    notAfter: 4102444800,
    publicKey: caKey,
    signingKey: caKey,
    extensions: [
      extension(OIDS.basicConstraints, der.sequence([der.tlv(0x01, Buffer.from([0xff]))]), true)
    ]
  });
  const trustedRoot = {
    mediaType: "application/vnd.dev.sigstore.trustedroot+json;version=0.1",
    tlogs: [
      {
        baseUrl: "https://rekor.localhost",
        hashAlgorithm: "SHA2_256",
        publicKey: {
          rawBytes: logSpki.toString("base64"),
          keyDetails: "PKIX_ECDSA_P256_SHA_256",
          validFor: FOREVER
        },
        logId: { keyId: logId.toString("base64") }
      }
    ],
    certificateAuthorities: [
      {
        subject: { organization: "tizenshelf", commonName: "tizenshelf local fulcio" },
        uri: "https://fulcio.localhost",
        certChain: { certificates: [{ rawBytes: ca.toString("base64") }] },
        validFor: FOREVER
      }
    ],
    ctlogs: [],
    timestampAuthorities: []
  };
  let logIndex = 0;

  const signBundle = (data: Buffer, options: LocalSignOptions = {}): object => {
    const integratedTime = options.integratedTime ?? Math.floor(Date.now() / 1000);
    const leafKey = newKey();
    const leafExtensions = [
      extension(OIDS.keyUsage, der.bitString(Buffer.from([0x80])), true),
      extension(
        OIDS.subjectAltName,
        der.sequence([
          der.contextTag(6, Buffer.from(options.identity ?? CATALOG_SIGNERS.identities[0]))
        ]),
        true
      )
    ];
    if (options.codeSigning !== false) {
      leafExtensions.push(
        extension(OIDS.extKeyUsage, der.sequence([der.objectIdentifier(OIDS.codeSigning)]))
      );
    }
    const fields: [string, string | null | undefined, string][] = [
      [OIDS.issuer, options.issuer, CATALOG_SIGNERS.issuer],
      [OIDS.repository, options.repository, CATALOG_SIGNERS.repository],
      [OIDS.ref, options.ref, CATALOG_SIGNERS.ref]
    ];
    for (const [oid, value, fallback] of fields) {
      if (value !== null) leafExtensions.push(extension(oid, utf8(value ?? fallback)));
    }
    const leaf = certificate({
      serial: integratedTime,
      issuer: CA_NAME,
      subject: der.sequence([]),
      notBefore: options.notBefore ?? integratedTime - 60,
      notAfter: options.notAfter ?? integratedTime + 600,
      publicKey: leafKey,
      signingKey: caKey,
      extensions: leafExtensions
    });
    const signature = sign("sha256", data, leafKey);
    const digest = createHash("sha256").update(data).digest();
    const pem = `-----BEGIN CERTIFICATE-----\n${leaf.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`;
    const body = Buffer.from(
      JSON.stringify({
        apiVersion: "0.0.1",
        kind: "hashedrekord",
        spec: {
          data: { hash: { algorithm: "sha256", value: digest.toString("hex") } },
          signature: {
            content: signature.toString("base64"),
            publicKey: { content: Buffer.from(pem).toString("base64") }
          }
        }
      })
    );
    const index = logIndex++;
    const promise = canonicalJson({
      body: body.toString("base64"),
      integratedTime,
      logID: logId.toString("hex"),
      logIndex: index
    });
    // A log of one entry: the root hash is the leaf hash, and the proof has no hashes.
    const rootHash = createHash("sha256")
      .update(Buffer.concat([Buffer.from([0]), body]))
      .digest();
    const note = `rekor.localhost - 1\n1\n${rootHash.toString("base64")}\n`;
    const noteSignature = Buffer.concat([
      logId.subarray(0, 4),
      sign("sha256", Buffer.from(note), logKey)
    ]);
    return {
      mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json",
      verificationMaterial: {
        certificate: { rawBytes: leaf.toString("base64") },
        tlogEntries: [
          {
            logIndex: String(index),
            logId: { keyId: logId.toString("base64") },
            kindVersion: { kind: "hashedrekord", version: "0.0.1" },
            integratedTime: String(integratedTime),
            inclusionPromise: {
              signedEntryTimestamp: sign("sha256", Buffer.from(promise), logKey).toString("base64")
            },
            inclusionProof: {
              logIndex: "0",
              rootHash: rootHash.toString("base64"),
              treeSize: "1",
              hashes: [],
              checkpoint: {
                envelope: `${note}\n— rekor.localhost ${noteSignature.toString("base64")}\n`
              }
            },
            canonicalizedBody: body.toString("base64")
          }
        ]
      },
      messageSignature: {
        messageDigest: { algorithm: "SHA2_256", digest: digest.toString("base64") },
        signature: signature.toString("base64")
      }
    };
  };

  return {
    trustedRoot,
    trust: { sigstore: trustedRoot, signers: CATALOG_SIGNERS },
    sign: signBundle,
    signer: (data) => Promise.resolve(signBundle(data)),
    keys: { ca: pkcs8(caKey), log: pkcs8(logKey) }
  };
}
