// SPDX-License-Identifier: GPL-3.0-only
// Quiet-hours updates: every five minutes, update the apps set to "auto" if the TV is in its quiet hours
// and nothing that must not be interrupted is running.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { appIdOf, type AppRecord, type AppsStore, type Upkeep } from "./apps";
import { entryVersion, laterVersion, sameVersion, type CatalogSync } from "./catalog-sync";
import type { Job, JobResult } from "./installer";
import type { NoticeApp } from "./notice-file";
import { STORE_ENTRY_ID } from "./self-update";
import type { Settings } from "./settings";

export interface SchedulerDeps {
  apps: AppsStore;
  catalog: CatalogSync;
  settings(): Settings;
  /** The ids of the apps that are running now (`tizen.application.getAppsContext`). */
  runningApps(): Promise<string[]>;
  /** Whether the store's own page is on the screen: its update opens over everything. */
  storeInFront: () => boolean;
  enqueue(job: Job): Promise<JobResult>;
  /** The code with which the TV refuses every install now: the updates wait, and none counts as failed. */
  refusal?: () => Promise<string | null>;
  /** Downloads the catalog again; a download that fails changes nothing. */
  refreshCatalog?: () => Promise<void>;
  /** The TV's own local time (`tizen.time`); the service's clock when left out. */
  localNow?: () => Date;
  /** Whether the person was asked about this version, here or in the app (see asks.ts). */
  wasAsked(record: AppRecord, version: string): boolean;
  writeNotice(apps: NoticeApp[]): void;
  /** Anything else the notice says: it is written again when this changes. */
  noticeStamp?: () => string;
  /** The store's runtime (runtimeHash): an app packed with another is packed again. */
  runtime?: string;
  /** 0 for none (tests call `tick` themselves). */
  intervalMs: number;
}

export interface Scheduler {
  tick(now: Date): Promise<void>;
  /** Tells the apps what is waiting for them now, if that changed. */
  notice: () => void;
  stop(): void;
}

export const TICK_MS = 5 * 60 * 1000;
// An update that failed is not tried again for this long (the next night), unless another comes.
const RETRY_AFTER_MS = 12 * 60 * 60 * 1000;
// But a fault that passes by itself (the network is not back yet, the catalog is old, the app is
// open) is tried again after these waits, the last one again and again.
const SHORT_FAULTS = [
  "FETCH_FAILED",
  "FETCH_TIMEOUT",
  "SERVER_ERROR",
  "SDB_TIMEOUT",
  "CATALOG_EXPIRED",
  "CATALOG_LATE",
  "CLOCK_WRONG",
  "BUSY_APP_RUNNING"
];
const SHORT_WAITS_MS = [TICK_MS, 2 * TICK_MS, 4 * TICK_MS, 8 * TICK_MS];
// An app packed again and not opened since holds back the next one for three nights at most.
const UNOPENED_MS = 3 * 24 * 60 * 60 * 1000;
// A clock before this is not set yet (the TV before its first time sync): no updates then.
const EARLIEST_PLAUSIBLE = Date.UTC(2026, 10, 1);
// App id prefixes of the video apps whose ids are known (YouTube, Netflix, Prime Video, Disney+):
// nothing is updated while they run, nor while an app the store packed runs. The TV's own viewer
// (org.tizen.tv-viewer) is not on the list: it runs all the time, watched or not.
const BUSY_PREFIXES = ["111299001912", "3201907018807", "3201512006785", "MCmYXNxgcu"];

function minutes(time: string): number {
  const parts = time.split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}

/** Whether `now` (local time) is inside the quiet hours, which may run across midnight. */
export function inQuietHours(now: Date, start: string, end: string): boolean {
  const at = now.getHours() * 60 + now.getMinutes();
  const from = minutes(start);
  const to = minutes(end);
  if (from === to) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/** The entry, when the app is installed and the catalog has a later version of it. */
function laterEntry(record: AppRecord, catalog: CatalogSync): CatalogEntry | null {
  if (record.status !== "installed" || (record.version === "" && !record.low)) return null;
  const entry = catalog.entry(record.entryId);
  return entry && laterVersion(entryVersion(entry), record.version) ? entry : null;
}

/**
 * The entry's newer version, when the app is installed and the catalog offers this TV a later one
 * that it can run.
 * Never a lower one: going back is the person's own undo. Nor any for an app of which nobody knows
 * the version, unless it was only tried: the approved version is always newer than that.
 */
export function offeredUpdate(record: AppRecord, catalog: CatalogSync): CatalogEntry | null {
  const entry = laterEntry(record, catalog);
  if (!entry || catalog.refuses(entry)) return null;
  return record.skip !== undefined && sameVersion(entryVersion(entry), record.skip) ? null : entry;
}

/** The version that the person undid, while it is still the catalog's: offered no more, but theirs to take. */
export function undoneUpdate(record: AppRecord, catalog: CatalogSync): string | undefined {
  const entry = laterEntry(record, catalog);
  if (!entry || catalog.refuses(entry) || offeredUpdate(record, catalog)) return undefined;
  return record.skip;
}

/** Whether the catalog has a later version of the app that needs a newer TV than this one. */
export function needsNewerTv(record: AppRecord, catalog: CatalogSync): boolean {
  const entry = laterEntry(record, catalog);
  return entry !== null && !!catalog.refuses(entry)?.tizen;
}

/**
 * The installed version's entry, when the app was packed with another runtime than the store's
 * (runtimeHash). Packing it again is the store's own upkeep: never shown, for every policy, never
 * a development app or the store, never one signed with another key (the TV refuses it, or the app's
 * data would go), and never once the catalog offers another version. An app found on the TV, of
 * which nobody knows the version, gets the catalog's this way: only when its updates are automatic.
 */
export function repackDue(
  record: AppRecord,
  catalog: CatalogSync,
  runtime: string
): CatalogEntry | null {
  if (record.status !== "installed" || record.dev === true || record.entryId === STORE_ENTRY_ID) {
    return null;
  }
  if (record.otherKey) return null;
  // Nothing of the store's is packed into a native app: the same version again is no news.
  if (record.tpk !== undefined && record.version !== "") return null;
  const entry = catalog.entry(record.entryId);
  if (!entry || record.runtime === runtime) return null;
  if (record.version === "") {
    const wanted = record.policy === "auto" && !record.low && !catalog.refuses(entry);
    return wanted ? entry : null;
  }
  return sameVersion(entryVersion(entry), record.version) ? entry : null;
}

/** Whether `at` is less than `ms` ago; not when the clock has gone back behind it. */
function within(at: number | undefined, now: Date, ms: number): boolean {
  const age = now.getTime() - (at ?? NaN);
  return age >= 0 && age < ms;
}

/** Whether the app was packed again with `runtime`, and nobody knows yet that it starts. */
function unproven(record: AppRecord, runtime: string, now: Date): boolean {
  const { packedAt = 0, openedAt = 0 } = record.upkeep ?? {};
  return record.runtime === runtime && openedAt < packedAt && within(packedAt, now, UNOPENED_MS);
}

/** The app to pack again before the others: not one that failed, then the one opened last. */
function before(a: AppRecord, b: AppRecord): boolean {
  const failed = function (record: AppRecord): boolean {
    return record.upkeep?.failedAt !== undefined;
  };
  const used = function (record: AppRecord): number {
    return record.upkeep?.openedAt ?? (Date.parse(record.installedAt) || 0);
  };
  return failed(a) === failed(b) ? used(a) > used(b) : failed(b);
}

interface Failed {
  version: string;
  at: number;
  /** Tries in a row that met a short fault; 0 for another failure. */
  short: number;
}

/** How long after `last` the update is tried again. The timer may be a little early. */
function waitAfter(last: Failed): number {
  if (last.short === 0) return RETRY_AFTER_MS;
  return SHORT_WAITS_MS[Math.min(last.short, SHORT_WAITS_MS.length) - 1] - TICK_MS / 2;
}

/** A job of the quiet hours. */
interface Due {
  entry: CatalogEntry;
  kind: Job["kind"];
  reason: Job["reason"];
  /** The store's own upkeep: a repack, or the return of an app that one took. */
  upkeep: boolean;
}

function isStore(item: Due): boolean {
  return item.entry.id === STORE_ENTRY_ID;
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  let ticking = false;
  let lastNotice = "";
  // The version of each app whose update failed in the quiet hours, and when: a failure that lasts
  // (no certificate, a package the TV refuses) must not download it again every tick.
  const failed: Record<string, Failed | undefined> = {};
  const waitingNow = function (): { record: AppRecord; entry: CatalogEntry }[] {
    const waiting: { record: AppRecord; entry: CatalogEntry }[] = [];
    deps.apps.list().forEach(function (record) {
      const entry = offeredUpdate(record, deps.catalog);
      if (entry) waiting.push({ record: record, entry: entry });
    });
    return waiting;
  };
  // An app is told of its update when it opens, unless the person updates it by hand. One signed with
  // another key is not: its card says "closes, updates and opens again", and the update removes its
  // data. The store asks for that itself.
  const notice = function (): void {
    const list = waitingNow()
      .filter(function (item) {
        return item.record.policy !== "manual" && !item.record.otherKey;
      })
      .map(function (item) {
        const version = entryVersion(item.entry);
        return {
          packageId: item.record.packageId,
          version: version,
          notified: deps.wasAsked(item.record, version)
        };
      });
    const written = JSON.stringify(list) + (deps.noticeStamp ? deps.noticeStamp() : "");
    if (written === lastNotice) return;
    deps.writeNotice(list);
    lastNotice = written;
  };
  const retryDue = function (entryId: string, version: string, now: Date): boolean {
    const last = failed[entryId];
    return (
      !last || !sameVersion(last.version, version) || now.getTime() - last.at >= waitAfter(last)
    );
  };
  const noteFailed = function (entry: CatalogEntry, code: string | undefined, now: Date): void {
    const version = entryVersion(entry);
    const last = failed[entry.id];
    const again =
      last && sameVersion(last.version, version) && now.getTime() - last.at < RETRY_AFTER_MS;
    const short = SHORT_FAULTS.some(function (fault) {
      return fault === code;
    });
    failed[entry.id] = {
      version: version,
      at: now.getTime(),
      short: short ? (again ? last.short : 0) + 1 : 0
    };
  };
  // One app at a time: a runtime that does not work must not reach every app in one night. After a
  // repack the others wait until that app was opened; after one that failed, until the next night.
  const nextRepack = function (now: Date): Due[] {
    const runtime = deps.runtime;
    if (runtime === undefined) return [];
    const records = deps.apps.list();
    const waits = records.some(function (record) {
      const lost = record.cut === "repack" && deps.catalog.entry(record.entryId) !== null;
      return lost || unproven(record, runtime, now);
    });
    if (waits) return [];
    const old = records.filter(function (record) {
      return repackDue(record, deps.catalog, runtime) !== null;
    });
    if (!old.length) return [];
    const failedNow = old.find(function (record) {
      return within(record.upkeep?.failedAt, now, RETRY_AFTER_MS);
    });
    const next =
      failedNow ??
      old.reduce(function (first, record) {
        return before(record, first) ? record : first;
      });
    const entry = deps.catalog.entry(next.entryId);
    if (!entry || !retryDue(next.entryId, entryVersion(entry), now)) return [];
    return [{ entry: entry, kind: "update", reason: "repack", upkeep: true }];
  };
  const noteRepack = function (entryId: string, ok: boolean, now: Date): void {
    const record = deps.apps.get(entryId);
    if (!record) return;
    const upkeep: Upkeep = { ...record.upkeep };
    if (ok) {
      upkeep.packedAt = now.getTime();
      delete upkeep.failedAt;
    } else upkeep.failedAt = now.getTime();
    deps.apps.put({ ...record, upkeep: upkeep });
  };
  // An app that a cut repack took: nobody asked for that repack, so the store brings the app back.
  const lostToRepack = function (now: Date): Due[] {
    const due: Due[] = [];
    deps.apps.list().forEach(function (record) {
      const entry = record.cut === "repack" ? deps.catalog.entry(record.entryId) : null;
      if (entry && retryDue(record.entryId, entryVersion(entry), now)) {
        due.push({ entry: entry, kind: "install", reason: "quiet-hours", upkeep: true });
      }
    });
    return due;
  };
  const dueNow = function (now: Date): Due[] {
    const updates = waitingNow()
      .filter(function (item) {
        const retry = retryDue(item.record.entryId, entryVersion(item.entry), now);
        // A tried app (no known version) waits for the person's first update, and one signed with
        // another key for a person's yes: its update removes its data.
        const rolledBack = item.record.rolledBack;
        const failedToStart =
          rolledBack !== undefined && sameVersion(rolledBack, entryVersion(item.entry));
        return (
          item.record.policy === "auto" &&
          item.record.version !== "" &&
          !item.record.otherKey &&
          retry &&
          !failedToStart
        );
      })
      .map(function (item): Due {
        return { entry: item.entry, kind: "update", reason: "quiet-hours", upkeep: false };
      });
    // The store last: its update ends this service.
    const own = updates.filter(isStore);
    const apps = updates.filter(function (item) {
      return !isStore(item);
    });
    return lostToRepack(now).concat(apps, nextRepack(now), own);
  };
  const tick = function (now: Date): Promise<void> {
    if (ticking) return Promise.resolve();
    ticking = true;
    const settings = deps.settings();
    notice();
    const due = dueNow(now);
    const finish = function (): void {
      ticking = false;
    };
    if (
      !due.length ||
      now.getTime() < EARLIEST_PLAUSIBLE ||
      !inQuietHours(now, settings.quietStart, settings.quietEnd)
    ) {
      finish();
      return Promise.resolve();
    }
    // Quiet hours and the running apps are asked again before each update: one update can take
    // minutes, and the TV may have been turned on, or the night may have ended, meanwhile.
    const mayRun = function (): Promise<boolean> {
      const current = deps.localNow ? deps.localNow() : now;
      const rules = deps.settings();
      if (!inQuietHours(current, rules.quietStart, rules.quietEnd)) return Promise.resolve(false);
      return deps.runningApps().then(function (running) {
        // The store's own page is no film: left open in the background, it would hold every update.
        const own = deps.apps
          .list()
          .filter(function (record) {
            return record.entryId !== STORE_ENTRY_ID;
          })
          .map(function (record) {
            return appIdOf(record);
          });
        // A busy app blocks every update: a store app (they are all packed) or a listed video app.
        return !running.some(function (appId) {
          return (
            own.some(function (id) {
              return id === appId;
            }) ||
            BUSY_PREFIXES.some(function (prefix) {
              return appId.startsWith(prefix);
            })
          );
        });
      });
    };
    // An old catalog would refuse each of them: it is downloaded first, and may offer others.
    const upToDate = function (): Promise<Due[]> {
      const refresh = deps.refreshCatalog;
      if (!refresh || deps.catalog.usable()) return Promise.resolve(due);
      return mayRun().then(function (allowed) {
        if (!allowed) return [];
        return refresh().then(function () {
          return dueNow(now);
        });
      });
    };
    const run = function (jobs: Due[]): Promise<boolean> {
      return jobs.reduce(function (chain: Promise<boolean>, item) {
        return chain.then(function (go) {
          if (!go) return false;
          return mayRun()
            .then(function (allowed) {
              if (!allowed || !deps.refusal) return allowed;
              return deps.refusal().then(function (code) {
                return code === null;
              });
            })
            .then(function (allowed) {
              // The TV does not say what is watched (its viewer always runs). Until the store is
              // open the person has the offer instead; the store is the last of the updates.
              if (!allowed || (isStore(item) && !deps.storeInFront())) return false;
              const entryId = item.entry.id;
              return deps
                .enqueue({ kind: item.kind, entryId: entryId, reason: item.reason })
                .then(function (result) {
                  // A person's own job for the app came first: that is no failure of this update.
                  const missed = result.code === "JOB_RUNNING" || result.code === "CANCELLED";
                  const opened = result.code === "BUSY_APP_RUNNING";
                  if (item.upkeep && !missed && !opened) noteRepack(entryId, result.ok, now);
                  if (result.ok || missed) failed[entryId] = undefined;
                  else noteFailed(item.entry, result.code, now);
                  return true;
                });
            });
        });
      }, Promise.resolve(true));
    };
    // The running apps could not be listed: do nothing more this time, try at the next tick.
    return upToDate().then(run).then(finish, finish);
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  if (deps.intervalMs > 0) {
    const local = function (): Date {
      return deps.localNow ? deps.localNow() : new Date();
    };
    timer = setInterval(function () {
      void tick(local());
    }, deps.intervalMs);
    // No tick yet: the service starts when a person turns the TV on or has just updated the store,
    // and the TV closes an app while it installs over it.
    notice();
  }
  return {
    tick: tick,
    notice: notice,
    stop: function () {
      if (timer) clearInterval(timer);
      timer = null;
    }
  };
}
