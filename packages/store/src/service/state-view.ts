// SPDX-License-Identifier: GPL-3.0-only
// Everything /state shows: the apps with their offered updates, the queue, the catalog, the
// pictures, the settings, the certificate and the last health check.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { AppRecord, AppsStore } from "./apps";
import type { Asks } from "./asks";
import { entryVersion, type CatalogSync, type CatalogView } from "./catalog-sync";
import type { AppView, PhoneLink, StoreState, TvAnswer } from "../page/state-types";
import type { DevApps } from "./dev-apps";
import type { IconCache } from "./icons";
import type { IdentityStore } from "./identity-store";
import type { Job } from "./installer";
import type { PhoneServer } from "./phone-server";
import type { JobFailure, Queue } from "./queue";
import { needsNewerTv, offeredUpdate, undoneUpdate } from "./scheduler";
import { STORE_ENTRY_ID } from "./self-update";
import type { SettingsStore } from "./settings";
import type { StoreHealth } from "./store-health";
import type { Testing } from "./testing";

declare const TIZENSHELF_RELEASE_BUILD: boolean | undefined;

export interface StateDeps {
  /** The number that the person compares with the installer's, or null. */
  compare: () => string | null;
  catalog: CatalogSync;
  apps: AppsStore;
  queue: Queue;
  asks: Asks;
  devApps: DevApps;
  testing: Testing;
  settings: SettingsStore;
  icons: IconCache;
  identity: IdentityStore;
  health: StoreHealth;
  /** Whether the TV takes the store's own connection (ready.ts). */
  tv: () => TvAnswer | null;
  phone: () => PhoneServer | null;
  /** True while the first download runs with no saved catalog. */
  loading: () => boolean;
  /** Every app the store can show, and those on the TV. */
  shown: () => CatalogEntry[];
}

function phoneView(phone: PhoneServer | null): PhoneLink | null {
  return phone?.url
    ? {
        url: phone.url,
        code: phone.code,
        paired: phone.paired,
        device: phone.device,
        here: phone.here,
        known: phone.known
      }
    : null;
}

function catalogView(
  view: CatalogView | null,
  unreviewed: boolean,
  refuses: CatalogSync["refuses"]
): StoreState["catalog"] {
  if (!view) return null;
  return {
    entries: view.entries.map(function (entry) {
      return { ...entry, refuse: refuses(entry) };
    }),
    fetchedAt: view.fetchedAt,
    version: view.version,
    expires: view.expires,
    stale: view.stale,
    community: unreviewed ? view.community : [],
    // while they are off, only for Search to say how many more would match
    hidden: unreviewed ? [] : view.community
  };
}

function shownFailures(failures: Record<string, JobFailure>): Record<string, JobFailure> {
  const shown: Record<string, JobFailure> = {};
  Object.keys(failures).forEach(function (id) {
    if (failures[id].reason !== "repack") shown[id] = failures[id];
  });
  return shown;
}

/** A repack is the store's own upkeep: the page never shows it. */
function isRepack(job: Pick<Job, "reason"> | null): boolean {
  return job?.reason === "repack";
}

export function createStateView(d: StateDeps): () => StoreState {
  const listed = function (entryId: string): boolean {
    return (
      entryId === STORE_ENTRY_ID ||
      !!d.catalog.knownEntry(entryId) ||
      !!d.catalog.installable(entryId, true)
    );
  };
  const appView = function (record: AppRecord, view: CatalogView | null): AppView {
    const next = offeredUpdate(record, d.catalog);
    const shown: AppRecord = { ...record };
    delete shown.cut;
    delete shown.broken;
    delete shown.staged;
    delete shown.upkeep;
    // (nor does the app look busy: nothing would tell the page that the repack ended)
    if (isRepack(d.queue.active(record.entryId))) shown.status = "installed";
    return {
      ...shown,
      name: record.name ?? d.catalog.remembered(record.entryId)?.name,
      updateVersion: next ? entryVersion(next) : null,
      undone: undoneUpdate(record, d.catalog),
      needsNewerTv: needsNewerTv(record, d.catalog),
      // Set when the page is to ask about it: not while the TV refuses every update.
      ask:
        next && !d.queue.active(record.entryId) && d.tv()?.takes !== false
          ? d.asks.ask(record, next)
          : null,
      // Gone from the catalog and the community list (the saved copies, switch or not).
      unlisted: !!view && record.dev !== true && !listed(record.entryId),
      // The catalog withdrew the version installed: why, or null.
      withdrawn: d.health.withdrawn(record)
    };
  };

  // (one that a cut install took is not on the TV, until its next install runs)
  const isLost = function (record: AppRecord): boolean {
    return record.cut !== undefined && !d.queue.active(record.entryId);
  };

  return function (): StoreState {
    const view = d.catalog.current();
    const viewOf = function (record: AppRecord): AppView {
      return appView(record, view);
    };
    const records = d.apps.list();
    return {
      // The page keeps its start instead of showing "no apps" before the first catalog arrives.
      catalogLoading: !view && d.loading(),
      compare: d.compare(),
      phone: phoneView(d.phone()),
      apps: records
        .filter(function (record) {
          return !isLost(record);
        })
        .map(viewOf),
      lost: records.filter(isLost).map(viewOf),
      queue: d.queue.list().filter(function (job) {
        return !isRepack(job);
      }),
      // The last failure per app, until it is tried again: also for a page that was not listening.
      failures: shownFailures(d.queue.failures()),
      devtools: d.devApps.devtools(),
      catalog: catalogView(view, d.settings.get().unreviewed, d.catalog.refuses),
      // apart from the catalog: nobody approved them
      previews: d.testing.entries(),
      pulls: d.testing.pulls(),
      icons: d.icons.kept(d.shown()),
      screenshots: d.icons.screenshots(d.shown()),
      made: d.icons.made(),
      settings: d.settings.get(),
      // Built from a release tag: anything else is a test build, and Settings says so.
      release: typeof TIZENSHELF_RELEASE_BUILD !== "undefined" && TIZENSHELF_RELEASE_BUILD,
      certificate: d.identity.status(),
      health: d.health.summary(),
      tv: d.tv()
    };
  };
}
