// SPDX-License-Identifier: GPL-3.0-only
// The questions the store asks the TV through the Tizen web API.

import { fromString } from "@tizenshelf/core/dist/buffers";
import { TRIAL_KEY, VERSION_KEY } from "@tizenshelf/core/dist/config-xml";
import { inTime } from "@tizenshelf/core/dist/in-time";

/** The time limits of a question, and of a start: an old TV takes seconds to start an app. */
const ASK_MS = 5000;
const START_MS = 20000;

/** What the TV says of an installed app. */
export interface TvApp {
  packageId?: string;
  version?: string;
  name?: string;
  /** The catalog's version that the packer wrote into the app; not in one that an older store packed. */
  packed?: string;
  /** Where a tried app is from, as the packer wrote it (trialMark). */
  trial?: string;
}

/** What the service needs from the TV's Tizen API: every question ends, in time or as a failure. */
export interface TizenFacade {
  runningApps: () => Promise<string[]>;
  /** The app's private data folder as Tizen names it (`wgt-private`), or null; creates it on a first start. */
  privateDir: () => Promise<string | null>;
  /** The TV's local time. */
  localNow: () => Date;
  appInfo: (appId: string) => Promise<TvApp | null>;
  /** The certificate (DER) an installed app's author signed it with, or null when the TV does not say. */
  authorCert: (appId: string) => Buffer | null;
  freeSpace: () => Promise<number>;
  /** The TV's Tizen version ("6.0"), or null when the TV does not say. */
  platformVersion: () => string | null;
  /** Starts an app by its app id. */
  launch: (appId: string) => Promise<void>;
}

interface StorageUnit {
  type?: string;
  availableCapacity?: number;
}

/** What the packer wrote into the app. */
function packedInto(tizen: TizenApi, appId: string): Pick<TvApp, "packed" | "trial"> {
  const found: Pick<TvApp, "packed" | "trial"> = {};
  try {
    tizen.application.getAppMetaData(appId).forEach(function (item) {
      if (item.key === VERSION_KEY) found.packed = item.value;
      if (item.key === TRIAL_KEY) found.trial = item.value;
    });
  } catch {
    // Then nothing is known, as of an app that an older store packed.
  }
  return found;
}

/** `api` is the `tizen` global of the service; without it every question fails and the TV is asked nothing. */
export function createTizenFacade(api: TizenApi | undefined): TizenFacade {
  const ask = function <T>(
    ms: number,
    question: (tizen: TizenApi, resolve: (value: T) => void, reject: (error: Error) => void) => void
  ): Promise<T> {
    return inTime(
      ms,
      new Promise<T>(function (resolve, reject) {
        if (api) question(api, resolve, reject);
        else reject(new Error("The Tizen API is not available"));
      })
    );
  };
  return {
    runningApps: function () {
      return ask<string[]>(ASK_MS, function (tizen, resolve, reject) {
        tizen.application.getAppsContext(function (contexts) {
          resolve(
            contexts.map(function (context) {
              return context.appId;
            })
          );
        }, reject);
      });
    },
    appInfo: function (appId) {
      return ask<TvApp | null>(ASK_MS, function (tizen, resolve, reject) {
        // Synchronous on the TV: it returns the record or throws, and never calls back.
        let info: TizenApplicationInformation;
        try {
          info = tizen.application.getAppInfo(appId);
        } catch (error) {
          // Only "no such app" means not installed; any other answer is a failure to ask,
          // and the store must not forget an app because the TV stumbled.
          if ((error as { name?: unknown }).name === "NotFoundError") resolve(null);
          else reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        resolve({
          ...(info.packageId === undefined ? {} : { packageId: info.packageId }),
          ...(info.version === undefined ? {} : { version: info.version }),
          ...(info.name === undefined ? {} : { name: info.name }),
          ...packedInto(tizen, appId)
        });
      });
    },
    authorCert: function (appId) {
      try {
        const signer = api?.application.getAppCerts(appId).find(function (cert) {
          return cert.type === "AUTHOR_SIGNER";
        });
        return signer ? fromString(signer.value, "base64") : null;
      } catch {
        // No such app, or a store whose certificate is not at partner level.
        return null;
      }
    },
    launch: function (appId) {
      return ask(START_MS, function (tizen, resolve, reject) {
        tizen.application.launch(appId, resolve, reject);
      });
    },
    privateDir: function () {
      return ask<string | null>(START_MS, function (tizen, resolve, reject) {
        tizen.filesystem.resolve(
          "wgt-private",
          function (dir) {
            const path = decodeURI(dir.toURI()).replace(/^file:\/\//, "");
            resolve(path.startsWith("/") ? path : null);
          },
          reject,
          "rw"
        );
      }).then(undefined, function () {
        return null;
      });
    },
    localNow: function () {
      // The TV's own wall-clock time: the service's process may run in another time zone.
      if (!api) return new Date();
      try {
        const now = api.time.getCurrentDateTime();
        return new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          now.getHours(),
          now.getMinutes(),
          now.getSeconds()
        );
      } catch {
        // tizen.time is missing or throws in a service: the process's own time is the best there is.
        return new Date();
      }
    },
    platformVersion: function () {
      try {
        const version = api?.systeminfo.getCapability("http://tizen.org/feature/platform.version");
        return typeof version === "string" && /^\d/.test(version) ? version : null;
      } catch {
        return null;
      }
    },
    freeSpace: function () {
      return ask<number>(ASK_MS, function (tizen, resolve, reject) {
        tizen.systeminfo.getPropertyValue(
          "STORAGE",
          function (value) {
            const units = (value as { units?: StorageUnit[] }).units ?? [];
            const internal = units.filter(function (unit) {
              return unit.type === "INTERNAL";
            });
            const sizes = (internal.length ? internal : units)
              .map(function (unit) {
                return unit.availableCapacity;
              })
              .filter(function (size): size is number {
                return size !== undefined;
              });
            if (sizes.length) resolve(Math.max(...sizes));
            else reject(new Error("The TV lists no storage"));
          },
          reject
        );
      });
    }
  };
}

/**
 * The private data folder. On a first (cold) start the folder the usual paths name may not exist
 * yet: Tizen makes it when the app asks for `wgt-private`, so the service asks, and only then
 * looks again. Null when neither finds one: the store then never falls back to a shared folder.
 */
export function locateDataDir(
  facade: TizenFacade,
  find: () => string | null
): Promise<string | null> {
  const found = find();
  if (found !== null) return Promise.resolve(found);
  return facade.privateDir().then(function (resolved) {
    return find() ?? resolved;
  });
}
