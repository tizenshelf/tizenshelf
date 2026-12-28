// SPDX-License-Identifier: GPL-3.0-only
// Development apps: modules and widgets a developer runs from a PC with `tizenshelf dev`, installed
// under an id of their own (TsDev...), opened as soon as they are there, never updated by the
// store, and removable all at once.
// DevTools per app: opted into one app at a time and open to the whole network. Only the app's end
// closes the port, so "off" ends the app, also after an hour. Tizen 3.0 ends no app: there the port
// stays until the person closes the app or removes it. After a restart of the store the TV
// may still have the port open: nothing on the TV says so.

import { codedError } from "@tizenshelf/core/dist/errors";
import { isPublicPrivilege, type CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { DEV_URL, devPackageIdFor, packDevModule } from "@tizenshelf/core/dist/dev-pack";
import { repackWgt, type RuntimeFiles } from "@tizenshelf/core/dist/packer";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { debugCommand } from "@tizenshelf/core/dist/sdb";
import { signFiles } from "@tizenshelf/core/dist/sign";
import { appIdOf, type AppsStore } from "./apps";
import { unzipWidget, type Installer, type Job, type JobResult, type StepEvent } from "./installer";

export const DEVTOOLS_MS = 60 * 60 * 1000;
const DEBUG_TIMEOUT_MS = 30000;
const ID = /^[a-z0-9][a-z0-9-]{1,34}[a-z0-9]$/;
// (Tizen 3.0 to 10 end the answer with the port, and some keep the stream open after it)
const DEBUG_DONE = /port[^\n]*\d+[^\n]*\n/i;
const PORT = /port[^0-9]*(\d{2,5})/i;
const PAGE = /^[A-Za-z0-9._~/%-]{1,200}$/;

export interface DevBody {
  id: string;
  name: string;
  version: string;
  appPath: string;
  keys: string[];
  devUrl: string;
}

/** An app that waits for its install: what it is called, and its files once there is a counter. */
interface Waiting {
  id: string;
  name: string;
  version: string;
  pack: (counter: number) => Map<string, Buffer>;
}

/** An app that runs with DevTools: where they are, and when they switch off (ISO). */
export interface DevtoolsView {
  port: number;
  until: string;
}

export interface DevAppsDeps {
  apps: AppsStore;
  installer: Pick<Installer, "installSigned">;
  identity(): SigningIdentity | null;
  runtime: () => RuntimeFiles;
  /** Ends an app if it runs; `false` when the TV left it running (Tizen 3.0 does). */
  endApp: (appId: string) => Promise<boolean>;
  launch: (appId: string) => Promise<void>;
  sdbShell(command: string, options: { timeoutMs: number; doneMarker?: RegExp }): Promise<string>;
  platformVersion(): string | null;
  /** Queues a job for the one install queue; a rejection carries a `code`. */
  submit(job: Job): Promise<void>;
  now(): Date;
  log(event: string, detail?: unknown): void;
}

export interface DevApps {
  /** Checks a request and queues the install; resolves with the app's entry id. */
  request: (body: Record<string, unknown>) => Promise<string>;
  /** The same for the bytes of a `.wgt`. */
  requestWidget: (data: Buffer) => Promise<string>;
  /** Whether the entry id is a development app with an install waiting. */
  owns(entryId: string): boolean;
  run(job: Job, report: (event: StepEvent) => void): Promise<JobResult>;
  removeAll(): Promise<void>;
  /** Starts the app with DevTools and resolves with their port, or ends it. */
  setDevtools: (entryId: string, on: boolean) => Promise<{ port?: number }>;
  /** The apps with DevTools on, by entry id. */
  devtools(): Record<string, DevtoolsView>;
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

/** A widget as it is, under a development app's id; it may use the network and public privileges. */
function readWidget(files: Map<string, Buffer>, runtime: () => RuntimeFiles): Waiting {
  const config = files.get("config.xml");
  if (!config) throw codedError("PACK_INVALID", "The widget has no config.xml");
  const read = readConfigXml(config.toString("utf8"));
  const id = "wgt-" + read.packageId.toLowerCase();
  // (cut and cleaned: the name goes into the page and the record, and is a stranger's)
  const name = read.appName.replace(/[<>"&\u0000-\u001f\u007f-\u009f]/g, "").slice(0, 40) || id;
  if (!ID.test(id)) throw codedError("PACK_INVALID", "The widget's package id is not valid");
  // Only what the repack reads of an entry.
  const entry = {
    id: "dev-" + id,
    name: "DEV " + name,
    kind: "wgt",
    source: { type: "npm", version: read.version },
    privileges: read.privileges.filter(isPublicPrivilege),
    hosts: ["*"]
  } as unknown as CatalogEntry;
  return {
    id: id,
    name: name,
    version: read.version.slice(0, 40),
    pack: function (counter) {
      return repackWgt({
        entry: entry,
        packageId: devPackageIdFor(id),
        files: files,
        counter: counter,
        runtime: runtime()
      });
    }
  };
}

export function createDevApps(deps: DevAppsDeps): DevApps {
  const waiting = new Map<string, Waiting>();
  const expiry = new Map<string, DevtoolsView>();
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
  const queue = function (body: Waiting): Promise<string> {
    const entryId = "dev-" + body.id;
    const known = deps.apps.get(entryId);
    if (known && known.dev !== true) {
      throw codedError("JOB_RUNNING", "That id belongs to another app");
    }
    waiting.set(entryId, body);
    return deps.submit({ kind: "install", entryId: entryId, reason: "user" }).then(
      function () {
        return entryId;
      },
      function (error: unknown) {
        waiting.delete(entryId);
        throw error;
      }
    );
  };
  return {
    request: function (raw) {
      return Promise.resolve().then(function () {
        const body = readDevBody(raw);
        return queue({
          id: body.id,
          name: body.name,
          version: body.version,
          pack: function (counter) {
            return packDevModule({ ...body, counter: counter, runtime: deps.runtime() });
          }
        });
      });
    },
    requestWidget: function (data) {
      return unzipWidget(data).then(function (files) {
        return queue(readWidget(files, deps.runtime));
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
      const before = deps.apps.get(job.entryId);
      // (the installer ends one that is still there)
      return deps
        .endApp(before ? appIdOf(before) : packageId + ".App")
        .then(function () {
          const identity = deps.identity();
          if (!identity) {
            throw codedError("NO_IDENTITY", "The TV has no certificate to sign apps with yet");
          }
          const counter = (before ? before.counter : 0) + 1;
          report({ step: "pack" });
          const files = body.pack(counter);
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
                  mode: "install",
                  dev: { name: body.name }
                },
                report
              );
            });
        })
        .then(
          function () {
            deps.log("dev-installed", { id: body.id });
            const record = deps.apps.get(job.entryId);
            // the developer looks at the TV: the new build opens by itself
            if (record) {
              deps.launch(appIdOf(record)).then(undefined, function (error: unknown) {
                deps.log("dev-open-failed", String(error));
              });
            }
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
            // One with a job of its own is skipped; the next press takes the rest.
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
      if (record.dev !== true) {
        return Promise.reject(codedError("BAD_REQUEST", "That is not a development app"));
      }
      const appId = appIdOf(record);
      return deps.endApp(appId).then(function (ended) {
        if (!ended) {
          // (a second `debug` for an app that runs holds sdbd for 30 s and says no port)
          const open = expiry.get(entryId);
          if (on && open) return { port: open.port };
          throw codedError("BUSY_APP_RUNNING", "The TV does not close the app");
        }
        clear(entryId);
        if (!on) return {};
        const command = debugCommand(appId, deps.platformVersion());
        return deps
          .sdbShell(command, { timeoutMs: DEBUG_TIMEOUT_MS, doneMarker: DEBUG_DONE })
          .then(function (output) {
            const port = Number(PORT.exec(output)?.[1] ?? 0);
            if (port === 0) throw codedError("DEVTOOLS_FAILED", "The TV opened no DevTools port");
            const until = new Date(deps.now().getTime() + DEVTOOLS_MS).toISOString();
            expiry.set(entryId, { port: port, until: until });
            timers.set(
              entryId,
              setTimeout(function () {
                deps.log("devtools-expired", { entry: entryId });
                deps.endApp(appId).then(
                  function (gone) {
                    // (the port of an app that is still there is still open)
                    if (gone) clear(entryId);
                  },
                  function (error: unknown) {
                    deps.log("devtools-off-failed", String(error));
                  }
                );
              }, DEVTOOLS_MS)
            );
            return { port: port };
          });
      });
    },
    devtools: function () {
      const out: Record<string, DevtoolsView> = {};
      expiry.forEach(function (view, entryId) {
        out[entryId] = view;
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
