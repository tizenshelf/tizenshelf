// SPDX-License-Identifier: GPL-3.0-only
// What the page and the phone may ask the service to do, each request checked before it is
// queued. Every refusal is a coded error, sent back as a rejected promise.

import * as crypto from "crypto";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { Policy, StoreActions } from "./api";
import { appIdOf, type AppRecord, type AppsStore } from "./apps";
import type { Asks } from "./asks";
import type { CatalogSync } from "./catalog-sync";
import type { DevApps } from "./dev-apps";
import type { HealthRow } from "./health";
import type { IdentityStore } from "./identity-store";
import type { Job } from "./installer";
import type { PhoneServer } from "./phone-server";
import type { Previews } from "./previews";
import { offeredUpdate } from "./scheduler";
import { STORE_ENTRY_ID } from "./self-update";
import type { SettingsStore } from "./settings";
import type { TizenFacade } from "./tizen-facade";
import { readTizenbrew, TIZENBREW_FILE } from "./tizenbrew";
import type { Undo } from "./undo";

export interface ActionsDeps {
  catalog: CatalogSync;
  apps: AppsStore;
  settings: SettingsStore;
  asks: Asks;
  undo: Undo;
  devApps: DevApps;
  previews: Previews;
  /** Tells the page that previews changed; `open` shows the one that came from a computer. */
  previewed: (id: string | null, open: boolean) => void;
  identity: IdentityStore;
  tizen: TizenFacade;
  /** Queues a job unless another kind of job for that app waits or runs. */
  submit: (job: Job) => Promise<void>;
  /** Queues a job without that check. */
  begin: (job: Job) => void;
  /** Tells the installed apps what the store knows now (the notice file). */
  tellApps: () => void;
  refreshCatalog: () => Promise<void>;
  health: () => Promise<HealthRow[]>;
  /** The phone page's server while it is open. */
  phone: () => PhoneServer | null;
  /** The store's clock. */
  now: () => Date;
  tizenbrewFile?: string;
}

export type Actions = StoreActions & {
  install: (entryId: string, reason?: Job["reason"]) => Promise<void>;
  /** An entry file from a paired computer (`tizenshelf preview`), shown on the TV at once. */
  preview: (entry: unknown) => void;
  /** For developers was opened on the TV in the last few minutes. */
  devAllowed: () => boolean;
};

/**
 * Development apps load code from a computer: one installs only while someone opened For
 * developers on the TV in the last few minutes, never because a guest's phone paired once.
 */
const DEV_WINDOW_MS = 10 * 60 * 1000;

/** Unreviewed (community) apps stay off the phone, which shows no warning, while the switch is off. */
export function hiddenOnPhone(
  entry: { badge?: string } | null | undefined,
  settings: SettingsStore
): boolean {
  return entry?.badge === "community" && !settings.get().unreviewed;
}

/** Runs `check`, which throws a coded error, then `next` with what it returned, both at once. */
function checked<T, R>(check: () => T, next: (value: T) => Promise<R>): Promise<R> {
  let value: T;
  try {
    value = check();
  } catch (error) {
    const refusal = error as Error;
    return Promise.reject(refusal);
  }
  return next(value);
}

function resolved<T>(value: T): Promise<T> {
  return Promise.resolve(value);
}

function passphrase(): string {
  return crypto
    .randomBytes(8)
    .toString("hex")
    .replace(/(.{4})(?=.)/g, "$1-");
}

export function createActions(d: ActionsDeps): Actions {
  let devOpenUntil = 0;
  const known = function (entryId: string, community?: boolean): void {
    const unreviewed = community === true && d.settings.get().unreviewed;
    if (!d.previews.get(entryId) && !d.catalog.installable(entryId, unreviewed)) {
      throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
    }
  };
  const installed = function (entryId: string): AppRecord {
    const record = d.apps.get(entryId);
    if (!record) throw codedError("NOT_INSTALLED", "That app is not installed");
    return record;
  };
  const notRunning = function (record: AppRecord): Promise<void> {
    return d.tizen.runningApps().then(function (running) {
      const appId = appIdOf(record);
      if (
        running.some(function (id) {
          return id === appId;
        })
      ) {
        throw codedError("BUSY_APP_RUNNING", "Close the app first");
      }
    });
  };
  const userJob = function (kind: Job["kind"], entryId: string): Job {
    return { kind: kind, entryId: entryId, reason: "user" };
  };

  return {
    install: function (entryId: string, reason: Job["reason"] = "user") {
      return checked(
        function () {
          // (on the TV the page warns before a listed community app is installed)
          known(entryId, true);
          // (a preview installs only from the TV, which says first that it is not in the catalog)
          const hidden =
            d.previews.get(entryId) ?? hiddenOnPhone(d.catalog.entry(entryId), d.settings);
          if (reason === "phone" && hidden) {
            throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
          }
          if (d.apps.get(entryId)) throw codedError("JOB_RUNNING", "That app is already installed");
        },
        function () {
          return d.submit({ kind: "install", entryId: entryId, reason: reason });
        }
      );
    },
    update: function (entryId) {
      return checked(
        function () {
          known(entryId);
          return installed(entryId);
        },
        function (record) {
          // The store's own page is what runs when it updates itself, and the helper exists for that.
          if (entryId === STORE_ENTRY_ID) return d.submit(userJob("update", entryId));
          return notRunning(record).then(function () {
            return d.submit(userJob("update", entryId));
          });
        }
      );
    },
    updateAll: function () {
      // The store's own update goes last: it stops the service, so the others are queued first.
      d.apps
        .list()
        .filter(function (record) {
          return offeredUpdate(record, d.catalog) !== null;
        })
        .sort(function (a, b) {
          return Number(a.entryId === STORE_ENTRY_ID) - Number(b.entryId === STORE_ENTRY_ID);
        })
        .forEach(function (record) {
          d.begin(userJob("update", record.entryId));
        });
      return Promise.resolve();
    },
    asked: function (entryId) {
      d.asks.asked(entryId);
      d.tellApps();
      return Promise.resolve();
    },
    undo: function (entryId) {
      return checked(
        function () {
          d.undo.check(entryId);
        },
        function () {
          return d.submit(userJob("undo", entryId));
        }
      );
    },
    remove: function (entryId) {
      return checked(
        function () {
          return installed(entryId);
        },
        function (record) {
          // The store's own removal removes its updater: the store runs, and stays.
          const free = entryId === STORE_ENTRY_ID ? Promise.resolve() : notRunning(record);
          return free.then(function () {
            return d.submit(userJob("remove", entryId));
          });
        }
      );
    },
    setPolicy: function (entryId: string, policy: Policy) {
      return checked(function () {
        d.apps.put({ ...installed(entryId), policy: policy });
      }, resolved);
    },
    setSettings: function (patch) {
      return checked(function () {
        d.settings.patch(patch);
      }, resolved);
    },
    refreshCatalog: d.refreshCatalog,
    health: d.health,
    open: function (entryId) {
      return checked(
        function () {
          return installed(entryId);
        },
        function (record) {
          // A site mod that runs through DevTools: its service starts the app with DevTools at
          // once, so the TV does not show the app's start page, close it and start it again.
          const entry = d.catalog.knownEntry(record.entryId);
          if (entry?.kind === "tizenbrew-mods" && entry.debugStart)
            return d.tizen.command(record.packageId + ".Svc", "relaunch-debug");
          return d.tizen.launch(appIdOf(record));
        }
      );
    },
    certBackup: function () {
      return checked(function () {
        const phone = d.phone();
        if (!phone) throw codedError("NOT_AVAILABLE", "The phone page is off");
        if (!phone.paired) throw codedError("NOT_AVAILABLE", "Pair a phone first");
        const secret = passphrase();
        phone.armBackup(d.identity.exportBackup(secret));
        return { passphrase: secret };
      }, resolved);
    },
    certLock: function (pin) {
      return checked(function () {
        d.identity.setPin(pin);
      }, resolved);
    },
    certUnlock: function (pin) {
      return checked(function () {
        d.identity.unlock(pin);
      }, resolved);
    },
    certRemoveShared: function () {
      return Promise.resolve({ removed: d.identity.removeSharedCopy() });
    },
    tizenbrew: function () {
      return Promise.resolve(readTizenbrew(d.tizenbrewFile ?? TIZENBREW_FILE));
    },
    devInstall: function (body) {
      return d.devApps.request(body);
    },
    devRemoveAll: function () {
      return d.devApps.removeAll();
    },
    devWindow: function () {
      devOpenUntil = d.now().getTime() + DEV_WINDOW_MS;
      return Promise.resolve();
    },
    devAllowed: function () {
      return d.now().getTime() < devOpenUntil;
    },
    preview: function (entry) {
      d.previewed(d.previews.fromEntry(entry).id, true);
    },
    devPulls: function () {
      return d.previews.refreshPulls().then(function () {
        d.previewed(null, false);
      });
    },
    devPreview: function (pull) {
      return d.previews.fromPull(pull).then(function (entry) {
        d.previewed(entry.id, false);
        return { id: entry.id };
      });
    },
    devPreviewClear: function () {
      d.previews.clear();
      d.previewed(null, false);
      return Promise.resolve();
    },
    setDevtools: function (entryId, on) {
      return d.devApps.setDevtools(entryId, on);
    }
  };
}
