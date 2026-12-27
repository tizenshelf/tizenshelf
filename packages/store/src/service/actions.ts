// SPDX-License-Identifier: GPL-3.0-only
// What the page and the phone may ask the service to do, each request checked before it is
// queued. Every refusal is a coded error, sent back as a rejected promise.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { codedError } from "@tizenshelf/core/dist/errors";
import { asksFirst } from "@tizenshelf/core/dist/labels";
import type { Policy, StoreActions } from "./api";
import { appIdOf, type AppRecord, type AppsStore } from "./apps";
import type { Asks } from "./asks";
import type { CatalogSync } from "./catalog-sync";
import type { DevApps } from "./dev-apps";
import type { IdentityStore } from "./identity-store";
import type { Job } from "./installer";
import type { PhoneWindow } from "./phone-window";
import type { Queue } from "./queue";
import type { Ready } from "./ready";
import { STORE_ENTRY_ID } from "./self-update";
import type { SettingsStore } from "./settings";
import type { StoreHealth } from "./store-health";
import type { Testing } from "./testing";
import type { TizenFacade } from "./tizen-facade";
import type { Undo } from "./undo";

export interface ActionsDeps {
  catalog: CatalogSync;
  apps: AppsStore;
  settings: SettingsStore;
  asks: Asks;
  undo: Undo;
  devApps: DevApps;
  testing: Testing;
  identity: IdentityStore;
  tizen: TizenFacade;
  /** Queues a job unless another kind of job for that app waits or runs. */
  submit: (job: Job) => Promise<void>;
  queue: Pick<Queue, "active" | "cancel" | "giveWay">;
  phones: () => Pick<PhoneWindow, "showing" | "forget">;
  /** Tells the installed apps what the store knows now (the notice file). */
  tellApps: () => void;
  /** An app was opened. */
  opened: (packageId: string) => void;
  refreshCatalog: () => Promise<void>;
  health: Pick<StoreHealth, "check" | "checkTampered">;
  ready: Pick<Ready, "look">;
}

export type Actions = StoreActions & {
  /** From the phone. `agreed`: the person was asked first, where the app asks. */
  installFromPhone: (entryId: string, agreed: boolean) => Promise<void>;
  /** Stops a download that a phone started, and no other. */
  stopFromPhone: (entryId: string) => boolean;
  /** The app is in the phone's list: in the catalog, and not one that Settings hides there. */
  onPhone: (entryId: string) => boolean;
};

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
  const known = function (entryId: string, community?: boolean): void {
    const tried = d.testing.entry(entryId);
    if (tried) {
      d.testing.check(tried);
      return;
    }
    const unreviewed = community === true && d.settings.get().unreviewed;
    if (!d.catalog.installable(entryId, unreviewed)) {
      throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
    }
  };
  const installed = function (entryId: string): AppRecord {
    const record = d.apps.get(entryId);
    if (!record) throw codedError("NOT_INSTALLED", "That app is not installed");
    return record;
  };
  const notInstalled = function (entryId: string): void {
    const record = d.apps.get(entryId);
    if (record && !record.cut) throw codedError("JOB_RUNNING", "That app is already installed");
  };
  const notRunning = function (record: AppRecord): Promise<void> {
    // (the store ends a development app itself, installer.ts)
    if (record.dev === true) return Promise.resolve();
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

  // An app to try and one of the community's own list install only from the TV: neither is here.
  const phoneEntry = function (entryId: string): CatalogEntry | null {
    const entry = d.catalog.entry(entryId);
    return entry && !hiddenOnPhone(entry, d.settings) ? entry : null;
  };

  return {
    onPhone: function (entryId) {
      return phoneEntry(entryId) !== null;
    },
    installFromPhone: function (entryId, agreed) {
      return checked(
        function () {
          const entry = phoneEntry(entryId);
          if (!entry) throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
          notInstalled(entryId);
          if (asksFirst(entry) && !agreed) {
            throw codedError("NOT_AGREED", "This app is installed only after a yes");
          }
        },
        function () {
          return d.submit({ kind: "install", entryId: entryId, reason: "phone" });
        }
      );
    },
    stopFromPhone: function (entryId) {
      return d.queue.active(entryId)?.reason === "phone" && d.queue.cancel(entryId);
    },
    forgetPhones: function () {
      return checked(d.phones().forget, resolved);
    },
    showing: function (view) {
      return checked(function () {
        d.phones().showing(view);
      }, resolved);
    },
    install: function (entryId) {
      return checked(
        function () {
          // (on the TV the page warns before a listed community app is installed)
          known(entryId, true);
          notInstalled(entryId);
        },
        function () {
          return d.submit(userJob("install", entryId));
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
      d.queue.cancel(entryId);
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
        const record = installed(entryId);
        const failed = d.apps.put({ ...record, policy: policy });
        if (!failed) return;
        // A rule that is gone after the next start is no rule: the one before stays.
        d.apps.put(record);
        throw failed;
      }, resolved);
    },
    setSettings: function (patch) {
      return checked(function () {
        const was = d.settings.get().testing;
        if (d.settings.patch(patch).testing !== was) d.testing.turned();
      }, resolved);
    },
    refreshCatalog: d.refreshCatalog,
    look: function () {
      void d.ready.look();
      return d.health.checkTampered();
    },
    tv: d.ready.look,
    health: function () {
      return d.health.check().then(function (rows) {
        void d.ready.look();
        return rows;
      });
    },
    open: function (entryId) {
      return checked(
        function () {
          return installed(entryId);
        },
        function (record) {
          return d.queue
            .giveWay(entryId)
            .then(function (free) {
              if (!free) throw codedError("JOB_RUNNING", "The TV installs that app now");
              // A site mod too: its page opens the site itself, and hands over to DevTools only
              // when it cannot.
              return d.tizen.launch(appIdOf(record));
            })
            .then(function () {
              d.opened(record.packageId);
            });
        }
      );
    },
    certRemoveShared: function () {
      return Promise.resolve({ removed: d.identity.removeSharedCopy() });
    },
    devRemoveAll: function () {
      return d.devApps.removeAll();
    },
    testing: d.testing.view,
    testingRefresh: d.testing.refresh,
    testingOpen: d.testing.open,
    testingClose: function () {
      return checked(d.testing.close, resolved);
    },
    testingKeep: function (entryId) {
      return checked(function () {
        d.testing.keep(entryId);
      }, resolved);
    },
    testingComputer: function (open) {
      return checked(function () {
        if (open && !d.settings.get().testing) {
          throw codedError("TESTING_OFF", "Testing is off in Settings");
        }
        d.testing.computers.open(open);
      }, resolved);
    },
    testingAnswer: function (id, allow) {
      return checked(function () {
        d.testing.computers.answer(id, allow);
      }, resolved);
    },
    testingForget: function () {
      return checked(d.testing.computers.forget, resolved);
    },
    setDevtools: function (entryId, on) {
      return d.devApps.setDevtools(entryId, on);
    }
  };
}
