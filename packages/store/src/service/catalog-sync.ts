// SPDX-License-Identifier: GPL-3.0-only
// Keeps the signed catalog in the private data folder: refresh it, show the last good copy when a refresh fails.

import type { IncomingHttpHeaders } from "http";
import {
  currentVersion,
  entryVersion,
  isRevoked,
  isRolledOut,
  revocationReason,
  readRevocations,
  validateEntry,
  type CatalogEntry,
  type RevocationList
} from "@tizenshelf/core/dist/catalog";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { codedError } from "@tizenshelf/core/dist/errors";
import { httpFetch } from "@tizenshelf/core/dist/fetch";
import { sha256Hex, verifySha256 } from "@tizenshelf/core/dist/hash";
import { packageIdFor } from "@tizenshelf/core/dist/package-id";
import type { Roots } from "@tizenshelf/core/dist/roots";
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
import { testArtifactUrl } from "./test-config";
import { contains } from "./util";

export { entryVersion };

declare const TIZENSHELF_TEST_BUILD: boolean | undefined;

export const MIRRORS: [string, string] = [
  "https://tizenshelf.github.io/tizenshelf-catalog/",
  "https://cdn.jsdelivr.net/gh/tizenshelf/tizenshelf-catalog@gh-pages/"
];
// A download may go quiet this long; it may take as long in all as the slowest link we still
// serve needs for its size (32 KB/s, a poor rural line), plus a minute for the connection.
const FETCH_IDLE_MS = 20000;
const FETCH_BASE_MS = 60000;
const SLOWEST_BYTES_PER_S = 32 * 1024;
// A download that brings less than this in a minute is cut off: a mirror sending a byte now and
// then would otherwise hold the one-at-a-time install queue until the ceiling, for hours with a
// large app. A slow real link (1 Mbit/s is 128 KB/s) is far above it.
const LEAST_BYTES_PER_S = 8 * 1024;
const RATE_WINDOW_MS = 60000;
const REVOCATIONS_TARGET = "revocations.json";
const FRESH_MS = 24 * 60 * 60 * 1000;
// Installs and updates need a timestamp verified this recently, so a blocked network cannot
// keep a TV installing versions revoked since (a stale catalog is only for display).
const USABLE_MS = 2 * FRESH_MS;
const CORRECTION_MS = 60 * 60 * 1000;
// What OpenSSL says of a certificate outside its time: here the TV's clock is, not the certificate.
const CERTIFICATE_TIME = /certificate (has expired|is not yet valid)/;

export interface CatalogView {
  /** The entries this TV may be offered: rolled out to it and not revoked. */
  entries: CatalogEntry[];
  fetchedAt: string;
  /** The signed targets version the entries came from (missing in a copy kept before it was). */
  version?: number;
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
  /** An app the last good catalog names, reviewed or in the community rows, offered or not. */
  listed(id: string): CatalogEntry | null;
  /** Like `listed`, and an app on the TV that the catalog lists no more: for its name and picture only. */
  remembered: (id: string) => CatalogEntry | null;
  /** Whether an app that the catalog lists, or ever withdrew, has this package id. */
  names(packageId: string): boolean;
  /** Whether a version of an entry is revoked, by the entry or by the signed revocation list. */
  revoked(entry: CatalogEntry, version: string): boolean;
  /**
   * Why the catalog withdrew this version of an app (listed, in the community rows, or only named
   * by the signed revocation list), or null: the person is told when the version they run is.
   */
  withdrawn(entryId: string, version: string): string | null;
  /** The Tizen an entry needs when this TV's is older; null when it runs, or the TV does not say. */
  refuses: (entry: CatalogEntry) => { tizen: string } | null;
  /** The signed metadata has not run out and verified within two days: installs, updates and undo need this. */
  usable(): boolean;
  /** The last successful refresh is less than a day old: undo needs this (revocations must be recent). */
  fresh(): boolean;
  /**
   * The last refresh reached the catalog site and its signed metadata had run out: the TV is
   * online, the list is late, and the store tries again by itself.
   */
  late(): boolean;
  /**
   * The TV's clock is more than an hour away from the time that the catalog site last told. One that
   * is behind is right again as soon as it is set; one that is ahead, after the next refresh.
   */
  clockWrong: () => boolean;
  /**
   * The artifact's bytes, checked against the entry's size and sha256; `onBytes` hears each piece.
   * Once `cancel` resolves, the download stops and rejects with CANCELLED.
   */
  artifact(
    entry: CatalogEntry,
    onBytes?: (received: number) => void,
    cancel?: Promise<unknown>
  ): Promise<Buffer>;
}

export interface CatalogSyncDeps {
  /** The store's own version: entries saved by another version are read again, not kept. */
  version?: string;
  mirrors: [string, string];
  fetch: Fetch;
  /** `<private>/catalog`. */
  stateDir: string;
  /** The real clock: the signed metadata's expiry. */
  now(): Date;
  /**
   * The store's clock (see clock.ts), for rollouts and the age of the last refresh: a real clock set
   * back must not hide an app that was offered already, nor make an old copy, without the
   * revocations since, look recent. `now` when left out.
   */
  storeNow?: () => Date;
  /** Told the expiry of each timestamp that verified: a signed bound on the time (see clock.ts). */
  verified?(timestampExpires: number): void;
  earlyGroup(): boolean;
  /** Whether this app is on the TV. */
  onTv?: (id: string) => boolean;
  /** The TV's Tizen version; null when it does not say. */
  platformVersion?: () => string | null;
  /** Sigstore's trusted root (trusted_root.json); the bundled one when left out. */
  root?: object;
}

interface Saved {
  entries: CatalogEntry[];
  revocations: RevocationList;
  community?: CommunityRow[];
  /** Apps on the TV that the catalog lists no more, as it last listed them. */
  unlisted?: CatalogEntry[];
  fetchedAt: string;
  version?: number;
  expires: string;
  /** The signed SHA-256 of each entry target the kept entries came from. */
  hashes?: Record<string, string>;
  /** The trusted root this view was fetched under. */
  rootDigest?: string;
  /** The store version that read the entries: another may read fields this one does not. */
  by?: string;
}

function clockError(): Error {
  return codedError("CLOCK_WRONG", "The TV's clock is more than an hour off");
}

/** Why a job cannot use the catalog: the TV's clock, a late catalog site, or one not reached. */
export function outOfDate(catalog: CatalogSync, message: string): Error {
  if (catalog.clockWrong()) return clockError();
  return catalog.late()
    ? codedError("CATALOG_LATE", "The catalog site serves an out-of-date list")
    : codedError("CATALOG_EXPIRED", message);
}

/** Whether two version names are the same release: a tag's "v" and the widget's bare number are. */
export function sameVersion(a: string, b: string): boolean {
  return a.replace(/^v/, "") === b.replace(/^v/, "");
}

/** Whether Tizen `have` is older than `needs`. */
export function versionBelow(have: string, needs: string): boolean {
  const a = have.split(".").map(Number);
  const b = needs.split(".").map(Number);
  return a[0] !== b[0] ? a[0] < b[0] : (a[1] || 0) < (b[1] || 0);
}

function versionNumbers(text: string): number[] {
  return text
    .split(/\D+/)
    .filter(function (part) {
      return part !== "";
    })
    .map(Number);
}

/** Below zero when `a` comes first, above when `b` does; missing parts count as 0. */
function compareNumbers(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Whether version `a` is a later release than `b`, so worth offering over it: their numbers part by
 * part, a "v" ignored; a release is later than its own pre-release ("1.2.0" after "1.2.0-beta.2").
 * Names without numbers cannot be ordered: a different one counts as later.
 */
export function laterVersion(a: string, b: string): boolean {
  const split = function (version: string): { main: number[]; pre: string | null } {
    const dash = version.indexOf("-");
    const main = dash < 0 ? version : version.slice(0, dash);
    return { main: versionNumbers(main), pre: dash < 0 ? null : version.slice(dash + 1) };
  };
  const x = split(a);
  const y = split(b);
  if (x.main.length === 0 || y.main.length === 0) return !sameVersion(a, b);
  const order = compareNumbers(x.main, y.main);
  if (order !== 0) return order > 0;
  if (x.pre === null) return y.pre !== null;
  return y.pre !== null && compareNumbers(versionNumbers(x.pre), versionNumbers(y.pre)) > 0;
}

/**
 * The time limits of a download of at most `maxBytes`: an idle limit, a least speed over each
 * minute and a ceiling by size.
 */
export function fetchLimits(maxBytes: number): {
  idleMs: number;
  timeoutMs: number;
  minBytesPerSecond: number;
  rateWindowMs: number;
} {
  return {
    idleMs: FETCH_IDLE_MS,
    timeoutMs: FETCH_BASE_MS + Math.ceil(maxBytes / SLOWEST_BYTES_PER_S) * 1000,
    minBytesPerSecond: LEAST_BYTES_PER_S,
    rateWindowMs: RATE_WINDOW_MS
  };
}

/** The bounded fetch over https (see `fetchLimits`); `ca` adds trusted roots for old TVs. */
export function createFetch(roots?: Roots): Fetch {
  return function (url, maxBytes, onBytes, cancel, head) {
    return httpFetch(url, maxBytes, {
      ...fetchLimits(maxBytes),
      ...head,
      roots: roots,
      onBytes: onBytes,
      cancel: cancel,
      // a dropped download goes on from where it stopped; the hash check judges the result
      resume: true
    });
  };
}

function hashesOf(targets: Record<string, TargetInfo>, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  names.forEach(function (name) {
    out[name] = targets[name].hashes.sha256;
  });
  return out;
}

/** `fetch` with at most `most` requests open at once; the others wait their turn, untimed. */
export function limitFetch(fetch: Fetch, most: number): Fetch {
  let open = 0;
  const waiting: (() => void)[] = [];
  const start = function (url: string, maxBytes: number): Promise<Buffer | null> {
    open += 1;
    const done = function (): void {
      open -= 1;
      const next = waiting.shift();
      if (next) next();
    };
    const answer = fetch(url, maxBytes);
    answer.then(done, done);
    return answer;
  };
  return function (url, maxBytes) {
    if (open < most) return start(url, maxBytes);
    return new Promise(function (resolve) {
      waiting.push(function () {
        resolve(start(url, maxBytes));
      });
    });
  };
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
  let late = false;
  // The time of the site's last answer, and whether the TV's clock was ahead of it then (or too far
  // off for any certificate, so that no answer came).
  let siteTime = 0;
  let clockAhead = false;
  let running: Promise<CatalogView> | null = null;

  const revoked = function (entry: CatalogEntry, version: string): boolean {
    return isRevoked(entry, version, saved ? saved.revocations : undefined);
  };
  const storeNow =
    deps.storeNow ??
    function (): Date {
      return deps.now();
    };
  // An entry as this TV sees it: its staged version once that has reached the TV, else the top one.
  const resolved = function (entry: CatalogEntry): CatalogEntry {
    return currentVersion(entry, storeNow(), deps.earlyGroup(), revoked);
  };
  const known = function (id: string): CatalogEntry | null {
    const found = (saved ? saved.entries : []).filter(function (entry) {
      return entry.id === id;
    });
    return found.length ? resolved(found[0]) : null;
  };
  const offered = function (entry: CatalogEntry): boolean {
    return (
      isRolledOut(entry, storeNow(), deps.earlyGroup()) && !revoked(entry, entryVersion(entry))
    );
  };
  const listed = function (id: string): CatalogEntry | null {
    const row = (saved?.community ?? []).find(function (item) {
      return item.id === id;
    });
    return known(id) ?? row ?? null;
  };
  // What the saved copy says of the apps on the TV that are not in `now`, the ids of a new one.
  const leftOut = function (now: string[]): CatalogEntry[] {
    if (!saved) return [];
    return [...saved.entries, ...(saved.community ?? []), ...(saved.unlisted ?? [])].filter(
      function (entry) {
        return !contains(now, entry.id) && deps.onTv?.(entry.id) === true;
      }
    );
  };
  const clockWrong = function (): boolean {
    return clockAhead || deps.now().getTime() < siteTime - CORRECTION_MS;
  };
  // Refreshed less than `limitMs` ago by the store's time; a copy stamped later than that time
  // (by more than the hour it may be corrected back) cannot be judged and is not recent.
  const recent = function (copy: Saved, limitMs: number): boolean {
    const age = storeNow().getTime() - Date.parse(copy.fetchedAt);
    return age > -CORRECTION_MS && age < limitMs;
  };
  const viewOf = function (copy: Saved): CatalogView {
    return {
      entries: copy.entries.map(resolved).filter(offered),
      fetchedAt: copy.fetchedAt,
      version: copy.version,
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
    clockAhead = false;
    // The site's time is for the words only: expiry is judged by the TV's clock and the signatures.
    const told = function (headers: IncomingHttpHeaders): void {
      const sent = Date.parse(String(headers.date));
      if (isNaN(sent)) return;
      siteTime = sent;
      // (a copy kept on the way tells its age)
      const age = (Number(headers.age) || 0) * 1000;
      clockAhead = deps.now().getTime() > sent + age + CORRECTION_MS;
    };
    return refreshCatalog({
      mirrors: deps.mirrors,
      fetch: function (url, maxBytes) {
        return deps.fetch(url, maxBytes, undefined, undefined, { told: told });
      },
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
      deps.verified?.(Date.parse(catalog.timestampExpires));
      const names = Object.keys(catalog.targets);
      // A target the signed list names by the same hash as the saved copy, read by this same store
      // version, is that copy: not fetched again. The rest come at most three at a time: an old TV's handshakes are slow.
      const same = function (name: string): boolean {
        return (
          saved !== null &&
          saved.by === deps.version &&
          saved.hashes?.[name] === catalog.targets[name].hashes.sha256
        );
      };
      const fetch = limitFetch(deps.fetch, 3);
      const target = function (name: string): Promise<Buffer> {
        return fetchTarget({ mirrors: deps.mirrors, fetch: fetch, catalog: catalog, path: name });
      };
      const reads = names
        .filter(function (name) {
          return name.endsWith(".json") && name !== REVOCATIONS_TARGET && name !== COMMUNITY_TARGET;
        })
        .map(function (name) {
          const id = name.replace(/\.json$/, "");
          // The saved entry as signed, not as this TV resolves it: its staged version stays.
          const kept = same(name)
            ? (saved?.entries ?? []).filter(function (entry) {
                return entry.id === id;
              })
            : [];
          if (kept.length) return Promise.resolve<CatalogEntry | null>(kept[0]);
          return target(name).then(
            function (data) {
              try {
                let artifactUrl: RegExp | undefined;
                // Only a test build ships this statement: build-widget.mjs drops the label in any other.
                TEST_BUILD_ONLY: if (
                  typeof TIZENSHELF_TEST_BUILD !== "undefined" &&
                  TIZENSHELF_TEST_BUILD
                ) {
                  artifactUrl = testArtifactUrl();
                }
                const entry = validateEntry(JSON.parse(data.toString("utf8")), artifactUrl);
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
              // A changed target neither mirror has (or that lags) is left out until they have it:
              // never an old entry under a new signature.
              // A download that failed (a slow or broken link) says nothing about the entry: the
              // refresh fails and the last good view stays, rather than one without the app.
              if (code !== "NOT_FOUND") throw error;
              return null;
            }
          );
        });
      const revocations: Promise<RevocationList> = !contains(names, REVOCATIONS_TARGET)
        ? Promise.resolve({ revoked: [] })
        : same(REVOCATIONS_TARGET) && saved?.revocations
          ? Promise.resolve(saved.revocations)
          : target(REVOCATIONS_TARGET).then(readRevocations);
      // A damaged or missing list is an empty one: it must never stop the catalog from refreshing.
      // (So an empty saved list may be one that failed: it is fetched again.)
      const community: Promise<CommunityRow[]> = !contains(names, COMMUNITY_TARGET)
        ? Promise.resolve([])
        : same(COMMUNITY_TARGET) && saved?.community?.length
          ? Promise.resolve(saved.community)
          : target(COMMUNITY_TARGET).then(readCommunity, function () {
              return [];
            });
      return Promise.all([Promise.all(reads), revocations, community]).then(function (results) {
        const entries = results[0].filter(function (entry): entry is CatalogEntry {
          return entry !== null;
        });
        const fresh: Saved = {
          entries: entries,
          revocations: results[1],
          community: results[2],
          unlisted: leftOut(
            [...entries, ...results[2]].map(function (entry) {
              return entry.id;
            })
          ),
          fetchedAt: storeNow().toISOString(),
          version: catalog.state.targetsVersion,
          expires: catalog.expires,
          hashes: hashesOf(catalog.targets, names),
          rootDigest: rootDigest,
          by: deps.version
        };
        writeJsonAtomic(trustFile, { ...catalog.state, rootDigest: rootDigest });
        writeJsonAtomic(viewFile, fresh);
        saved = fresh;
        failed = false;
        late = false;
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
          const { code, message } = error as { code?: string; message?: string };
          late = code === "EXPIRED";
          if (CERTIFICATE_TIME.test(String(message))) clockAhead = true;
          const view = current();
          if (view) return view;
          throw clockWrong() ? clockError() : error;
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
      return (
        saved !== null &&
        Date.parse(saved.expires) > deps.now().getTime() &&
        recent(saved, USABLE_MS)
      );
    },
    fresh: function () {
      return saved !== null && !failed && recent(saved, FRESH_MS);
    },
    late: function () {
      return late;
    },
    clockWrong: clockWrong,
    knownEntry: known,
    listed: listed,
    remembered: function (id) {
      const left = (saved?.unlisted ?? []).find(function (entry) {
        return entry.id === id;
      });
      return listed(id) ?? left ?? null;
    },
    names: function (packageId) {
      if (!saved) return false;
      const ids: { id: string }[] = [
        ...saved.entries,
        ...(saved.community ?? []),
        ...saved.revocations.revoked
      ];
      return ids.some(function (item) {
        return packageIdFor(item.id) === packageId;
      });
    },
    revoked: revoked,
    withdrawn: function (entryId, version) {
      if (!saved) return null;
      // An app the catalog no longer lists is still named by the signed revocation list.
      return revocationReason(listed(entryId) ?? { id: entryId }, version, saved.revocations);
    },
    refuses: function (entry) {
      const have = deps.platformVersion ? deps.platformVersion() : null;
      return have !== null && versionBelow(have, entry.minTizen) ? { tizen: entry.minTizen } : null;
    },
    artifact: function (entry, onBytes, cancel) {
      const url = entry.artifact.url;
      return deps.fetch(url, entry.artifact.size + 1, onBytes, cancel).then(function (data) {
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
