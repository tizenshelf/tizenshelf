// Keeps the signed catalog in the private data folder: refresh it, show the last good copy when a refresh fails.
// Written for TizenShelf (GPL-3.0).

import {
  isRevoked,
  isRolledOut,
  readRevocations,
  validateEntry,
  type CatalogEntry,
  type RevocationList
} from "@tizenshelf/core/dist/catalog";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { codedError } from "@tizenshelf/core/dist/errors";
import { httpFetch } from "@tizenshelf/core/dist/fetch";
import { sha256Hex, verifySha256 } from "@tizenshelf/core/dist/hash";
import {
  CATALOG_RECOVERY_SIGNERS,
  CATALOG_SIGNERS,
  fetchTarget,
  refreshCatalog,
  type CatalogTrust,
  type Fetch,
  type TargetInfo,
  type TrustState
} from "@tizenshelf/core/dist/tuf-verify";
import * as trusted from "./trusted-root.json";
import { COMMUNITY_TARGET, readCommunity, type CommunityRow } from "./community";
import { readJson, writeJsonAtomic } from "./state";
import { contains } from "./util";

export const MIRRORS: [string, string] = [
  "https://tizenshelf.github.io/tizenshelf-catalog/",
  "https://cdn.jsdelivr.net/gh/tizenshelf/tizenshelf-catalog@gh-pages/"
];
const FETCH_TIMEOUT_MS = 20000;
const REVOCATIONS_TARGET = "revocations.json";
const FRESH_MS = 24 * 60 * 60 * 1000;
// Installs and updates need a timestamp verified this recently, so a blocked network cannot
// keep a TV installing versions revoked since (a stale catalog is only for display).
const USABLE_MS = 2 * FRESH_MS;

export interface CatalogView {
  /** The entries this TV may be offered: rolled out to it and not revoked. */
  entries: CatalogEntry[];
  fetchedAt: string;
  /** When the signed targets metadata runs out. */
  expires: string;
  /** The last refresh failed (or the copy has expired): what is shown is the last good one. */
  stale: boolean;
  /** The signed community list (not reviewed); the controller shows it only when the switch is on. */
  community: CommunityRow[];
}

export interface CatalogSync {
  refresh(): Promise<CatalogView>;
  current(): CatalogView | null;
  /** An entry the TV may be offered, or null. */
  entry(id: string): CatalogEntry | null;
  /** Like `entry`, and a community row too when `community` is true (the switch is on). */
  installable(id: string, community: boolean): CatalogEntry | null;
  /** An entry of the last good catalog, whether or not it is offered (for undo and removal). */
  knownEntry(id: string): CatalogEntry | null;
  /** Whether a version of an entry is revoked, by the entry or by the signed revocation list. */
  revoked(entry: CatalogEntry, version: string): boolean;
  /** The signed metadata has not run out and verified within two days: installs, updates and undo need this. */
  usable(): boolean;
  /** The last successful refresh is less than a day old: undo needs this (revocations must be recent). */
  fresh(): boolean;
  /** The artifact's bytes, checked against the entry's size and sha256. */
  artifact(entry: CatalogEntry): Promise<Buffer>;
}

export interface CatalogSyncDeps {
  mirrors: [string, string];
  fetch: Fetch;
  /** `<private>/catalog`. */
  stateDir: string;
  now(): Date;
  earlyGroup(): boolean;
  /** Sigstore's trusted root (trusted_root.json); the bundled one when left out. */
  root?: object;
}

interface Saved {
  entries: CatalogEntry[];
  revocations: RevocationList;
  community?: CommunityRow[];
  fetchedAt: string;
  expires: string;
  /** The signed SHA-256 of each entry target the kept entries came from. */
  hashes?: Record<string, string>;
  /** The trusted root this view was fetched under. */
  rootDigest?: string;
}

/** The version a catalog entry offers: the npm version or the tag. */
export function entryVersion(entry: CatalogEntry): string {
  return entry.source.type === "npm" ? entry.source.version : entry.source.tag;
}

/** Whether two version names are the same release: a tag's "v" and the widget's bare number are. */
export function sameVersion(a: string, b: string): boolean {
  return a.replace(/^v/, "") === b.replace(/^v/, "");
}

/** The bounded fetch over https with the 20 second limit; `ca` adds trusted roots for old TVs. */
export function createFetch(ca?: string | string[]): Fetch {
  return function (url, maxBytes) {
    return httpFetch(url, maxBytes, { timeoutMs: FETCH_TIMEOUT_MS, ca: ca });
  };
}

function hashesOf(targets: Record<string, TargetInfo>, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  names.forEach(function (name) {
    out[name] = targets[name].hashes.sha256;
  });
  return out;
}

function bundledRoot(): object {
  return JSON.parse(JSON.stringify(trusted)) as object;
}

export function createCatalogSync(deps: CatalogSyncDeps): CatalogSync {
  const trustFile = deps.stateDir + "/trust.json";
  const trust: CatalogTrust = {
    sigstore: deps.root ?? bundledRoot(),
    signers: CATALOG_SIGNERS,
    recovery: CATALOG_RECOVERY_SIGNERS
  };
  // The saved trust state belongs to the trust it started from: a build with another
  // (a test build, then a release, or a new Sigstore root) starts again from its own. Only the
  // root and the signers count, as before recovery existed, so adding it resets no TV.
  const rootDigest = sha256Hex(
    fromString(JSON.stringify({ sigstore: trust.sigstore, signers: trust.signers }))
  );
  const viewFile = deps.stateDir + "/view.json";
  let saved: Saved | null = readJson<Saved | null>(viewFile, null);
  // A view fetched under another root (a test catalog, then a release) is not this build's to use.
  if (saved && saved.rootDigest !== rootDigest) saved = null;
  let failed = false;
  let running: Promise<CatalogView> | null = null;

  const known = function (id: string): CatalogEntry | null {
    const found = (saved ? saved.entries : []).filter(function (entry) {
      return entry.id === id;
    });
    return found.length ? found[0] : null;
  };
  const revoked = function (entry: CatalogEntry, version: string): boolean {
    return isRevoked(entry, version, saved ? saved.revocations : undefined);
  };
  const offered = function (entry: CatalogEntry): boolean {
    return (
      isRolledOut(entry, deps.now(), deps.earlyGroup()) && !revoked(entry, entryVersion(entry))
    );
  };
  const viewOf = function (copy: Saved): CatalogView {
    return {
      entries: copy.entries.filter(offered),
      fetchedAt: copy.fetchedAt,
      expires: copy.expires,
      stale: failed || Date.parse(copy.expires) <= deps.now().getTime(),
      community: (copy.community ?? []).filter(function (row) {
        return !revoked(row, entryVersion(row));
      })
    };
  };
  const current = function (): CatalogView | null {
    return saved ? viewOf(saved) : null;
  };

  const download = function (): Promise<CatalogView> {
    const initial: TrustState = { timestampVersion: 0, targetsVersion: 0 };
    const kept = readJson<(TrustState & { rootDigest?: string }) | null>(trustFile, null);
    const state: TrustState & { rootDigest?: string } =
      kept?.rootDigest === rootDigest ? kept : { ...initial, rootDigest: rootDigest };
    return refreshCatalog({
      mirrors: deps.mirrors,
      fetch: deps.fetch,
      trust: trust,
      state: state,
      now: deps.now(),
      // Versions that verified are kept even if the refresh fails later, so an
      // older (unexpired) copy can not be replayed after it.
      onTrusted: function (partial) {
        Object.assign(state, partial);
        writeJsonAtomic(trustFile, state);
      }
    }).then(function (catalog) {
      const names = Object.keys(catalog.targets);
      const reads = names
        .filter(function (name) {
          return name.endsWith(".json") && name !== REVOCATIONS_TARGET && name !== COMMUNITY_TARGET;
        })
        .map(function (name) {
          return fetchTarget({
            mirrors: deps.mirrors,
            fetch: deps.fetch,
            catalog: catalog,
            path: name
          }).then(
            function (data) {
              try {
                const entry = validateEntry(JSON.parse(data.toString("utf8")));
                return name === entry.id + ".json" ? entry : null;
              } catch {
                // One damaged entry never hides the others.
                return null;
              }
            },
            function (error: unknown) {
              // A target that does not match its signed hash is an attack, not a gap: the refresh fails.
              const code = (error as { code?: unknown }).code;
              if (code === "HASH_MISMATCH" || code === "LENGTH_MISMATCH") throw error;
              // One target neither mirror has (or that lags) keeps the copy from the last refresh,
              // but only when the signed list still names those bytes: never an old entry under
              // a new signature. Otherwise that entry is left out until the mirrors have it.
              const id = name.replace(/\.json$/, "");
              return saved?.hashes?.[name] === catalog.targets[name].hashes.sha256
                ? known(id)
                : null;
            }
          );
        });
      const revocations: Promise<RevocationList> = contains(names, REVOCATIONS_TARGET)
        ? fetchTarget({
            mirrors: deps.mirrors,
            fetch: deps.fetch,
            catalog: catalog,
            path: REVOCATIONS_TARGET
          }).then(readRevocations)
        : Promise.resolve({ revoked: [] });
      // A damaged or missing list is an empty one: it must never stop the catalog from refreshing.
      const community: Promise<CommunityRow[]> = contains(names, COMMUNITY_TARGET)
        ? fetchTarget({
            mirrors: deps.mirrors,
            fetch: deps.fetch,
            catalog: catalog,
            path: COMMUNITY_TARGET
          }).then(readCommunity, function () {
            return [];
          })
        : Promise.resolve([]);
      return Promise.all([Promise.all(reads), revocations, community]).then(function (results) {
        const fresh: Saved = {
          entries: results[0].filter(function (entry): entry is CatalogEntry {
            return entry !== null;
          }),
          revocations: results[1],
          community: results[2],
          fetchedAt: deps.now().toISOString(),
          expires: catalog.expires,
          hashes: hashesOf(catalog.targets, names),
          rootDigest: rootDigest
        };
        writeJsonAtomic(trustFile, { ...catalog.state, rootDigest: rootDigest });
        writeJsonAtomic(viewFile, fresh);
        saved = fresh;
        failed = false;
        return viewOf(fresh);
      });
    });
  };

  return {
    refresh: function () {
      if (running) return running;
      const attempt = download().then(
        function (view) {
          running = null;
          return view;
        },
        function (error: unknown) {
          running = null;
          failed = true;
          const view = current();
          if (view) return view;
          throw error;
        }
      );
      running = attempt;
      return attempt;
    },
    current: current,
    entry: function (id) {
      const found = known(id);
      return found && offered(found) ? found : null;
    },
    installable: function (id, withCommunity) {
      const found = known(id);
      if (found) return offered(found) ? found : null;
      const rows = withCommunity && saved?.community ? saved.community : [];
      // Community rows are not reviewed, but a revocation still holds for them.
      const row = rows.filter(function (item) {
        return item.id === id && !revoked(item, entryVersion(item));
      });
      return row.length ? row[0] : null;
    },
    usable: function () {
      const now = deps.now().getTime();
      return (
        saved !== null &&
        Date.parse(saved.expires) > now &&
        now - Date.parse(saved.fetchedAt) < USABLE_MS
      );
    },
    fresh: function () {
      return (
        saved !== null && !failed && deps.now().getTime() - Date.parse(saved.fetchedAt) < FRESH_MS
      );
    },
    knownEntry: known,
    revoked: revoked,
    artifact: function (entry) {
      return deps.fetch(entry.artifact.url, entry.artifact.size + 1).then(function (data) {
        if (data === null) throw codedError("NOT_FOUND", entry.id + " has no download");
        if (data.length !== entry.artifact.size) {
          throw codedError("LENGTH_MISMATCH", entry.id + " does not have its listed size");
        }
        verifySha256(data, entry.artifact.sha256);
        return data;
      });
    }
  };
}
