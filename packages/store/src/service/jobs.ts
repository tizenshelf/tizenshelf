// SPDX-License-Identifier: GPL-3.0-only
// The queue and what runs each kind of job: installs, updates and removals (installer.ts), the
// store's own update (self-update.ts), undo (undo.ts), development apps (dev-apps.ts) and tried
// apps (trials.ts), which install as a catalog entry does.

import * as fs from "fs";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { RuntimeFiles } from "@tizenshelf/core/dist/packer";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { PackageResult, SdbOptions } from "@tizenshelf/core/dist/sdb";
import type { AppsStore } from "./apps";
import type { Asks } from "./asks";
import type { CatalogSync } from "./catalog-sync";
import { createDevApps, type DevApps } from "./dev-apps";
import type { IconCache } from "./icons";
import { createInstaller, type Installer, type Job, type JobResult } from "./installer";
import { createQueue, isOwn, type Queue, type QueueDeps } from "./queue";
import {
  createSelfUpdate,
  STORE_ENTRY_ID,
  type SelfUpdate,
  type UpdateResult
} from "./self-update";
import { unlinkQuietly } from "./records";
import type { SettingsStore } from "./settings";
import { readJson, writeJsonAtomic } from "./state";
import type { TizenFacade } from "./tizen-facade";
import { createTrials, type TrialEntry, type Trials } from "./trials";
import { createUndo, type Undo } from "./undo";

export interface Sdb {
  packageCommand: (command: string, options?: SdbOptions) => Promise<PackageResult>;
  sdbShell: (
    command: string,
    options: { timeoutMs: number; doneMarker?: RegExp }
  ) => Promise<string>;
}

/** The store's own version, from its own config.xml at every start, never from a shared file. */
export function readWidgetVersion(widgetDir: string): string {
  try {
    return readConfigXml(fs.readFileSync(widgetDir + "/config.xml", "utf8")).version;
  } catch {
    return "";
  }
}

export interface JobsDeps {
  dataDir: string;
  widgetDir: string;
  stageDir: string;
  /** Where the update helper leaves its result (tests). */
  resultFile?: string;
  catalog: CatalogSync;
  /** The entry of an app to try, by its id (testing.ts). */
  tried: (entryId: string) => TrialEntry | null;
  apps: AppsStore;
  settings: SettingsStore;
  icons: IconCache;
  asks: Asks;
  identity: () => SigningIdentity | null;
  runtime: () => RuntimeFiles;
  sdb: Sdb;
  tizen: Pick<TizenFacade, "runningApps" | "appInfo" | "freeSpace" | "platformVersion" | "launch">;
  /** The store's clock. */
  now: () => Date;
  /** Records an app the TV has and the store does not know, before it is installed. */
  find: (entry: CatalogEntry) => Promise<unknown>;
  /** Whether the TV's copy of an app is signed with another key than the store's own. */
  otherKey: (appId: string) => boolean;
  /** Whether the store's own page is on the screen. */
  storeInFront: () => boolean;
  /** Downloads the catalog again; it never rejects. */
  refreshCatalog: () => Promise<void>;
  /** The code with which the TV refuses every install now, or null (ready.ts). */
  refusal: () => Promise<string | null>;
  log: (event: string, detail?: unknown) => void;
}

export interface Jobs {
  /** What came of the store's own update, at its next start; null for none. */
  ownResult: () => UpdateResult | null;
  /**
   * Says why the store's own update failed, and which installs were cut off, unless the TV has the
   * app: after installer.reconcile().
   */
  tellFailures: () => void;
  queue: Queue;
  installer: Installer;
  selfUpdate: SelfUpdate;
  undo: Undo;
  devApps: DevApps;
  trials: Trials;
  /** Queues a job; its result is logged. */
  begin: (job: Job) => void;
  /** Whether the TV's sdbd is in use: a job waits or runs, or the update helper has the store's update. */
  usesTv: () => boolean;
  /** Whether a job runs now. */
  running: () => boolean;
  /**
   * One job at a time per app: a request for another kind of job on a busy app is refused, not lost.
   * So is an install or update while the TV takes none, before anything is downloaded.
   */
  submit: (job: Job) => Promise<void>;
}

const SDB_MS = 10000;
/** How often and how many times to ask whether an app has ended. */
const END_MS = 500;
const END_TRIES = 6;
/** How often a job that waits for the update helper looks whether it is done. */
const HELPER_MS = 1000;

export function createJobs(d: JobsDeps): Jobs {
  const isRunning = function (appId: string): Promise<boolean> {
    return d.tizen.runningApps().then(function (running) {
      return running.some(function (id) {
        return id === appId;
      });
    });
  };
  const ended = function (appId: string, tries: number): Promise<boolean> {
    return isRunning(appId).then(function (runs) {
      if (!runs || tries <= 0) return !runs;
      return new Promise<void>(function (resolve) {
        setTimeout(resolve, END_MS);
      }).then(function () {
        return ended(appId, tries - 1);
      });
    });
  };
  const endApp = function (appId: string): Promise<boolean> {
    return isRunning(appId).then(function (runs) {
      if (!runs) return true;
      return d.sdb.sdbShell("0 was_kill " + appId, { timeoutMs: SDB_MS }).then(function () {
        return ended(appId, END_TRIES);
      });
    });
  };
  const installedList = function (): Promise<string> {
    return d.sdb.sdbShell("0 vd_applist", { timeoutMs: SDB_MS });
  };
  const trials = createTrials({
    apps: d.apps,
    catalog: d.catalog,
    installedList: installedList,
    policy: function () {
      return d.settings.get().defaultPolicy;
    }
  });
  // The app that is installed, updated or put back, on disk while that runs: a store that finds it
  // at its start was cut off (the TV went off), and says so until that app is installed.
  const installingFile = d.dataDir + "/installing.json";
  let cutOff = readJson<string | null>(installingFile, null);
  // The same app, once the TV has said that it does not have it: what a cut install leaves of it is
  // then no app with data. (A file of its own: an older store reads the one above.)
  const absentFile = d.dataDir + "/installing-new.json";
  const absentBeforeCut = cutOff !== null && readJson<string | null>(absentFile, null) === cutOff;
  const noteAbsent = function (entryId: string): void {
    try {
      writeJsonAtomic(absentFile, entryId);
    } catch {
      // Not known then: nothing is uninstalled for it.
    }
  };
  const noteInstalling = function (entryId: string | null): void {
    unlinkQuietly(absentFile);
    try {
      writeJsonAtomic(installingFile, entryId);
    } catch {
      // A full disk: the install itself says so.
    }
  };
  const installer = createInstaller({
    installedList: installedList,
    noteAbsent: noteAbsent,
    absentBeforeCut: function (entryId) {
      return absentBeforeCut && entryId === cutOff;
    },
    icon: function (entry) {
      return d.icons.iconOf(entry);
    },
    tile: d.icons.tileOf,
    trialName: trials.nameFor,
    endApp: endApp,
    storeInFront: d.storeInFront,
    // a tried app installs from its own entry, never from the catalog's
    catalog: {
      ...d.catalog,
      installable: function (id, community) {
        return d.tried(id) ?? d.catalog.installable(id, community);
      }
    },
    apps: d.apps,
    identity: d.identity,
    runtime: d.runtime,
    sdb: d.sdb,
    isRunning: isRunning,
    appInfo: d.tizen.appInfo,
    freeSpace: d.tizen.freeSpace,
    find: d.find,
    otherKey: d.otherKey,
    stageDir: d.stageDir,
    packagesDir: d.dataDir + "/packages",
    now: d.now,
    defaultPolicy: function () {
      return d.settings.get().defaultPolicy;
    }
  });
  let own: UpdateResult | null = null;
  let handedOver = false;
  const selfUpdate = createSelfUpdate({
    catalog: d.catalog,
    identity: d.identity,
    sdb: d.sdb,
    stageDir: d.stageDir,
    helperDir: d.widgetDir + "/helper",
    ownVersion: readWidgetVersion(d.widgetDir),
    now: d.now,
    resultFile: d.resultFile,
    pendingFile: d.dataDir + "/self-update-pending.json",
    helperFile: d.dataDir + "/self-update-helper.json",
    installed: function (appId) {
      return d.tizen.appInfo(appId).then(function (info) {
        return info !== null;
      });
    },
    language: function () {
      return d.settings.get().language;
    },
    storeInFront: d.storeInFront,
    handedOver: function () {
      handedOver = true;
    },
    platformVersion: d.tizen.platformVersion,
    endHost: function () {
      process.kill(process.pid, "SIGKILL");
    },
    log: d.log
  });
  // The helper replaces the store's package: a job that starts meanwhile would be cut off.
  const helperBusy = function (): boolean {
    handedOver = handedOver && selfUpdate.underWay();
    return handedOver;
  };
  const free = function (): Promise<void> {
    if (!helperBusy()) return Promise.resolve();
    return new Promise<void>(function (resolve) {
      setTimeout(resolve, HELPER_MS).unref();
    }).then(free);
  };
  const runInstall: QueueDeps["run"] = function (job, report, cancel) {
    if (job.kind === "undo") return undo.run(job, report);
    return job.kind === "install" && devApps.owns(job.entryId)
      ? devApps.run(job, report)
      : installer.run(job, report, cancel);
  };
  const runJob: QueueDeps["run"] = function (job, report, cancel) {
    if (job.kind === "update" && job.reason !== "repack") d.asks.trying(job.entryId);
    if (job.entryId === STORE_ENTRY_ID && job.kind !== "undo") {
      return selfUpdate.run(job, report, cancel);
    }
    if (job.kind === "remove") return installer.run(job, report, cancel);
    noteInstalling(job.entryId);
    return runInstall(job, report, cancel).then(function (result) {
      if (result.ok && job.entryId === cutOff) cutOff = null;
      noteInstalling(cutOff);
      if (cutOff !== null && absentBeforeCut) noteAbsent(cutOff);
      return result;
    });
  };
  // An old catalog refuses an install. The network may be back since it was last asked for, or the
  // clock set: a person who tries again does not wait for the next refresh by the timer.
  const renewed = function (job: Job): Promise<void> {
    const needs = job.kind === "install" || job.kind === "update";
    return needs && !isOwn(job) && !d.catalog.usable() ? d.refreshCatalog() : Promise.resolve();
  };
  const queue = createQueue({
    free: free,
    run: function (job, report, cancel) {
      return renewed(job).then(function () {
        return runJob(job, report, cancel);
      });
    }
  });
  const sayCutOff = function (entryId: string): void {
    queue.fail({ kind: "install", entryId: entryId, reason: "user" }, "CUT_OFF");
  };
  queue.onChange(function (event) {
    // Nobody saw the repack, so its own failure is not shown; that the app is gone is.
    if (event.step !== "failed" || event.reason !== "repack") return;
    if (d.apps.get(event.entryId)?.cut) sayCutOff(event.entryId);
  });
  const undo = createUndo({
    apps: d.apps,
    catalog: d.catalog,
    installer: installer,
    identity: d.identity,
    isRunning: isRunning,
    endApp: endApp,
    storeInFront: d.storeInFront,
    now: d.now
  });
  const begin = function (job: Job): void {
    void queue.enqueue(job).then(function (result: JobResult) {
      d.log("job", {
        kind: job.kind,
        entry: job.entryId,
        ok: result.ok,
        code: result.code ?? null,
        why: result.message
      });
    });
  };
  const queueIt = function (job: Job): Promise<void> {
    const active = queue.active(job.entryId);
    if (active && active.reason !== "repack" && active.kind !== job.kind) {
      return Promise.reject(
        codedError("JOB_RUNNING", "Another job for that app is already waiting or running")
      );
    }
    begin(job);
    return Promise.resolve();
  };
  const submit = function (job: Job): Promise<void> {
    if (job.kind !== "install" && job.kind !== "update") return queueIt(job);
    return d.refusal().then(function (code) {
      if (code !== null) throw codedError(code, "The TV refuses the store's connection");
      return queueIt(job);
    });
  };
  const devApps = createDevApps({
    apps: d.apps,
    installer: installer,
    identity: d.identity,
    runtime: d.runtime,
    endApp: endApp,
    launch: d.tizen.launch,
    sdbShell: d.sdb.sdbShell,
    platformVersion: d.tizen.platformVersion,
    submit: submit,
    now: d.now,
    log: d.log
  });
  return {
    queue: queue,
    installer: installer,
    selfUpdate: selfUpdate,
    undo: undo,
    devApps: devApps,
    trials: trials,
    begin: begin,
    usesTv: function () {
      return helperBusy() || queue.list().length > 0;
    },
    running: function () {
      return queue.list().some(function (job) {
        return job.state === "running";
      });
    },
    submit: submit,
    ownResult: function () {
      own = selfUpdate.collectResult();
      return own;
    },
    tellFailures: function () {
      if (own?.ok === false) {
        const job: Job = { kind: "update", entryId: STORE_ENTRY_ID, reason: "user" };
        queue.fail(job, own.code ?? "INSTALL_FAILED");
      }
      own = null;
      if (cutOff !== null && d.apps.get(cutOff)?.status === "installed") {
        cutOff = null;
        noteInstalling(null);
      }
      d.apps
        .list()
        .filter(function (record) {
          return record.cut;
        })
        .map(function (record) {
          return record.entryId;
        })
        .concat(cutOff ?? [])
        .forEach(function (entryId) {
          if (!queue.active(entryId) && !(entryId in queue.failures())) sayCutOff(entryId);
        });
    }
  };
}
