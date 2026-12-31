// SPDX-License-Identifier: GPL-3.0-only
// Apps the store installed before it was removed and installed again: on the TV under the store's
// package id, without a record. The packer wrote the catalog's version into them; an app that an older
// store packed has none, and the record claims none.
// A tried app (trials.ts) counts below 1.0.0. One that the catalog lists by now is recorded as the
// store's own, and its approved version is only offered. For any other the TV has nothing but the
// tile's name and a mark of where it is from: it stands with the tried apps, to open and to remove,
// until the person tries the same app again.
// A native app (.tpk) keeps its own id and version on every TV: one that another tool installed is
// found too, signed with another key.

import { entryVersion, isVersionName, type CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { counterOf, packageIdFor } from "@tizenshelf/core/dist/package-id";
import type { StoreEvent } from "./api";
import type { AppRecord, AppsStore } from "./apps";
import { sameVersion } from "./catalog-sync";
import type { Sdb } from "./jobs";
import type { TizenFacade } from "./tizen-facade";
import type { Queue } from "./queue";
import { STORE_ENTRY_ID } from "./self-update";
import type { SettingsStore } from "./settings";
import { trialFacts, trialMark, trialNames, trialOf, type TrialEntry } from "./trials";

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
const NAME_MAX = 60;
const VERSION_MAX = 64;
/** The entry id of a tried app that was found. */
const triedId = function (packageId: string): string {
  return "try_tv-" + packageId.toLowerCase();
};
/** The names that the store gives: not those of its own services, should the TV list them. */
const STORE_APP = /^(Ts(?:[A-Z2-7]{8}|Try[A-Z2-7]{5}))\.(?!(?:Svc|TsNotice)2?$)/;

/**
 * The ids of the apps on the TV that have a tile. Asked of sdbd and not of the Tizen API: its
 * `getAppsInfo` can end a service on Tizen 3.0 to 5.5 (Node.js 4 crashes after the answer).
 */
function appIds(d: FoundAppsDeps): Promise<string[]> {
  return d.sdb.sdbShell("0 vd_applist", { timeoutMs: LIST_TIMEOUT_MS }).then(function (output) {
    return (output.match(/app_tizen_id\s*=\s*[\w.]+(?:-+[\w.]+)*/g) ?? []).map(function (line) {
      return line.replace(/^.*=\s*/, "");
    });
  });
}

function appOf(ids: string[], packageId: string): string | undefined {
  return ids.find(function (id) {
    return STORE_APP.exec(id)?.[1] === packageId;
  });
}

/** The version that an app carries, when the catalog could name it so: any app can carry the name. */
function versionIn(carried = ""): string {
  return carried.length <= VERSION_MAX && isVersionName(carried) ? carried : "";
}

function recordIfNative(
  d: FoundAppsDeps,
  entry: CatalogEntry,
  packageId: string,
  ids: string[],
  busy: (entryId: string) => unknown
): Promise<unknown> {
  // (the app of another package can have a name that begins so: the TV says whose it is)
  const candidates = ids.filter(function (id) {
    return id === packageId || id.startsWith(packageId + ".");
  });
  return Promise.all(
    candidates.map(function (id) {
      return d.tizen.appInfo(id).then(function (info) {
        if (info?.packageId !== packageId || info.version === undefined) return;
        if (holderOf(d, packageId) || d.apps.get(entry.id) || busy(entry.id)) return;
        const listed = entryVersion(entry);
        const own = sameVersion(info.version, listed) ? listed : versionIn(info.version);
        keep(d, id, {
          entryId: entry.id,
          packageId: packageId,
          appId: id,
          // (another tool's app may be another file under the same version)
          version: d.otherKey(id) ? "" : own,
          counter: 1,
          tpk: info.version,
          status: "installed",
          policy: entry.badge === "community" ? "ask" : d.settings.get().defaultPolicy,
          installedAt: ""
        });
      });
    })
  );
}

function recordIfFound(
  d: FoundAppsDeps,
  entry: CatalogEntry,
  ids: string[],
  busy: (entryId: string) => unknown
): Promise<unknown> {
  if (entry.package !== undefined) return recordIfNative(d, entry, entry.package, ids, busy);
  const packageId = packageIdFor(entry.id);
  // (a tried app can have the name until the catalog lists it: trials.ts)
  const held = holderOf(d, packageId);
  if (held && held.entryId !== triedId(packageId)) return Promise.resolve();
  const own = appOf(ids, packageId);
  if (!own) return Promise.resolve();
  // Asked again, for this app alone: the list may be older than a removal that just finished.
  return d.tizen.appInfo(own).then(function (info) {
    const version = info?.version ?? "";
    const low = counterOf(version, true);
    const counter = low ?? counterOf(version);
    if (counter === null || d.apps.get(entry.id) || busy(entry.id)) return;
    if (held && busy(held.entryId)) return;
    const record: AppRecord = {
      entryId: entry.id,
      packageId: packageId,
      appId: own,
      // (a tried app may be another file under the same version)
      version: low === null ? versionIn(info?.packed) : "",
      counter: counter,
      status: "installed",
      policy: low !== null || entry.badge === "community" ? "ask" : d.settings.get().defaultPolicy,
      // (not now, and nobody knows when)
      installedAt: ""
    };
    if (low !== null) record.low = true;
    if (held) d.apps.remove(held.entryId);
    keep(d, own, record);
  });
}

function holderOf(d: FoundAppsDeps, packageId: string): AppRecord | undefined {
  return d.apps.list().find(function (record) {
    return record.packageId === packageId;
  });
}

function keep(d: FoundAppsDeps, appId: string, record: AppRecord): void {
  if (d.otherKey(appId)) record.otherKey = true;
  d.apps.put(record);
  d.log("app-found", record.entryId);
  d.emit({ type: "catalog", data: { found: true } });
}

/** The app that `entry` tries again: the mark says that it is the same one, and not only its name. */
function recordIfSame(d: FoundAppsDeps, entry: TrialEntry, ids: string[]): Promise<unknown> {
  return Promise.all(
    trialNames(entry).map(function (packageId): Promise<void> {
      const own = appOf(ids, packageId);
      const held = holderOf(d, packageId);
      if (!own || (held && held.entryId !== triedId(packageId))) return Promise.resolve();
      return d.tizen.appInfo(own).then(function (info) {
        const counter = counterOf(info?.version ?? "", true);
        if (counter === null || info?.trial !== trialMark(entry) || d.apps.get(entry.id)) return;
        if (held) d.apps.remove(held.entryId);
        keep(d, own, {
          entryId: entry.id,
          packageId: packageId,
          appId: own,
          version: "",
          counter: counter,
          status: "installed",
          policy: "manual",
          installedAt: d.now().toISOString(),
          dev: true,
          low: true,
          name: entry.name,
          // (nobody knows which build it is)
          trial: { ...trialFacts(entry), sha256: "" }
        });
      });
    })
  );
}

function recordIfTried(d: FoundAppsDeps, appId: string): Promise<void> {
  const packageId = STORE_APP.exec(appId)?.[1];
  if (!packageId || holderOf(d, packageId)) return Promise.resolve();
  return d.tizen.appInfo(appId).then(function (info) {
    const counter = counterOf(info?.version ?? "", true);
    if (counter === null || holderOf(d, packageId)) return;
    keep(d, appId, {
      entryId: triedId(packageId),
      packageId: packageId,
      appId: appId,
      version: "",
      counter: counter,
      status: "installed",
      policy: "manual",
      installedAt: d.now().toISOString(),
      dev: true,
      low: true,
      name: (info?.name ?? packageId).slice(0, NAME_MAX)
    });
  });
}

/** Resolves with whether the TV could be asked. */
function findApps(d: FoundAppsDeps): Promise<boolean> {
  const wanted = d.shown().filter(function (entry) {
    return entry.id !== STORE_ENTRY_ID && !d.apps.get(entry.id);
  });
  return appIds(d)
    .then(function (ids) {
      return Promise.all(
        wanted.map(function (entry) {
          return recordIfFound(d, entry, ids, d.queue.active);
        })
      ).then(function () {
        return Promise.all(
          ids.map(function (id) {
            return recordIfTried(d, id);
          })
        );
      });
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
  find: (entry: CatalogEntry) => Promise<unknown>;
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
        .then(function (ids): Promise<unknown> {
          const trial = trialOf(entry);
          if (trial) return recordIfSame(d, trial, ids);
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
