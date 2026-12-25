// SPDX-License-Identifier: GPL-3.0-only
// Quiet-hours updates: every five minutes, update the apps set to "auto" if the TV is in its quiet hours
// and nothing that must not be interrupted is running.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { appIdOf, type AppRecord, type AppsStore } from "./apps";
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
  enqueue(job: Job): Promise<JobResult>;
  /** The code with which the TV refuses every install now: the updates wait, and none counts as failed. */
  refusal?: () => Promise<string | null>;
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
  notice(): void;
  stop(): void;
}

export const TICK_MS = 5 * 60 * 1000;
// An update that failed is not tried again for this long (the next night), unless another comes.
const RETRY_AFTER_MS = 12 * 60 * 60 * 1000;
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

/**
 * The entry's newer version, when the app is installed and the catalog offers this TV a later one.
 * Never a lower one: going back is the person's own undo.
 */
export function offeredUpdate(record: AppRecord, catalog: CatalogSync): CatalogEntry | null {
  if (record.status !== "installed") return null;
  const entry = catalog.entry(record.entryId);
  if (!entry || !laterVersion(entryVersion(entry), record.version)) return null;
  return record.skip !== undefined && sameVersion(entryVersion(entry), record.skip) ? null : entry;
}

/**
 * The installed version's entry, when the app was packed with another runtime than the store's
 * (runtimeHash). Packing it again is the store's own upkeep: never shown, for every policy, never
 * a development app or the store, and never once the catalog offers another version.
 */
export function repackDue(
  record: AppRecord,
  catalog: CatalogSync,
  runtime: string
): CatalogEntry | null {
  if (record.status !== "installed" || record.dev === true || record.entryId === STORE_ENTRY_ID) {
    return null;
  }
  const entry = catalog.entry(record.entryId);
  if (!entry || record.runtime === runtime) return null;
  return sameVersion(entryVersion(entry), record.version) ? entry : null;
}

/** A job of the quiet hours. */
interface Due {
  entry: CatalogEntry;
  kind: Job["kind"];
  reason: Job["reason"];
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  let ticking = false;
  let lastNotice = "";
  // The version of each app whose update failed in the quiet hours, and when: a failure that lasts
  // (no certificate, a package the TV refuses) must not download it again every tick.
  const failed: Record<string, { version: string; at: number } | undefined> = {};
  const waitingNow = function (): { record: AppRecord; entry: CatalogEntry }[] {
    const waiting: { record: AppRecord; entry: CatalogEntry }[] = [];
    deps.apps.list().forEach(function (record) {
      const entry = offeredUpdate(record, deps.catalog);
      if (entry) waiting.push({ record: record, entry: entry });
    });
    return waiting;
  };
  // An app is told of its update when it opens, unless the person updates it by hand.
  const notice = function (): void {
    const list = waitingNow()
      .filter(function (item) {
        return item.record.policy !== "manual";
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
      !last || !sameVersion(last.version, version) || now.getTime() - last.at >= RETRY_AFTER_MS
    );
  };
  const repacksDue = function (now: Date) {
    const runtime = deps.runtime;
    if (runtime === undefined) return [];
    const due: Due[] = [];
    deps.apps.list().forEach(function (record) {
      const entry = repackDue(record, deps.catalog, runtime);
      if (entry && retryDue(record.entryId, record.version, now)) {
        due.push({ entry: entry, kind: "update", reason: "repack" });
      }
    });
    return due;
  };
  // An app that a cut repack took: nobody asked for that repack, so the store brings the app back.
  const lostToRepack = function (now: Date): Due[] {
    const due: Due[] = [];
    deps.apps.list().forEach(function (record) {
      const entry = record.cut === "repack" ? deps.catalog.entry(record.entryId) : null;
      if (entry && retryDue(record.entryId, entryVersion(entry), now)) {
        due.push({ entry: entry, kind: "install", reason: "quiet-hours" });
      }
    });
    return due;
  };
  const tick = function (now: Date): Promise<void> {
    if (ticking) return Promise.resolve();
    ticking = true;
    const settings = deps.settings();
    notice();
    const waiting = waitingNow();
    const updates = waiting
      .filter(function (item) {
        const retry = retryDue(item.record.entryId, entryVersion(item.entry), now);
        // An app found on the TV (no known version) waits for the person's first update, and one
        // signed with another key for a person's yes: its update removes its data.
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
        return { entry: item.entry, kind: "update", reason: "quiet-hours" };
      });
    const due = lostToRepack(now).concat(updates, repacksDue(now));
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
    return due
      .reduce(function (chain: Promise<boolean>, item) {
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
              if (!allowed) return false;
              const entryId = item.entry.id;
              return deps
                .enqueue({ kind: item.kind, entryId: entryId, reason: item.reason })
                .then(function (result) {
                  // Another job for the app was queued: that is no failure of this update.
                  if (result.ok || result.code === "JOB_RUNNING") failed[entryId] = undefined;
                  else failed[entryId] = { version: entryVersion(item.entry), at: now.getTime() };
                  return true;
                });
            });
        });
      }, Promise.resolve(true))
      .then(
        function () {
          finish();
        },
        function () {
          // The running apps could not be listed: do nothing more this time, try at the next tick.
          finish();
        }
      );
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
