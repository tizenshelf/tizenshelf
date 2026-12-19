// SPDX-License-Identifier: GPL-3.0-only
// The questions the store asks the TV through the Tizen web API.

/** What the service needs from the TV's Tizen API. */
export interface TizenFacade {
  runningApps: () => Promise<string[]>;
  /** The app's private data folder as Tizen names it (`wgt-private`), or null; creates it on a first start. */
  privateDir: () => Promise<string | null>;
  /** The TV's local time. */
  localNow: () => Date;
  appInfo: (appId: string) => Promise<{ version?: string } | null>;
  /** Every app on the TV that has a tile. */
  installedApps: () => Promise<{ id: string; packageId?: string }[]>;
  freeSpace: () => Promise<number>;
  /** The TV's Tizen version ("6.0"), or null when the TV does not say. */
  platformVersion: () => string | null;
  /** Starts an app by its app id. */
  launch: (appId: string) => Promise<void>;
  /** Sends a command to an app's service ("cmd" app control data), starting the service if needed. */
  command: (serviceId: string, cmd: string) => Promise<void>;
  /** Whether the TV takes a site mod's launch screen away when its page asks (packer.ts). */
  launchScreen: () => boolean;
}

interface StorageUnit {
  type?: string;
  availableCapacity?: number;
}

/** `api` is the `tizen` global of the service; without it every question fails and the TV is asked nothing. */
export function createTizenFacade(api: TizenApi | undefined): TizenFacade {
  return {
    runningApps: function () {
      return new Promise<string[]>(function (resolve, reject) {
        if (!api) {
          reject(new Error("The Tizen API is not available"));
          return;
        }
        api.application.getAppsContext(function (contexts) {
          resolve(
            contexts.map(function (context) {
              return context.appId;
            })
          );
        }, reject);
      });
    },
    installedApps: function () {
      return new Promise<{ id: string; packageId?: string }[]>(function (resolve, reject) {
        if (!api) {
          reject(new Error("The Tizen API is not available"));
          return;
        }
        // Asks for no privilege, like the two calls around it.
        api.application.getAppsInfo(function (apps) {
          resolve(
            apps.filter(function (app) {
              return app.show !== false;
            })
          );
        }, reject);
      });
    },
    appInfo: function (appId) {
      return new Promise<{ version?: string } | null>(function (resolve, reject) {
        if (!api) {
          reject(new Error("The Tizen API is not available"));
          return;
        }
        // Synchronous on the TV: it returns the record or throws, and never calls back.
        let info: TizenApplicationInformation;
        try {
          info = api.application.getAppInfo(appId);
        } catch (error) {
          // Only "no such app" means not installed; any other answer is a failure to ask,
          // and the store must not forget an app because the TV stumbled.
          if ((error as { name?: unknown }).name === "NotFoundError") resolve(null);
          else reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        resolve(info.version === undefined ? {} : { version: info.version });
      });
    },
    launch: function (appId) {
      return new Promise<void>(function (resolve, reject) {
        if (!api) {
          reject(new Error("The Tizen API is not available"));
          return;
        }
        api.application.launch(appId, resolve, reject);
      });
    },
    command: function (serviceId, cmd) {
      return new Promise<void>(function (resolve, reject) {
        if (!api) {
          reject(new Error("The Tizen API is not available"));
          return;
        }
        const control = new api.ApplicationControl(
          "http://tizen.org/appcontrol/operation/service",
          null,
          null,
          null,
          [new api.ApplicationControlData("cmd", [cmd])]
        );
        api.application.launchAppControl(control, serviceId, resolve, reject);
      });
    },
    privateDir: function () {
      return new Promise<string | null>(function (resolve) {
        if (!api) {
          resolve(null);
          return;
        }
        try {
          api.filesystem.resolve(
            "wgt-private",
            function (dir) {
              const path = decodeURI(dir.toURI()).replace(/^file:\/\//, "");
              resolve(path.startsWith("/") ? path : null);
            },
            function () {
              resolve(null);
            },
            "rw"
          );
        } catch {
          resolve(null);
        }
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
        return typeof version === "string" ? version : null;
      } catch {
        return null;
      }
    },
    freeSpace: function () {
      return new Promise<number>(function (resolve, reject) {
        if (!api) {
          reject(new Error("The Tizen API is not available"));
          return;
        }
        api.systeminfo.getPropertyValue(
          "STORAGE",
          function (value) {
            const units = (value as { units?: StorageUnit[] }).units ?? [];
            const internal = units.filter(function (unit) {
              return unit.type === "INTERNAL";
            });
            const best = (internal.length ? internal : units).reduce(function (most, unit) {
              return Math.max(most, unit.availableCapacity ?? 0);
            }, 0);
            resolve(best);
          },
          reject
        );
      });
    },
    launchScreen: function () {
      // Tizen 3.0 builds the launch screen twice and takes one away: the app stays behind the other.
      // Tizen 8 may draw it after the app's own window and above it, and puts its Home between the
      // two: the site then opens behind Home.
      try {
        const version = api?.systeminfo.getCapability("http://tizen.org/feature/platform.version");
        const major = parseInt(String(version), 10);
        return major >= 4 && major !== 8;
      } catch {
        return false;
      }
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
