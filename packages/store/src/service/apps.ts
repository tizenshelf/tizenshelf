// SPDX-License-Identifier: GPL-3.0-only
// apps.json: what the store has installed, kept in the private data folder.

import { widgetVersionFor } from "@tizenshelf/core/dist/package-id";
import type { Policy } from "./api";
import { readJson, writeJsonAtomic } from "./state";
import type { TrialFacts } from "./trials";

/** The signed package of the version before the last update, kept so the update can be undone. */
export interface PreviousVersion {
  version: string;
  counter: number;
  /** The package's sha256 when it was installed; checked again before an undo. */
  sha256: string;
  /** ISO time after which the kept package is deleted. */
  expires: string;
}

/** What the store goes by to pack its apps again one at a time (scheduler.ts); ms, the TV's local time. */
export interface Upkeep {
  /** The app was last opened. */
  openedAt?: number;
  /** The app was last packed again. */
  packedAt?: number;
  /** The last try to pack it again failed. */
  failedAt?: number;
}

export interface AppRecord {
  entryId: string;
  packageId: string;
  /**
   * The application id in the installed package. A repacked app keeps its own name after the
   * store's package id ("Abc123defg.NuvioTV"), so it is not always the package id plus ".App".
   */
  appId?: string;
  /** The module's version as the catalog names it ("" while a first install runs, and for an app found on the TV: nobody knows which it is). */
  version: string;
  /** The install counter of the widget on the TV (0 while a first install runs). */
  counter: number;
  /** Only for a native app (.tpk): the version in its manifest, which is the one the TV reports. */
  tpk?: string;
  status: "installed" | "installing";
  policy: Policy;
  /** When the store installed it; "" for an app of the catalog that was found on the TV. */
  installedAt: string;
  /** The widget version the store last saw in its own config.xml (the store's own record only). */
  widget?: string;
  /** The runtime packed into the installed app (runtimeHash); without it, it counts as old. */
  runtime?: string;
  /** sha256 of current/<packageId>.wgt, the signed package that is installed. */
  sha256?: string;
  /** Set while an install runs: the version and counter being installed. */
  next?: { version: string; counter: number; low?: true; tpk?: string };
  previous?: PreviousVersion;
  /**
   * An install over the app was cut off, or the app was removed for its replacement and that one did
   * not install: the TV has the app no more. It is shown as not installed. "repack": the store's own upkeep did it, so the
   * store brings the app back by itself.
   */
  cut?: "update" | "repack";
  /** Set while an install runs: the signed package that the TV was given, for a store that was cut off. */
  staged?: { file: string; size: number; sha256: string; runtime?: string };
  /**
   * An install of the app was cut off. Its files may be gone, whether the TV lists the version
   * before it (Tizen 3.0 empties the folder first) or the new one (Tizen 6.0 lists it before its
   * files are on the disk): the store puts the package it kept back.
   */
  broken?: true;
  upkeep?: Upkeep;
  /** The version the person undid: not offered again until the catalog offers another. */
  skip?: string;
  /** The store's version that did not start and was put back: quiet hours do not try it again. */
  rolledBack?: string;
  /** A development app or one that is only tried: marked DEV, never updated by the store. */
  dev?: boolean;
  /** Where a tried app is from (trials.ts); not set for one that `tizenshelf dev` runs. */
  trial?: TrialFacts;
  /** The widget on the TV counts below 1.0.0 (widgetVersionFor): it was installed as a tried app. */
  low?: true;
  /**
   * The TV's copy is signed with another key (an earlier TizenShelf installed it): the TV takes an
   * update only once that copy is removed, with its data.
   */
  otherKey?: boolean;
  /** The tile name, kept for development apps (the catalog has no entry for them). */
  name?: string;
}

export interface AppsStore {
  list(): AppRecord[];
  get(entryId: string): AppRecord | null;
  /** Null, or what stopped the save: the record then holds until the service ends. */
  put(record: AppRecord): Error | null;
  remove(entryId: string): void;
}

/** The id the TV knows the app by: the one recorded at install, else the store's usual one. */
export function appIdOf(record: Pick<AppRecord, "packageId" | "appId">): string {
  return record.appId ?? record.packageId + ".App";
}

/** The version that the TV reports of an app: a native one keeps its author's. */
export function tvVersionOf(app: Pick<AppRecord, "counter" | "low" | "tpk">): string {
  return app.tpk ?? widgetVersionFor(app.counter, app.low);
}

/** The app with that package id was opened; nothing for one that the store does not know. */
export function noteOpened(apps: AppsStore, packageId: string, at: number): void {
  const record = apps.list().find(function (item) {
    return item.packageId === packageId;
  });
  if (record) apps.put({ ...record, upkeep: { ...record.upkeep, openedAt: at } });
}

export function createAppsStore(file: string, saveFailed?: (error: unknown) => void): AppsStore {
  let apps = readJson<{ apps?: Record<string, AppRecord> | null }>(file, {}).apps ?? {};
  // The records in memory are what the store goes by. A save that fails (a full disk) does not
  // throw into the install, update or check that asked for it: the next save writes every record,
  // and after a restart the store reconciles what the file kept with what the TV has.
  const save = function (): Error | null {
    try {
      writeJsonAtomic(file, { apps: apps });
      return null;
    } catch (error) {
      // Kept in memory; written by the next save that works.
      if (saveFailed) saveFailed(error);
      return error as Error;
    }
  };
  return {
    list: function () {
      return Object.keys(apps).map(function (id) {
        return apps[id];
      });
    },
    get: function (entryId) {
      return Object.prototype.hasOwnProperty.call(apps, entryId) ? apps[entryId] : null;
    },
    put: function (record) {
      apps[record.entryId] = record;
      return save();
    },
    remove: function (entryId) {
      const rest: Record<string, AppRecord> = {};
      Object.keys(apps).forEach(function (id) {
        if (id !== entryId) rest[id] = apps[id];
      });
      apps = rest;
      save();
    }
  };
}
