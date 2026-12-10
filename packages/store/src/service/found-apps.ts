// SPDX-License-Identifier: GPL-3.0-only
// Apps the store installed before it was removed and installed again: on the TV under the store's
// package id, without a record. Which version they are nobody knows, so the record claims none.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { counterOf, packageIdFor } from "@tizenshelf/core/dist/package-id";
import type { StoreEvent } from "./api";
import type { AppsStore } from "./apps";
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
  tizen: Pick<TizenFacade, "installedApps" | "appInfo">;
  now: () => Date;
  log: (event: string, detail?: unknown) => void;
  emit: (event: StoreEvent) => void;
}

interface TvApp {
  id: string;
  packageId?: string;
}

function recordIfFound(d: FoundAppsDeps, entry: CatalogEntry, list: TvApp[]): Promise<void> {
  const packageId = packageIdFor(entry.id);
  const own = list.find(function (app) {
    // the store's own services beside the app, should the TV list them with a tile
    return app.packageId === packageId && !/\.(Svc|TsNotice)$/.test(app.id);
  });
  if (!own) return Promise.resolve();
  // Asked again, for this app alone: the list may be older than a removal that just finished.
  return d.tizen.appInfo(own.id).then(function (info) {
    const counter = counterOf(info?.version ?? "");
    if (counter === null || d.apps.get(entry.id) || d.queue.active(entry.id)) return;
    d.apps.put({
      entryId: entry.id,
      packageId: packageId,
      appId: own.id,
      version: "",
      counter: counter,
      status: "installed",
      policy: entry.badge === "community" ? "ask" : d.settings.get().defaultPolicy,
      installedAt: d.now().toISOString()
    });
    d.log("app-found", entry.id);
    d.emit({ type: "catalog", data: { found: true } });
  });
}

export function findApps(d: FoundAppsDeps): void {
  const wanted = d.shown().filter(function (entry) {
    return entry.id !== STORE_ENTRY_ID && !d.apps.get(entry.id);
  });
  if (!wanted.length) return;
  d.tizen
    .installedApps()
    .then(function (list) {
      return Promise.all(
        wanted.map(function (entry) {
          return recordIfFound(d, entry, list);
        })
      );
    })
    .then(undefined, function (error: unknown) {
      d.log("find-apps-failed", String(error));
    });
}
