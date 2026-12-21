// SPDX-License-Identifier: GPL-3.0-only
// What the page and the phone may ask the service to do, each request checked before it is
// queued. Every refusal is a coded error, sent back as a rejected promise.

import { codedError } from "@tizenshelf/core/dist/errors";
import type { Policy, StoreActions } from "./api";
import { appIdOf, type AppRecord, type AppsStore } from "./apps";
import type { Asks } from "./asks";
import type { CatalogSync } from "./catalog-sync";
import type { DevApps } from "./dev-apps";
import type { IdentityStore } from "./identity-store";
import type { Job } from "./installer";
import type { Previews } from "./previews";
import { STORE_ENTRY_ID } from "./self-update";
import type { SettingsStore } from "./settings";
import type { StoreHealth } from "./store-health";
import type { TizenFacade } from "./tizen-facade";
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
  /** Stops the app's job while it downloads (queue.ts). */
  cancel: (entryId: string) => boolean;
  /** Tells the installed apps what the store knows now (the notice file). */
  tellApps: () => void;
  refreshCatalog: () => Promise<void>;
  health: Pick<StoreHealth, "check" | "checkTampered">;
  /** The store's clock. */
  now: () => Date;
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
    update: function (entryId, replace) {
      return checked(
        function () {
          known(entryId);
          return installed(entryId);
        },
        function (record) {
          // The store's own page is what runs when it updates itself, and the helper exists for that.
          if (entryId === STORE_ENTRY_ID) return d.submit(userJob("update", entryId));
          return notRunning(record).then(function () {
            return d.submit({ ...userJob("update", entryId), replace: replace });
          });
        }
      );
    },
    cancel: function (entryId) {
      // past its download the job goes on: a half install on the TV is worse than the wait
      d.cancel(entryId);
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
          // The store runs while it asks: its updater removes it, then itself.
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
    look: d.health.checkTampered,
    health: d.health.check,
    open: function (entryId) {
      return checked(
        function () {
          return installed(entryId);
        },
        function (record) {
          // A site mod too: its page opens the site itself, and hands over to DevTools only
          // when it cannot.
          return d.tizen.launch(appIdOf(record));
        }
      );
    },
    certRemoveShared: function () {
      return Promise.resolve({ removed: d.identity.removeSharedCopy() });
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
