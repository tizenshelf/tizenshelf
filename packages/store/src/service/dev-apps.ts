// SPDX-License-Identifier: GPL-3.0-only
// Development apps: modules a developer runs from a PC with `tizenshelf dev`, installed under an
// id of their own (TsDev...), never updated by the store, and removable all at once.
// DevTools per app: opted into one app at a time, open to the whole network, off after an hour
// or when the store starts again (the switch lives in memory only).

import { codedError } from "@tizenshelf/core/dist/errors";
import { DEV_URL, devPackageIdFor, packDevModule } from "@tizenshelf/core/dist/dev-pack";
import type { RuntimeFiles } from "@tizenshelf/core/dist/packer";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { debugCommand } from "@tizenshelf/core/dist/sdb";
import { signFiles } from "@tizenshelf/core/dist/sign";
import { appIdOf, type AppsStore } from "./apps";
import { type Installer, type Job, type JobResult, type StepEvent } from "./installer";

export const DEVTOOLS_MS = 60 * 60 * 1000;
const DEBUG_TIMEOUT_MS = 30000;
const ID = /^[a-z0-9][a-z0-9-]{1,34}[a-z0-9]$/;
const PAGE = /^[A-Za-z0-9._~/%-]{1,200}$/;

export interface DevBody {
  id: string;
  name: string;
  version: string;
  appPath: string;
  keys: string[];
  devUrl: string;
}

export interface DevAppsDeps {
  apps: AppsStore;
  installer: Pick<Installer, "installSigned">;
  identity(): SigningIdentity | null;
  runtime(): RuntimeFiles;
  isRunning(appId: string): Promise<boolean>;
  sdbShell(command: string, options: { timeoutMs: number }): Promise<string>;
  platformVersion(): string | null;
  /** Queues a job for the one install queue; a rejection carries a `code`. */
  submit(job: Job): Promise<void>;
  now(): Date;
  log(event: string, detail?: unknown): void;
}

export interface DevApps {
  /** Checks a request and queues the install. */
  request: (body: Record<string, unknown>) => Promise<void>;
  /** Whether the entry id is a development app with an install waiting. */
  owns(entryId: string): boolean;
  run(job: Job, report: (event: StepEvent) => void): Promise<JobResult>;
  removeAll(): Promise<void>;
  setDevtools(entryId: string, on: boolean): Promise<void>;
  /** App ids with DevTools on, and when each switches off (ISO). */
  devtools(): Record<string, string>;
  stop(): void;
}

function text(value: unknown, what: string, pattern: RegExp, max: number): string {
  if (typeof value !== "string" || value.length > max || !pattern.test(value)) {
    throw codedError("BAD_REQUEST", what + " is not valid");
  }
  return value;
}

export function readDevBody(body: Record<string, unknown>): DevBody {
  const keys = body.keys === undefined ? [] : body.keys;
  if (
    !Array.isArray(keys) ||
    keys.length > 40 ||
    !keys.every(function (key) {
      return typeof key === "string" && /^[A-Za-z0-9]{1,30}$/.test(key);
    })
  ) {
    throw codedError("BAD_REQUEST", "keys is not valid");
  }
  const devUrl = text(body.devUrl, "devUrl", DEV_URL, 30);
  return {
    id: text(body.id, "id", ID, 36),
    name: text(body.name, "name", /^[^<>"&\u0000-\u001f]{1,40}$/, 40),
    version: text(body.version, "version", /^[0-9A-Za-z.+_-]{1,40}$/, 40),
    appPath: text(body.appPath, "appPath", PAGE, 200),
    keys: keys as string[],
    devUrl: devUrl
  };
}

export function createDevApps(deps: DevAppsDeps): DevApps {
  const waiting = new Map<string, DevBody>();
  const expiry = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const clear = function (entryId: string): void {
    expiry.delete(entryId);
    const timer = timers.get(entryId);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(entryId);
  };
  const failure = function (job: Job, error: unknown): JobResult {
    const coded = error as { code?: unknown; message?: unknown };
    return {
      entryId: job.entryId,
      kind: job.kind,
      ok: false,
      code: typeof coded.code === "string" ? coded.code : "INSTALL_FAILED",
      message: typeof coded.message === "string" ? coded.message : "The install failed"
    };
  };
  return {
    request: function (raw) {
      return Promise.resolve().then(function () {
        const body = readDevBody(raw);
        const entryId = "dev-" + body.id;
        const known = deps.apps.get(entryId);
        if (known && known.dev !== true) {
          throw codedError("JOB_RUNNING", "That id belongs to another app");
        }
        waiting.set(entryId, body);
        return deps
          .submit({ kind: "install", entryId: entryId, reason: "user" })
          .then(undefined, function (error: unknown) {
            waiting.delete(entryId);
            throw error;
          });
      });
    },
    owns: function (entryId) {
      return waiting.has(entryId);
    },
    run: function (job, report) {
      const body = waiting.get(job.entryId);
      waiting.delete(job.entryId);
      if (!body)
        return Promise.resolve(failure(job, codedError("BAD_REQUEST", "Nothing to install")));
      const packageId = devPackageIdFor(body.id);
      return deps
        .isRunning(packageId + ".App")
        .then(function (busy) {
          if (busy) throw codedError("BUSY_APP_RUNNING", "Close the app first");
          const identity = deps.identity();
          if (!identity) {
            throw codedError("NO_IDENTITY", "The TV has no certificate to sign apps with yet");
          }
          const before = deps.apps.get(job.entryId);
          const counter = (before ? before.counter : 0) + 1;
          report({ step: "pack" });
          const files = packDevModule({
            id: body.id,
            name: body.name,
            version: body.version,
            appPath: body.appPath,
            keys: body.keys,
            devUrl: body.devUrl,
            counter: counter,
            runtime: deps.runtime()
          });
          report({ step: "sign" });
          return Promise.resolve()
            .then(function () {
              return signFiles(files, identity);
            })
            .then(function (signed) {
              return deps.installer.installSigned(
                {
                  entryId: job.entryId,
                  packageId: packageId,
                  version: body.version,
                  counter: counter,
                  signed: signed,
                  mode: "install"
                },
                report
              );
            });
        })
        .then(
          function () {
            const record = deps.apps.get(job.entryId);
            if (record) deps.apps.put({ ...record, dev: true, name: body.name, policy: "manual" });
            deps.log("dev-installed", { id: body.id });
            return { entryId: job.entryId, kind: job.kind, ok: true };
          },
          function (error: unknown) {
            return failure(job, error);
          }
        );
    },
    removeAll: function () {
      const jobs = deps.apps.list().filter(function (record) {
        return record.dev === true;
      });
      return jobs
        .reduce(function (chain: Promise<void>, record) {
          return chain.then(function () {
            clear(record.entryId);
            // A busy app is skipped; the next press takes the rest.
            return deps
              .submit({ kind: "remove", entryId: record.entryId, reason: "user" })
              .then(undefined, function () {
                return undefined;
              });
          });
        }, Promise.resolve())
        .then(function () {
          return undefined;
        });
    },
    setDevtools: function (entryId, on) {
      const record = deps.apps.get(entryId);
      if (!record) return Promise.reject(codedError("NOT_INSTALLED", "That app is not installed"));
      if (!on) {
        clear(entryId);
        return Promise.resolve();
      }
      const appId = appIdOf(record);
      return deps.isRunning(appId).then(function (busy) {
        if (busy) throw codedError("BUSY_APP_RUNNING", "Close the app first");
        const command = debugCommand(appId, deps.platformVersion());
        return deps.sdbShell(command, { timeoutMs: DEBUG_TIMEOUT_MS }).then(function () {
          clear(entryId);
          expiry.set(entryId, new Date(deps.now().getTime() + DEVTOOLS_MS).toISOString());
          timers.set(
            entryId,
            setTimeout(function () {
              deps.log("devtools-expired", { entry: entryId });
              clear(entryId);
            }, DEVTOOLS_MS)
          );
        });
      });
    },
    devtools: function () {
      const out: Record<string, string> = {};
      expiry.forEach(function (when, entryId) {
        out[entryId] = when;
      });
      return out;
    },
    stop: function () {
      timers.forEach(function (_timer, entryId) {
        clear(entryId);
      });
    }
  };
}
