// SPDX-License-Identifier: GPL-3.0-only
// Apps the store installed before it was removed and installed again: on the TV under the store's
// package id, without a record. Which version they are nobody knows, so the record claims none.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { counterOf, packageIdFor } from "@tizenshelf/core/dist/package-id";
import type { StoreEvent } from "./api";
import type { AppRecord, AppsStore } from "./apps";
import type { Sdb } from "./jobs";
import type { TizenFacade } from "./tizen-facade";
import type { Queue } from "./queue";
import { STORE_ENTRY_ID } from "./self-update";
import type { SettingsStore } from "./settings";

export interface FoundAppsDeps {
  /** Every app the store can show. */
  shown: () => CatalogEntry[];
  apps: AppsStore;
  queue: Pick<Queue, "active">;
  settings: SettingsStore;
  tizen: Pick<TizenFacade, "appInfo">;
  /** Whether the TV's copy of an app is signed with another key than the store's own. */
  otherKey: (appId: string) => boolean;
  sdb: Pick<Sdb, "sdbShell">;
  now: () => Date;
  log: (event: string, detail?: unknown) => void;
  emit: (event: StoreEvent) => void;
}

const LIST_TIMEOUT_MS = 5000;

/**
 * The ids of the apps on the TV that have a tile. Asked of sdbd and not of the Tizen API: its
 * `getAppsInfo` can end a service on Tizen 3.0 to 5.5 (Node.js 4 crashes after the answer).
 */
function appIds(d: FoundAppsDeps): Promise<string[]> {
  return d.sdb.sdbShell("0 vd_applist", { timeoutMs: LIST_TIMEOUT_MS }).then(function (output) {
    return (output.match(/app_tizen_id\s*=\s*[\w.]+/g) ?? []).map(function (line) {
      return line.replace(/^.*=\s*/, "");
    });
  });
}

function recordIfFound(
  d: FoundAppsDeps,
  entry: CatalogEntry,
  ids: string[],
  busy: (entryId: string) => unknown
): Promise<void> {
  const packageId = packageIdFor(entry.id);
  // (a tried app can have the name until the catalog lists it: trials.ts)
  const held = d.apps.list().some(function (record) {
    return record.packageId === packageId;
  });
  if (held) return Promise.resolve();
  const own = ids.find(function (id) {
    // the store's own services beside the app, should the TV list them with a tile
    return id.startsWith(packageId + ".") && !/\.(Svc|TsNotice)2?$/.test(id);
  });
  if (!own) return Promise.resolve();
  // Asked again, for this app alone: the list may be older than a removal that just finished.
  return d.tizen.appInfo(own).then(function (info) {
    const counter = counterOf(info?.version ?? "");
    if (counter === null || d.apps.get(entry.id) || busy(entry.id)) return;
    const record: AppRecord = {
      entryId: entry.id,
      packageId: packageId,
      appId: own,
      version: "",
      counter: counter,
      status: "installed",
      policy: entry.badge === "community" ? "ask" : d.settings.get().defaultPolicy,
      installedAt: d.now().toISOString()
    };
    if (d.otherKey(own)) record.otherKey = true;
    d.apps.put(record);
    d.log("app-found", entry.id);
    d.emit({ type: "catalog", data: { found: true } });
  });
}

/** Resolves with whether the TV could be asked. */
function findApps(d: FoundAppsDeps): Promise<boolean> {
  const wanted = d.shown().filter(function (entry) {
    return entry.id !== STORE_ENTRY_ID && !d.apps.get(entry.id);
  });
  if (!wanted.length) return Promise.resolve(true);
  return appIds(d)
    .then(function (ids) {
      return Promise.all(
        wanted.map(function (entry) {
          return recordIfFound(d, entry, ids, d.queue.active);
        })
      );
    })
    .then(
      function () {
        return true;
      },
      function (error: unknown) {
        d.log("find-apps-failed", String(error));
        return false;
      }
    );
}

export interface AppFinder {
  /** Looks for the first time. Until then look() does nothing: sdbd is not for use yet. */
  start: () => void;
  look: () => void;
  /** Looks once more if the TV could not be asked the last time. */
  lookAgain: () => void;
  /** Looks for one app, as its install begins. */
  find: (entry: CatalogEntry) => Promise<void>;
}

export function createAppFinder(d: FoundAppsDeps): AppFinder {
  let started = false;
  let missed = false;
  const look = function (): void {
    if (!started) return;
    void findApps(d).then(function (asked) {
      missed = !asked;
    });
  };
  return {
    start: function () {
      started = true;
      look();
    },
    look: look,
    lookAgain: function () {
      if (missed) look();
    },
    find: function (entry) {
      return appIds(d)
        .then(function (ids) {
          return recordIfFound(d, entry, ids, function () {
            return false;
          });
        })
        .then(undefined, function (error: unknown) {
          d.log("find-apps-failed", String(error));
        });
    }
  };
}
