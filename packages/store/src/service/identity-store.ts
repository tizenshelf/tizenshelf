// SPDX-License-Identifier: GPL-3.0-only
// The TV's signing certificate: kept in the store's private folder, optionally behind a PIN.

import * as crypto from "crypto";
import * as fs from "fs";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { certificateDeviceIds, certificateNotAfter } from "@tizenshelf/core/dist/device";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { SigningIdentity, SigningKey } from "@tizenshelf/core/dist/pkcs12";
import { readJson, writeJsonAtomic } from "./state";

export const TIZENBREW_INSTALLER_FILE = "/home/owner/share/tizenbrewInstallerConfig.json";

export interface IdentityStatus {
  /** ISO time the certificate stops working, or null without one. */
  validUntil: string | null;
  /** The TV ids the certificate lets apps be installed on. */
  deviceIds: string[];
  /** The store can sign apps right now (a certificate is present and not locked). */
  signsApps: boolean;
  /** TizenBrew Installer's shared copy of the certificate is still on the TV. */
  sharedCopyPresent: boolean;
  present: boolean;
  /** A PIN protects the certificate and it has not been entered since the store started. */
  locked: boolean;
}

export interface IdentityStore {
  /** The certificate, or null when there is none or it is locked. */
  loadIdentity(): SigningIdentity | null;
  /** Takes a certificate sent by the installer: AES-256-GCM `{v, iv, tag, data}` under a one-time key. */
  importFromHandoff(file: Buffer, oneTimeKey: Buffer): SigningIdentity;
  /** Protects the certificate with a PIN; the store unlocks it from then on with `unlock`. */
  setPin(pin: string): void;
  unlock(pin: string): void;
  /** The certificate encrypted under a passphrase, for the phone page. */
  exportBackup(passphrase: string): Buffer;
  /** The reverse of `exportBackup`; the certificate is kept as the store's own. */
  importBackup(file: Buffer, passphrase: string): SigningIdentity;
  /** Deletes TizenBrew Installer's shared copy once the store has its own. */
  removeSharedCopy(): boolean;
  status: () => IdentityStatus;
}

interface StoredKey {
  key: string;
  chain: string[];
}
interface Plain {
  author: StoredKey;
  distributor: StoredKey;
}
interface Sealed {
  v: 1;
  kdf?: "scrypt" | "pbkdf2";
  salt?: string;
  iv: string;
  tag: string;
  data: string;
}
interface Stored {
  v: 1;
  pin: boolean;
  plain?: Plain;
  sealed?: Sealed;
}

const PBKDF2_ROUNDS = 200000;
export const MIN_PASSPHRASE = 12;
const IV_BYTES_EXPECTED = 12;
const TAG_BYTES_EXPECTED = 16;
const KEY_BYTES = 32;
const IV_BYTES = 12;

const cryptoModule = crypto as unknown as {
  scryptSync?: (pin: string, salt: Buffer, length: number) => Buffer;
};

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

function toPlain(identity: SigningIdentity): Plain {
  return { author: wrapKey(identity.author), distributor: wrapKey(identity.distributor) };
}

function fromPlain(plain: Plain): SigningIdentity {
  return { author: unwrapKey(plain.author), distributor: unwrapKey(plain.distributor) };
}

function derive(password: string, kdf: "scrypt" | "pbkdf2", salt: Buffer): Buffer {
  if (kdf === "scrypt") {
    if (!cryptoModule.scryptSync) {
      throw codedError("KDF_UNAVAILABLE", "This Node cannot open a file protected with scrypt");
    }
    return cryptoModule.scryptSync(password, salt, KEY_BYTES);
  }
  return crypto.pbkdf2Sync(password, salt, PBKDF2_ROUNDS, KEY_BYTES, "sha256");
}

function seal(plain: Plain, key: Buffer, extra: Partial<Sealed>): Sealed {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(fromString(JSON.stringify(plain))), cipher.final()]);
  return {
    v: 1,
    ...extra,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64")
  };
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

function kdfFor(): "scrypt" | "pbkdf2" {
  return cryptoModule.scryptSync ? "scrypt" : "pbkdf2";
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
  let unlocked: SigningIdentity | null = null;

  const stored = function (): Stored | null {
    return readJson<Stored | null>(file, null);
  };
  const keep = function (identity: SigningIdentity): SigningIdentity {
    writeJsonAtomic(file, { v: 1, pin: false, plain: toPlain(identity) });
    unlocked = identity;
    return identity;
  };
  const loadIdentity = function (): SigningIdentity | null {
    if (unlocked) return unlocked;
    const saved = stored();
    if (saved && !saved.pin && saved.plain) {
      try {
        unlocked = fromPlain(saved.plain);
      } catch {
        return null;
      }
    }
    return unlocked;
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
      const found = fromPlain(open(readSealed(handoff), oneTimeKey, "HANDOFF_INVALID"));
      accept(found);
      return keep(found);
    },
    setPin: function (pin) {
      const identity = loadIdentity();
      if (!identity) throw codedError("NO_IDENTITY", "There is no certificate to protect");
      if (pin.length < 4)
        throw codedError("BAD_REQUEST", "The PIN must have at least 4 characters");
      const kdf = kdfFor();
      const salt = crypto.randomBytes(16);
      const sealed = seal(toPlain(identity), derive(pin, kdf, salt), {
        kdf: kdf,
        salt: salt.toString("base64")
      });
      writeJsonAtomic(file, { v: 1, pin: true, sealed: sealed });
    },
    unlock: function (pin) {
      const saved = stored();
      if (!saved?.pin || !saved.sealed) return;
      const sealed = saved.sealed;
      const salt = fromString(sealed.salt ?? "", "base64");
      unlocked = fromPlain(open(sealed, derive(pin, sealed.kdf ?? "pbkdf2", salt), "BAD_PASSWORD"));
    },
    exportBackup: function (passphrase) {
      const identity = loadIdentity();
      if (!identity) throw codedError("NO_IDENTITY", "There is no certificate to back up");
      // The backup is the only form in which the key leaves the TV, and a file can be tried offline.
      if (passphrase.length < MIN_PASSPHRASE) {
        throw codedError("BAD_REQUEST", "The passphrase needs at least 12 characters");
      }
      const salt = crypto.randomBytes(16);
      const sealed = seal(toPlain(identity), derive(passphrase, "pbkdf2", salt), {
        kdf: "pbkdf2",
        salt: salt.toString("base64")
      });
      return fromString(JSON.stringify(sealed));
    },
    importBackup: function (backup, passphrase) {
      const sealed = readSealed(backup);
      const salt = fromString(sealed.salt ?? "", "base64");
      const found = fromPlain(open(sealed, derive(passphrase, "pbkdf2", salt), "BAD_PASSWORD"));
      accept(found);
      return keep(found);
    },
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
      const saved = stored();
      const leaf = identity ? identity.distributor.chain[0] : null;
      const author = identity ? identity.author.chain[0] : null;
      const ends = [author, leaf]
        .map(function (der) {
          return der ? certificateNotAfter(der) : null;
        })
        .filter(function (date): date is Date {
          return date !== null;
        })
        .sort(function (a, b) {
          return a.getTime() - b.getTime();
        });
      return {
        validUntil: ends.length ? ends[0].toISOString() : null,
        deviceIds: leaf ? certificateDeviceIds(leaf) : [],
        signsApps: identity !== null,
        sharedCopyPresent: sharedPresent(),
        present: saved !== null,
        locked: saved !== null && saved.pin && identity === null
      };
    }
  };
}
