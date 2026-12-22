// SPDX-License-Identifier: GPL-3.0-only
// A TUF-style client for the TizenShelf catalog: timestamp, targets, then files by hash, all signed with Sigstore.

// It keeps TUF's client workflow (spec 5.4 to 5.6) with consistent targets
// and two mirrors, and drops what Sigstore keyless signing replaces: no root
// metadata, no keys, no snapshot. Each metadata file is `{ signed, bundle }`:
// a Sigstore bundle over the canonical JSON of `signed`, made by one of the
// catalog's own GitHub workflows (see sigstore.ts and `CatalogTrust`). The
// timestamp (valid a day, re-signed twice a day) pins the targets file by
// version, length and SHA-256; versions never go down. Every failure is an
// Error with a `code`: ROLLBACK, EXPIRED, BAD_SIGNATURE, WRONG_SIGNER,
// LENGTH_MISMATCH, HASH_MISMATCH, NOT_FOUND, TOO_LARGE, BAD_METADATA for a
// document that is not shaped like catalog metadata, or IMPLAUSIBLE for an
// expiry or version too far ahead (one rogue signature must not freeze the
// catalog: every later real version would look like a rollback). Nothing here keeps state:
// the caller stores `catalog.state` after a successful refresh.

import * as buffers from "./buffers";
import { canonicalJson } from "./canonical-json";
import { codedError } from "./errors";
import type { FetchHead } from "./fetch";
import { verifySha256 } from "./hash";
import { trimSlashes } from "./module-source";
import { verifyBundle, type SignerPolicy } from "./sigstore";

/** Fetches `url`, reading at most about `maxBytes`; null means 404. */
export type Fetch = (
  url: string,
  maxBytes: number,
  onBytes?: (received: number) => void,
  cancel?: Promise<unknown>,
  head?: FetchHead
) => Promise<Buffer | null>;

/** What the client trusts: Sigstore's roots and the catalog's signing workflows. Ships with the store. */
export interface CatalogTrust {
  /** Sigstore's trusted_root.json (Fulcio CAs and Rekor keys). */
  sigstore: object;
  signers: SignerPolicy;
  /**
   * Who may sign a recovery document (recovery/<epoch>.json), which lets the
   * timestamps of a new epoch start their versions over. Left out, no
   * recovery is ever taken. See docs/security/trust-recovery.md.
   */
  recovery?: SignerPolicy;
}

const CATALOG_REPOSITORY = "https://github.com/tizenshelf/tizenshelf-catalog";

/**
 * Who signs the catalog: its publish and timestamp workflows, run on main,
 * with GitHub's OIDC token. Changing this needs a store update.
 */
export const CATALOG_SIGNERS: SignerPolicy = {
  identities: [
    CATALOG_REPOSITORY + "/.github/workflows/publish.yml@refs/heads/main",
    CATALOG_REPOSITORY + "/.github/workflows/timestamp.yml@refs/heads/main"
  ],
  issuer: "https://token.actions.githubusercontent.com",
  repository: CATALOG_REPOSITORY,
  ref: "refs/heads/main"
};

/**
 * Who signs a recovery document: the catalog's recovery workflow on main, which runs only
 * behind an environment with a required reviewer. Changing this needs a store update.
 */
export const CATALOG_RECOVERY_SIGNERS: SignerPolicy = {
  identities: [CATALOG_REPOSITORY + "/.github/workflows/recovery.yml@refs/heads/main"],
  issuer: CATALOG_SIGNERS.issuer,
  repository: CATALOG_REPOSITORY,
  ref: "refs/heads/main"
};

/** The newest versions seen: a refresh never goes below them within an epoch. */
export interface TrustState {
  /** The trust epoch; absent is 0. A higher one needs a recovery document. */
  epoch?: number;
  timestampVersion: number;
  targetsVersion: number;
}

export interface TargetInfo {
  length: number;
  hashes: { sha256: string };
  custom?: Record<string, unknown>;
}

export interface Catalog {
  targets: Record<string, TargetInfo>;
  state: TrustState;
  /** When the targets metadata expires. */
  expires: string;
  /** When the timestamp that verified expires (it is signed to last a day): a bound on the time. */
  timestampExpires: string;
  /**
   * True when both mirrors answered with different timestamps. Not a failure
   * (a CDN cache can lag behind): the newest timestamp that verified was used.
   * A caller reports a mismatch that lasts more than a day as a health fault.
   */
  mirrorMismatch: boolean;
}

export interface RefreshOptions {
  mirrors: [string, string];
  fetch: Fetch;
  trust: CatalogTrust;
  state: TrustState;
  now: Date;
  /** Skip the expiry checks: only for the catalog tools re-signing a lapsed site, never on a TV. */
  ignoreExpiry?: boolean;
  /**
   * Called with each part of the new trust state as soon as it has verified:
   * the timestamp version, then the targets version. A caller that stores
   * these (atomically) keeps a refresh that fails later from widening the
   * window for older, unexpired metadata.
   */
  onTrusted?: (partial: Partial<TrustState>) => void;
}

export interface TargetOptions {
  mirrors: [string, string];
  fetch: Fetch;
  catalog: Catalog;
  path: string;
}

// A Sigstore bundle is about 8 KB: a Fulcio certificate twice and a Merkle path.
const MAX_TIMESTAMP_BYTES = 64 * 1024;
const MAX_TARGETS_BYTES = 4 * 1024 * 1024;

const DAY_MS = 24 * 60 * 60 * 1000;
// How far ahead an expiry may lie: the catalog signs a day and 90 days, so this leaves room for clock drift.
const MAX_AHEAD_MS: Record<string, number> = { timestamp: 7 * DAY_MS, targets: 120 * DAY_MS };
// The catalog adds one per signing (twice a day): a bigger jump is not a real catalog.
const MAX_VERSION_JUMP = 1000000;

type Obj = Record<string, unknown>;

interface Envelope {
  signed: Obj;
  bundle: unknown;
}

function bad(what: string): Error {
  return codedError("BAD_METADATA", "The catalog metadata has no valid " + what);
}

function obj(value: unknown, what: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad(what);
  return value as Obj;
}

function str(value: unknown, what: string): string {
  if (typeof value !== "string") throw bad(what);
  return value;
}

function int(value: unknown, what: string): number {
  if (typeof value !== "number" || Math.floor(value) !== value || value < 0) throw bad(what);
  return value;
}

function has(record: Obj, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function parseEnvelope(data: Buffer, type: string): Envelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString("utf8"));
  } catch {
    throw bad(type + " JSON");
  }
  const top = obj(parsed, type + " document");
  const signed = obj(top.signed, type + " signed part");
  if (signed._type !== type) throw bad(type + " type");
  return { signed: signed, bundle: obj(top.bundle, type + " signature bundle") };
}

// The bundle must be a Sigstore signature over the canonical JSON of `signed` by a catalog workflow.
function checkSignature(envelope: Envelope, trust: CatalogTrust): void {
  const data = buffers.fromString(canonicalJson(envelope.signed));
  verifyBundle(envelope.bundle, data, trust.sigstore, trust.signers);
}

function checkFresh(signed: Obj, role: string, now: Date): void {
  const expires = Date.parse(str(signed.expires, role + " expiry"));
  if (isNaN(expires)) throw bad(role + " expiry");
  if (expires <= now.getTime()) {
    throw codedError("EXPIRED", "The " + role + " metadata has expired");
  }
  if (expires > now.getTime() + MAX_AHEAD_MS[role]) {
    throw codedError("IMPLAUSIBLE", "The " + role + " metadata expires too far ahead");
  }
}

function checkVersion(version: number, seen: number, role: string): void {
  if (version < seen) {
    throw codedError("ROLLBACK", "The " + role + " is older than one already seen");
  }
  if (version - seen > MAX_VERSION_JUMP) {
    throw codedError("IMPLAUSIBLE", "The " + role + " version jumps too far ahead");
  }
}

function join(base: string, path: string): string {
  return trimSlashes(base) + "/" + path;
}

interface Fetched {
  data: Buffer | null;
  error: Error | null;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

// One mirror's answer to one path: bytes, a 404 (data null), or the reason it failed.
function fetchOne(
  mirror: string,
  fetch: Fetch,
  path: string,
  maxBytes: number,
  enforceLimit: boolean
): Promise<Fetched> {
  return fetch(join(mirror, path), maxBytes).then(
    function (data) {
      if (enforceLimit && data && data.length > maxBytes) {
        return {
          data: null,
          error: codedError("TOO_LARGE", path + " is larger than " + String(maxBytes) + " bytes")
        };
      }
      return { data: data, error: null };
    },
    function (error: unknown) {
      return { data: null, error: asError(error) };
    }
  );
}

/**
 * Asks the mirrors in turn (`first` goes first) and returns what `verify`
 * accepts. Bytes one mirror serves that fail the check do not stop the other
 * mirror from being tried. Null means no mirror has the file; when some
 * mirror failed in another way, the first such failure is thrown.
 */
function fetchVerified<T>(
  mirrors: [string, string],
  fetch: Fetch,
  path: string,
  maxBytes: number,
  enforceLimit: boolean,
  verify: (data: Buffer) => T,
  first: number
): Promise<T | null> {
  const order = first === 1 ? [mirrors[1], mirrors[0]] : [mirrors[0], mirrors[1]];
  const failure: { fetch: Error | null; verify: Error | null } = { fetch: null, verify: null };
  function attempt(index: number): Promise<T | null> {
    if (index >= order.length) {
      // Bytes that failed the check are always an error; a mirror that merely
      // errored only is one when nothing says the file does not exist.
      if (failure.verify) return Promise.reject(failure.verify);
      if (failure.fetch) return Promise.reject(failure.fetch);
      return Promise.resolve(null);
    }
    return fetchOne(order[index], fetch, path, maxBytes, enforceLimit).then(function (answer) {
      if (answer.error) {
        failure.fetch = failure.fetch ?? answer.error;
        return attempt(index + 1);
      }
      if (!answer.data) return attempt(index + 1);
      try {
        return verify(answer.data);
      } catch (error) {
        failure.verify = failure.verify ?? asError(error);
        return attempt(index + 1);
      }
    });
  }
  return attempt(0);
}

function required<T>(value: T | null, path: string): T {
  if (value === null) throw codedError("NOT_FOUND", path + " is not on any mirror");
  return value;
}

function checkHashes(data: Buffer, meta: Obj, path: string): void {
  if (has(meta, "length") && int(meta.length, "length") !== data.length) {
    throw codedError("LENGTH_MISMATCH", path + " does not have the length its parent lists");
  }
  if (has(meta, "hashes")) {
    const hashes = obj(meta.hashes, "hashes");
    if (has(hashes, "sha256")) verifySha256(data, str(hashes.sha256, "sha256"));
  }
}

interface TimestampChoice {
  envelope: Envelope;
  epoch: number;
  version: number;
  mirror: number;
}

function epochOf(signed: Obj): number {
  return has(signed, "epoch") ? int(signed.epoch, "timestamp epoch") : 0;
}

// Both mirrors are asked; each answer is checked on its own, and the highest
// timestamp version that verifies wins (the first mirror on a tie).
function chooseTimestamp(
  options: RefreshOptions
): Promise<{ choice: TimestampChoice; mismatch: boolean }> {
  const path = "timestamp.json";
  return Promise.all([
    fetchOne(options.mirrors[0], options.fetch, path, MAX_TIMESTAMP_BYTES, true),
    fetchOne(options.mirrors[1], options.fetch, path, MAX_TIMESTAMP_BYTES, true)
  ]).then(function (answers) {
    const choices: TimestampChoice[] = [];
    const failure: { error: Error | null } = { error: null };
    answers.forEach(function (answer, mirror) {
      if (answer.error) {
        failure.error = failure.error ?? answer.error;
        return;
      }
      if (!answer.data) return;
      // The same bytes from both mirrors (the usual case) are verified once.
      const first = answers[0].data;
      if (mirror === 1 && first?.equals(answer.data)) return;
      try {
        const envelope = parseEnvelope(answer.data, "timestamp");
        const version = int(envelope.signed.version, "timestamp version");
        const epoch = epochOf(envelope.signed);
        const seenEpoch = options.state.epoch ?? 0;
        if (epoch < seenEpoch) {
          throw codedError("ROLLBACK", "The timestamp is from an older trust epoch");
        }
        // A new epoch starts the versions over; its recovery document is checked next.
        checkVersion(version, epoch > seenEpoch ? 0 : options.state.timestampVersion, "timestamp");
        if (!options.ignoreExpiry) checkFresh(envelope.signed, "timestamp", options.now);
        checkSignature(envelope, options.trust);
        choices.push({ envelope: envelope, epoch: epoch, version: version, mirror: mirror });
      } catch (error) {
        failure.error = failure.error ?? asError(error);
      }
    });
    if (choices.length === 0) {
      throw failure.error ?? codedError("NOT_FOUND", path + " is not on any mirror");
    }
    const best = choices.reduce(function (winner, candidate) {
      if (candidate.epoch !== winner.epoch)
        return candidate.epoch > winner.epoch ? candidate : winner;
      return candidate.version > winner.version ? candidate : winner;
    });
    const first = answers[0].data;
    const second = answers[1].data;
    const mismatch = first !== null && second !== null && !first.equals(second);
    return checkRecovery(options, best).then(function () {
      return { choice: best, mismatch: mismatch };
    });
  });
}

/**
 * Brings the catalog up to date: the timestamp (both mirrors, the newest that
 * verifies), then the targets it pins. Resolves with the targets and the new
 * trust state; rejects with a coded error and leaves `options.state` untouched.
 */
export function refreshCatalog(options: RefreshOptions): Promise<Catalog> {
  const trust = function (partial: Partial<TrustState>): void {
    if (options.onTrusted) options.onTrusted(partial);
  };
  return chooseTimestamp(options).then(function (picked) {
    const timestamp = picked.choice.envelope;
    const timestampVersion = picked.choice.version;
    const epoch = picked.choice.epoch;
    const renewed = epoch > (options.state.epoch ?? 0);
    const seenTargets = renewed ? 0 : options.state.targetsVersion;
    trust(
      renewed
        ? { epoch: epoch, timestampVersion: timestampVersion, targetsVersion: 0 }
        : { timestampVersion: timestampVersion }
    );
    const targetsMeta = obj(
      obj(timestamp.signed.meta, "timestamp meta")["targets.json"],
      "targets entry"
    );
    const targetsVersion = int(targetsMeta.version, "targets version");
    checkVersion(targetsVersion, seenTargets, "targets");
    // The timestamp pins the file by length and hash: a mirror can not swap in another signed one.
    int(targetsMeta.length, "targets length");
    str(obj(targetsMeta.hashes, "targets hashes").sha256, "targets sha256");
    const targetsPath = String(targetsVersion) + ".targets.json";
    return fetchVerified(
      options.mirrors,
      options.fetch,
      targetsPath,
      MAX_TARGETS_BYTES,
      true,
      function (data) {
        checkHashes(data, targetsMeta, targetsPath);
        const targets = parseEnvelope(data, "targets");
        if (int(targets.signed.version, "targets version") !== targetsVersion) {
          throw codedError("ROLLBACK", "The targets have a different version than listed");
        }
        if (!options.ignoreExpiry) checkFresh(targets.signed, "targets", options.now);
        checkSignature(targets, options.trust);
        return targets;
      },
      picked.choice.mirror
    ).then(function (found) {
      const targets = required(found, targetsPath);
      trust({ targetsVersion: targetsVersion });
      return {
        targets: readTargets(targets.signed),
        expires: str(targets.signed.expires, "targets expiry"),
        timestampExpires: str(picked.choice.envelope.signed.expires, "timestamp expiry"),
        mirrorMismatch: picked.mismatch,
        state: epoch
          ? { epoch: epoch, timestampVersion: timestampVersion, targetsVersion: targetsVersion }
          : { timestampVersion: timestampVersion, targetsVersion: targetsVersion }
      };
    });
  });
}

const MAX_RECOVERY_BYTES = 64 * 1024;

// A timestamp of a newer epoch counts only with recovery/<epoch>.json, signed by the recovery
// workflow: the normal signers alone can never reset the versions a TV has seen.
function checkRecovery(options: RefreshOptions, choice: TimestampChoice): Promise<void> {
  if (choice.epoch <= (options.state.epoch ?? 0)) return Promise.resolve();
  const path = "recovery/" + String(choice.epoch) + ".json";
  const policy = options.trust.recovery;
  return fetchVerified(
    options.mirrors,
    options.fetch,
    path,
    MAX_RECOVERY_BYTES,
    true,
    function (data) {
      const recovery = parseEnvelope(data, "recovery");
      if (int(recovery.signed.epoch, "recovery epoch") !== choice.epoch) {
        throw bad("recovery epoch");
      }
      if (!policy) {
        throw codedError("WRONG_SIGNER", "This store takes no trust recovery");
      }
      checkSignature(recovery, { sigstore: options.trust.sigstore, signers: policy });
      return true;
    },
    choice.mirror
  ).then(function (found) {
    required(found, path);
  });
}

function readTargets(signed: Obj): Record<string, TargetInfo> {
  const listed = obj(signed.targets, "targets");
  // No prototype: a target called __proto__ or constructor is an ordinary name.
  const result = Object.create(null) as Record<string, TargetInfo>;
  Object.keys(listed).forEach(function (path) {
    const info = obj(listed[path], "target " + path);
    const hashes = obj(info.hashes, "hashes of " + path);
    const target: TargetInfo = {
      length: int(info.length, "length of " + path),
      hashes: { sha256: str(hashes.sha256, "sha256 of " + path).toLowerCase() }
    };
    if (has(info, "custom")) target.custom = obj(info.custom, "custom of " + path);
    result[path] = target;
  });
  return result;
}

// Consistent snapshots: the file lives at targets/<dir>/<sha256>.<name>.
function targetUrlPath(path: string, sha256: string): string {
  const slash = path.lastIndexOf("/");
  return "targets/" + path.slice(0, slash + 1) + sha256 + "." + path.slice(slash + 1);
}

/**
 * Downloads a catalog target and checks its length, then its hash, before
 * returning it; bytes that fail go on to the other mirror. Rejects with
 * NOT_FOUND, LENGTH_MISMATCH or HASH_MISMATCH.
 */
export function fetchTarget(options: TargetOptions): Promise<Buffer> {
  const listed = options.catalog.targets;
  if (!Object.prototype.hasOwnProperty.call(listed, options.path)) {
    return Promise.reject(codedError("NOT_FOUND", options.path + " is not in the catalog"));
  }
  const info = listed[options.path];
  const urlPath = targetUrlPath(options.path, info.hashes.sha256);
  // One byte more than listed, so a padded file is seen as padded.
  return fetchVerified(
    options.mirrors,
    options.fetch,
    urlPath,
    info.length + 1,
    false,
    function (body) {
      if (body.length !== info.length) {
        throw codedError("LENGTH_MISMATCH", options.path + " does not have its listed length");
      }
      verifySha256(body, info.hashes.sha256);
      return body;
    },
    0
  ).then(function (body) {
    return required(body, urlPath);
  });
}
