// SPDX-License-Identifier: GPL-3.0-only
// The TV's signing certificate, kept in the store's private folder.

import * as crypto from "crypto";
import * as fs from "fs";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { certificateDeviceIds, certificateNotAfter } from "@tizenshelf/core/dist/device";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { SigningIdentity, SigningKey } from "@tizenshelf/core/dist/pkcs12";
import { authorCsrPem, buildAuthorCsr } from "@tizenshelf/core/dist/samsung-cert";
import { parseCertificate } from "@tizenshelf/core/dist/x509";
import { readJson, writeJsonAtomic } from "./state";

const TIZENBREW_INSTALLER_FILE = "/home/owner/share/tizenbrewInstallerConfig.json";

export interface IdentityStatus {
  /** ISO time the certificate stops working, or null without one. */
  validUntil: string | null;
  /** The TV ids the certificate lets apps be installed on. */
  deviceIds: string[];
  /** The store can sign apps right now. */
  signsApps: boolean;
  /** TizenBrew Installer's shared copy of the certificate is still on the TV. */
  sharedCopyPresent: boolean;
  present: boolean;
}

export interface IdentityStore {
  /** The certificate, or null when there is none. */
  loadIdentity(): SigningIdentity | null;
  /**
   * Takes a certificate sent by the installer: AES-256-GCM `{v, iv, tag, data}` under a one-time key.
   * A renewal (`renewal: true`, no author key) replaces the certificate and keeps the author key.
   */
  importFromHandoff(file: Buffer, oneTimeKey: Buffer): SigningIdentity;
  /** Deletes TizenBrew Installer's shared copy once the store has its own. */
  removeSharedCopy(): boolean;
  /** A certificate request (PEM) on the kept author key, for a renewal that keeps the key; null without a certificate. */
  authorCsr(): string | null;
  status: () => IdentityStatus;
}

interface StoredKey {
  key: string;
  chain: string[];
}
interface Plain {
  /** The author certificate is a new one for the key the store has; `author.key` is absent. */
  renewal?: boolean;
  author: StoredKey;
  distributor: StoredKey;
}
interface Sealed {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}
interface Stored {
  v: 1;
  plain?: Plain;
}

const IV_BYTES_EXPECTED = 12;
const TAG_BYTES_EXPECTED = 16;
const KEY_BYTES = 32;

function wrapKey(key: SigningKey): StoredKey {
  return {
    key: key.keyPem,
    chain: key.chain.map(function (der) {
      return der.toString("base64");
    })
  };
}

function unwrapKey(stored: StoredKey): SigningKey {
  if (typeof stored.key !== "string" || !Array.isArray(stored.chain) || !stored.chain.length) {
    throw codedError("UNSUPPORTED_IDENTITY_FORMAT", "The certificate file is incomplete");
  }
  return {
    keyPem: stored.key,
    chain: stored.chain.map(function (text) {
      return fromString(text, "base64");
    })
  };
}

/** When the first of the two certificates runs out; null when neither says it. */
export function validUntil(identity: SigningIdentity): Date | null {
  const ends = [identity.author, identity.distributor]
    .map(function (part) {
      return certificateNotAfter(part.chain[0]);
    })
    .filter(function (date): date is Date {
      return date !== null;
    })
    .sort(function (a, b) {
      return a.getTime() - b.getTime();
    });
  return ends.length ? ends[0] : null;
}

function toPlain(identity: SigningIdentity): Plain {
  return { author: wrapKey(identity.author), distributor: wrapKey(identity.distributor) };
}

function fromPlain(plain: Plain): SigningIdentity {
  return { author: unwrapKey(plain.author), distributor: unwrapKey(plain.distributor) };
}

function notOurs(): Error {
  return codedError("IDENTITY_NOT_OURS", "That certificate is not for the key of this store");
}

/** The renewed certificate with the kept key, when its author certificate carries that key. */
function renewed(plain: Plain, kept: SigningIdentity | null): SigningIdentity {
  if (!kept) throw notOurs();
  const found = fromPlain({
    author: { key: kept.author.keyPem, chain: plain.author.chain },
    distributor: plain.distributor
  });
  let sameKey: boolean;
  try {
    sameKey = parseCertificate(found.author.chain[0]).publicKey.equals(
      parseCertificate(kept.author.chain[0]).publicKey
    );
  } catch {
    sameKey = false;
  }
  if (!sameKey) throw notOurs();
  return found;
}

function open(sealed: Sealed, key: Buffer, failure: string): Plain {
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, fromString(sealed.iv, "base64"));
    decipher.setAuthTag(fromString(sealed.tag, "base64"));
    const text = Buffer.concat([
      decipher.update(fromString(sealed.data, "base64")),
      decipher.final()
    ]);
    return JSON.parse(text.toString("utf8")) as Plain;
  } catch {
    throw codedError(failure, "That did not open the certificate");
  }
}

function readSealed(text: Buffer): Sealed {
  let parsed: Partial<Sealed>;
  try {
    parsed = JSON.parse(text.toString("utf8")) as Partial<Sealed>;
  } catch {
    throw codedError("UNSUPPORTED_IDENTITY_FORMAT", "That file is not a certificate file");
  }
  if (
    parsed.v !== 1 ||
    typeof parsed.iv !== "string" ||
    typeof parsed.tag !== "string" ||
    typeof parsed.data !== "string"
  ) {
    throw codedError("UNSUPPORTED_IDENTITY_FORMAT", "That file is not a certificate file");
  }
  // Node 4 accepts a truncated GCM tag: only the full lengths are taken.
  if (
    fromString(parsed.iv, "base64").length !== IV_BYTES_EXPECTED ||
    fromString(parsed.tag, "base64").length !== TAG_BYTES_EXPECTED
  ) {
    throw codedError("UNSUPPORTED_IDENTITY_FORMAT", "That file is not a certificate file");
  }
  return parsed as Sealed;
}

export function createIdentityStore(options: {
  /** The private data folder. */
  dir: string;
  sharedFile?: string;
  /**
   * The author certificate (DER) that signed the running store. A handoff is
   * kept only when its author certificate is this one; without the function nothing is compared (tests).
   */
  ownAuthorCert?: () => Buffer | null;
}): IdentityStore {
  const file = options.dir + "/identity.json";
  const shared = options.sharedFile ?? TIZENBREW_INSTALLER_FILE;
  let loaded: SigningIdentity | null = null;

  const stored = function (): Stored | null {
    return readJson<Stored | null>(file, null);
  };
  const loadIdentity = function (): SigningIdentity | null {
    if (loaded) return loaded;
    const saved = stored();
    if (saved?.plain) {
      try {
        loaded = fromPlain(saved.plain);
      } catch {
        return null;
      }
    }
    return loaded;
  };
  const authorCsr = function (): string | null {
    const identity = loadIdentity();
    if (!identity) return null;
    try {
      return authorCsrPem(
        buildAuthorCsr({
          privateKeyPem: identity.author.keyPem,
          publicKeyDer: parseCertificate(identity.author.chain[0]).publicKey
        })
      );
    } catch {
      // No request: the installer then makes a certificate on a new key, as for an older store.
      return null;
    }
  };
  const keep = function (identity: SigningIdentity): SigningIdentity {
    writeJsonAtomic(file, { v: 1, plain: toPlain(identity) });
    loaded = identity;
    return identity;
  };
  const sharedPresent = function (): boolean {
    try {
      return fs.statSync(shared).isFile();
    } catch {
      return false;
    }
  };
  // Any app can plant a handoff: only a certificate that signed this very store is taken,
  // and one the store already has is never replaced.
  const accept = function (found: SigningIdentity): void {
    if (stored()) throw codedError("IDENTITY_EXISTS", "The store already has a certificate");
    if (!options.ownAuthorCert) return;
    const own = options.ownAuthorCert();
    const leaf = found.author.chain[0];
    if (!own?.equals(leaf)) {
      throw codedError("IDENTITY_NOT_OURS", "That certificate did not sign this store");
    }
  };

  return {
    loadIdentity: loadIdentity,
    importFromHandoff: function (handoff, oneTimeKey) {
      if (oneTimeKey.length !== KEY_BYTES) {
        throw codedError("HANDOFF_INVALID", "The one-time key must be 32 bytes");
      }
      const plain = open(readSealed(handoff), oneTimeKey, "HANDOFF_INVALID");
      if (plain.renewal === true) return keep(renewed(plain, loadIdentity()));
      const found = fromPlain(plain);
      accept(found);
      return keep(found);
    },
    authorCsr: authorCsr,
    removeSharedCopy: function () {
      // Only once the store has a certificate of its own to keep working with.
      if (!stored() || !sharedPresent()) return false;
      try {
        fs.unlinkSync(shared);
        return true;
      } catch {
        return false;
      }
    },
    status: function () {
      const identity = loadIdentity();
      const leaf = identity ? identity.distributor.chain[0] : null;
      const end = identity && validUntil(identity);
      return {
        validUntil: end ? end.toISOString() : null,
        deviceIds: leaf ? certificateDeviceIds(leaf) : [],
        signsApps: identity !== null,
        sharedCopyPresent: sharedPresent(),
        present: stored() !== null
      };
    }
  };
}
