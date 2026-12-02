// Quiet-hours updates: every five minutes, update the apps set to "auto" if the TV is in its quiet hours
// and nothing that must not be interrupted is running.
// Written for TizenShelf (GPL-3.0).

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { AppRecord, AppsStore } from "./apps";
import { entryVersion, sameVersion, type CatalogSync } from "./catalog-sync";
import type { Job, JobResult } from "./installer";
import type { NoticeApp } from "./notice-file";
import type { Settings } from "./settings";

export interface SchedulerDeps {
  apps: AppsStore;
  catalog: CatalogSync;
  settings(): Settings;
  /** The ids of the apps that are running now (`tizen.application.getAppsContext`). */
  runningApps(): Promise<string[]>;
  enqueue(job: Job): Promise<JobResult>;
  /** The TV's own local time (`tizen.time`); the service's clock when left out. */
  localNow?: () => Date;
  writeNotice(apps: NoticeApp[]): void;
  /** 0 for none (tests call `tick` themselves); otherwise the first tick runs at once. */
  intervalMs: number;
}

export interface Scheduler {
  tick(now: Date): Promise<void>;
  stop(): void;
}

export const TICK_MS = 5 * 60 * 1000;
// A clock before this is not set yet (the TV before its first time sync): no updates then.
const EARLIEST_PLAUSIBLE = Date.UTC(2026, 10, 1);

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

/** The entry's newer version, when the app is installed and the catalog offers a different one to this TV. */
export function offeredUpdate(record: AppRecord, catalog: CatalogSync): CatalogEntry | null {
  if (record.status !== "installed") return null;
  const entry = catalog.entry(record.entryId);
  if (!entry || sameVersion(entryVersion(entry), record.version)) return null;
  return record.skip !== undefined && sameVersion(entryVersion(entry), record.skip) ? null : entry;
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  let ticking = false;
  let lastNotice = "";
  const tick = function (now: Date): Promise<void> {
    if (ticking) return Promise.resolve();
    ticking = true;
    const settings = deps.settings();
    const waiting: { record: AppRecord; entry: CatalogEntry }[] = [];
    deps.apps.list().forEach(function (record) {
      const entry = offeredUpdate(record, deps.catalog);
      if (entry) waiting.push({ record: record, entry: entry });
    });
    // "ask" apps are told about the update and nothing else happens to them.
    const notice = waiting
      .filter(function (item) {
        return item.record.policy === "ask";
      })
      .map(function (item) {
        return { packageId: item.record.packageId, version: entryVersion(item.entry) };
      });
    const written = JSON.stringify(notice);
    if (written !== lastNotice) {
      deps.writeNotice(notice);
      lastNotice = written;
    }
    const due = waiting
      .filter(function (item) {
        return item.record.policy === "auto";
      })
      .map(function (item) {
        return item.record;
      });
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
        const own = deps.apps.list().map(function (record) {
          return record.packageId + ".App";
        });
        // A busy app blocks every update: a store app (they are all packed) or a listed video app.
        return !running.some(function (appId) {
          return (
            own.some(function (id) {
              return id === appId;
            }) ||
            rules.busyPrefixes.some(function (prefix) {
              return appId.startsWith(prefix);
            })
          );
        });
      });
    };
    return due
      .reduce(function (chain: Promise<boolean>, record) {
        return chain.then(function (go) {
          if (!go) return false;
          return mayRun().then(function (allowed) {
            if (!allowed) return false;
            return deps
              .enqueue({ kind: "update", entryId: record.entryId, reason: "quiet-hours" })
              .then(function () {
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
    void tick(local());
  }
  return {
    tick: tick,
    stop: function () {
      if (timer) clearInterval(timer);
      timer = null;
    }
  };
}
