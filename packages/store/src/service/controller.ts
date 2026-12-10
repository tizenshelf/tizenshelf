// SPDX-License-Identifier: GPL-3.0-only
// Puts the store service together: state files, catalog, queue, scheduler, certificate, health and the local API.

import * as crypto from "crypto";
import * as fs from "fs";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { RuntimeFiles } from "@tizenshelf/core/dist/packer";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import type { PackageResult, SdbOptions } from "@tizenshelf/core/dist/sdb";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import {
  probePort,
  startApi,
  API_PORT,
  type Policy,
  type RunningApi,
  type StoreEvent
} from "./api";
import { appIdOf, createAppsStore, type AppRecord } from "./apps";
import {
  createCatalogSync,
  entryVersion,
  MIRRORS,
  sameVersion,
  type CatalogSync,
  type CatalogView
} from "./catalog-sync";
import { createAsks } from "./asks";
import { checkHealth, type HealthRow } from "./health";
import { counterOf, packageIdFor } from "@tizenshelf/core/dist/package-id";
import { createIdentityStore, type IdentityStore } from "./identity-store";
import { createInstaller, type Job, type JobResult, type Tampered } from "./installer";
import { createClock } from "./clock";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { takeHandoff, type HandoffDeps } from "./handoff";
import { contains } from "./util";
import { createDevApps } from "./dev-apps";
import { writeNoticeFile } from "./notice-file";
import { createQueue, type Queue } from "./queue";
import { sweepStaged } from "./stage";
import { createScheduler, offeredUpdate, TICK_MS, type Scheduler } from "./scheduler";
import { createSelfUpdate, STORE_ENTRY_ID, type SelfUpdate } from "./self-update";
import { createSettings } from "./settings";
import { createStatusMirror, pruneTestStatus } from "./test-status";
import { createUndo } from "./undo";
import { PACKAGE_ID, createToken, loadToken, TOKEN_FILE } from "./private-data";
import { readSmallFile } from "@tizenshelf/runtime/build/service/files";
import { readUntrusted, writeJsonAtomic } from "./state";
import { startPhoneServer, type PhoneServer } from "./phone-server";
import { createIconCache } from "./icons";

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
  /** Starts an app by its app id. */
  launch: (appId: string) => Promise<void>;
  /** Sends a command to an app's service ("cmd" app control data), starting the service if needed. */
  command: (serviceId: string, cmd: string) => Promise<void>;
}

export interface StoreDeps {
  /** The private data folder. */
  dataDir: string;
  /** The widget's own folder (config.xml, helper/). */
  widgetDir: string;
  /** The phone page's listener: the TV's own address and port 2792 unless given; false turns it off. */
  phone?: { address?: string; port?: number } | false;
  /** How long the phone page stays open after the store page's last stream closed. */
  phoneIdleMs?: number;
  fetch: Fetch;
  tizen: TizenFacade;
  sdb: {
    packageCommand: (command: string, options?: SdbOptions) => Promise<PackageResult>;
    sdbShell: (command: string, options: { timeoutMs: number }) => Promise<string>;
  };
  runtime: () => RuntimeFiles;
  stageDir: string;
  now: () => Date;
  log(event: string, detail?: unknown): void;
  port?: number;
  mirrors?: [string, string];
  root?: object;
  sharedIdentityFile?: string;
  /** TizenBrew's module list (tests). */
  tizenbrewFile?: string;
  /** Where the update helper leaves its result (tests). */
  resultFile?: string;
  /** The update notice the packed apps read (NOTICE_FILE on the TV). */
  noticeFile: string;
  /** The first use of sdb waits this long after start (default 3 s): sdbd serves one session at a time. */
  startDelayMs?: number;
  /** Seconds between the checks that ask the TV what is installed (default 10 minutes; 0 for none). */
  checkMs?: number;
  /** When another program holds the port, try again this often (default 30 s; 0 never). */
  portRetryMs?: number;
  /** Called with the store when it only started after a retry. */
  onLate?: (store: RunningStore) => void;
  /** Test seam: replaces the handoff's network calls, window and address rule. */
  handoffDeps?: Partial<HandoffDeps>;
  /** 0 turns the timers off (tests). */
  tickMs?: number;
  refreshMs?: number;
  /** The waits before the next tries of a failed refresh (default 1, 5, 15 and 60 minutes). */
  refreshRetryMs?: number[];
}

export interface RunningStore {
  api: RunningApi;
  queue: Queue;
  catalog: CatalogSync;
  identity: IdentityStore;
  scheduler: Scheduler;
  selfUpdate: SelfUpdate;
  /** Everything /state shows. */
  state(): unknown;
  /** Looks for the installer's handoff again (the page started the service); does nothing while one is under way. */
  checkHandoff(): void;
  /** An app asks whether there are updates: refreshes a catalog older than a quarter of an hour. */
  look(): void;
  /** Whether the store's own page was open since the start. */
  pageSeen(): boolean;
  /** Whether a job waits or runs. */
  busy(): boolean;
  stop(): void;
}

const TIZENBREW_FILE = "/home/owner/share/tizenbrewConfig.json";
const DEV_WINDOW_MS = 10 * 60 * 1000;
const MODULE_SOURCE =
  /^(npm\/[A-Za-z0-9@._/-]{1,100}|gh\/[A-Za-z0-9._-]{1,40}\/[A-Za-z0-9._-]{1,100})$/;

/**
 * TizenBrew's config is read as untrusted input (any app can write the shared folder): `modules`
 * is a list of "npm/<name>" or "gh/<owner>/<repo>"; `autoLaunchModules` names the ones it starts.
 * The shape is taken from TizenBrew's docs, not checked against a real TV's file.
 */
function readTizenbrew(file: string): unknown {
  const raw = readUntrusted(file, 256 * 1024);
  if (raw === null) return null;
  let data: { modules?: unknown; autoLaunchModules?: unknown };
  try {
    data = JSON.parse(raw.toString("utf8")) as typeof data;
  } catch {
    return null;
  }
  const names = (value: unknown): string[] =>
    Array.isArray(value)
      ? (value as unknown[]).filter(function (item): item is string {
          return typeof item === "string" && MODULE_SOURCE.test(item);
        })
      : [];
  const auto = names(data.autoLaunchModules);
  return {
    modules: names(data.modules)
      .slice(0, 100)
      .map(function (source) {
        return {
          id: source,
          name: source.slice(source.lastIndexOf("/") + 1),
          source: source,
          autolaunch: contains(auto, source)
        };
      })
  };
}

const CHECK_MS = 10 * 60 * 1000;
const START_DELAY_MS = 3000;
const PHONE_IDLE_MS = 60 * 1000;
const PORT_RETRY_MS = 30000;
declare const TIZENSHELF_RELEASE_BUILD: boolean | undefined;

const REFRESH_MS = 6 * 60 * 60 * 1000;
// The service outlives the page: a page opened later than this after the last download asks again,
// so a reopened store never shows a catalog hours old as the current one.
const OPEN_REFRESH_MS = 15 * 60 * 1000;
// A failed refresh (no network yet, a TV that has no time yet) is tried again soon, not in 6 hours.
const REFRESH_RETRY_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];
const DAY_MS = 24 * 60 * 60 * 1000;
const STAGED_MAX_AGE_MS = 60 * 60 * 1000;

/** Whether widget version `a` (x.y.z, parts below 1000) is lower than `b`; unreadable is not. */
function olderWidget(a: string, b: string): boolean {
  // Not localeCompare: Node 4 on older TVs has no numeric collation.
  const value = function (version: string): number {
    return version.split(".").reduce(function (total, part) {
      return total * 1000 + Number(part);
    }, 0);
  };
  return value(a) < value(b);
}

/** Starts the service: the API first, so a second start of the service finds the port taken and does nothing. */
export function startStore(deps: StoreDeps): Promise<RunningStore | null> {
  const listeners: ((event: StoreEvent) => void)[] = [];
  const emit = function (event: StoreEvent): void {
    listeners.slice().forEach(function (listener) {
      listener(event);
    });
  };
  const dir = deps.dataDir;
  // Expiries and windows never see a clock set back.
  const now = createClock(dir + "/clock.json", deps.now);
  const settings = createSettings(dir + "/settings.json");
  const apps = createAppsStore(dir + "/apps.json");
  const identity = createIdentityStore({
    dir: dir,
    sharedFile: deps.sharedIdentityFile,
    ownAuthorCert: function () {
      try {
        const xml = fs.readFileSync(deps.widgetDir + "/author-signature.xml", "utf8");
        const match = /<X509Certificate>([^<]+)<\/X509Certificate>/.exec(xml);
        return match ? fromString(match[1].replace(/\s+/g, ""), "base64") : null;
      } catch {
        return null;
      }
    }
  });
  // The store's own version, from its own config.xml at every start, never from a shared file.
  let widget = "";
  try {
    widget = readConfigXml(fs.readFileSync(deps.widgetDir + "/config.xml", "utf8")).version;
  } catch {
    widget = "";
  }
  const catalog = createCatalogSync({
    version: widget,
    mirrors: deps.mirrors ?? MIRRORS,
    fetch: deps.fetch,
    stateDir: dir + "/catalog",
    // The real clock: a time that was once ahead must not keep the signed metadata "expired" for good.
    now: deps.now,
    storeNow: now,
    // A store time a signed timestamp shows to be far ahead (a real clock once set forward) heals.
    verified: function (timestampExpires) {
      now.heal(timestampExpires);
    },
    earlyGroup: function () {
      return settings.get().earlyGroup;
    },
    root: deps.root
  });
  const icons = createIconCache({ dir: dir + "/icons", fetch: deps.fetch });
  const isRunning = function (appId: string): Promise<boolean> {
    return deps.tizen.runningApps().then(function (running) {
      return running.some(function (id) {
        return id === appId;
      });
    });
  };
  // Every app the store can show: the offered entries and the community rows.
  const shown = function (): CatalogEntry[] {
    const view = catalog.current();
    return view ? view.entries.concat(view.community) : [];
  };
  const installer = createInstaller({
    icon: function (entry) {
      return icons.iconOf(entry);
    },
    catalog: catalog,
    apps: apps,
    identity: function () {
      return identity.loadIdentity();
    },
    runtime: deps.runtime,
    sdb: deps.sdb,
    isRunning: isRunning,
    appInfo: deps.tizen.appInfo,
    freeSpace: deps.tizen.freeSpace,
    stageDir: deps.stageDir,
    packagesDir: dir + "/packages",
    now: now,
    defaultPolicy: function () {
      return settings.get().defaultPolicy;
    }
  });
  const selfUpdate = createSelfUpdate({
    catalog: catalog,
    identity: function () {
      return identity.loadIdentity();
    },
    sdb: deps.sdb,
    stageDir: deps.stageDir,
    helperDir: deps.widgetDir + "/helper",
    now: now,
    resultFile: deps.resultFile,
    pendingFile: dir + "/self-update-pending.json",
    helperFile: dir + "/self-update-helper.json",
    installed: function (appId) {
      return deps.tizen.appInfo(appId).then(function (info) {
        return info !== null;
      });
    },
    language: function () {
      return settings.get().language;
    },
    log: function (event, detail) {
      deps.log(event, detail);
    }
  });
  const asks = createAsks({
    file: dir + "/asks.json",
    noticeFile: deps.noticeFile,
    catalog: catalog,
    // The real clock: the one a signed catalog must be valid by.
    now: deps.now,
    signedUntil: now.signedUntil
  });
  const queue: Queue = createQueue({
    run: function (job, report) {
      if (job.kind === "update") asks.trying(job.entryId);
      if (job.kind === "undo") return undo.run(job, report);
      if (job.kind === "install" && devApps.owns(job.entryId)) return devApps.run(job, report);
      if (job.entryId === STORE_ENTRY_ID) return selfUpdate.run(job, report);
      return installer.run(job, report);
    }
  });
  const undo = createUndo({
    apps: apps,
    catalog: catalog,
    installer: installer,
    identity: function () {
      return identity.loadIdentity();
    },
    isRunning: isRunning,
    now: now
  });
  const devApps = createDevApps({
    apps: apps,
    installer: installer,
    identity: function () {
      return identity.loadIdentity();
    },
    runtime: deps.runtime,
    isRunning: isRunning,
    sdbShell: deps.sdb.sdbShell,
    submit: function (job) {
      return submit(job);
    },
    now: now,
    log: function (event, detail) {
      deps.log(event, detail);
    }
  });
  const mirror = createStatusMirror(PACKAGE_ID, now);
  let lastHealth: HealthRow[] | null = null;
  // What the service saw itself and the health check shows beside the TV's own rows.
  const tampered = new Map<string, Tampered>();
  const repairs = new Map<string, number>();
  const notes: Record<string, HealthRow | undefined> = {};
  // Development apps load code from a computer: one installs only while someone opened For
  // developers on the TV in the last few minutes, never because a guest's phone paired once.
  let devOpenUntil = 0;
  /** Why the catalog withdrew the version an app runs, or null (never for a development app). */
  const withdrawn = function (record: AppRecord): string | null {
    return record.dev === true || record.status !== "installed"
      ? null
      : catalog.withdrawn(record.entryId, record.version);
  };
  /** An app as a person knows it: its catalog name, else the id. */
  const nameOf = function (entryId: string): string {
    const entry = catalog.knownEntry(entryId);
    return entry ? entry.name : entryId;
  };
  const extraRows = function (): HealthRow[] {
    const rows: HealthRow[] = [];
    const named: string[] = [];
    apps.list().forEach(function (record) {
      if (withdrawn(record) !== null) named.push(nameOf(record.entryId) + " " + record.version);
    });
    if (named.length) {
      rows.push({
        id: "withdrawn",
        ok: false,
        code: "withdrawn",
        args: { apps: named.join(", ") }
      });
    }
    if (tampered.size) {
      const named: string[] = [];
      tampered.forEach(function (_item, entryId) {
        named.push(nameOf(entryId));
      });
      rows.push({
        id: "tampered",
        ok: false,
        code: "tampered",
        args: { apps: named.join(", ") }
      });
    }
    (["handoff", "downgrade", "self-update"] as const).forEach(function (id) {
      const note = notes[id];
      if (note) rows.push(note);
    });
    return rows;
  };
  const health = function (): Promise<HealthRow[]> {
    return checkHealth({
      sdbShell: deps.sdb.sdbShell,
      freeSpace: deps.tizen.freeSpace,
      identity: identity.status,
      catalog: catalog,
      now: now,
      extra: extraRows
    }).then(function (rows) {
      lastHealth = rows;
      return rows;
    });
  };

  // Every refusal is a coded error from the checks below or the identity store.
  const refuse = function (error: Error): Promise<never> {
    return Promise.reject(error);
  };
  const begin = function (job: Job): void {
    void queue.enqueue(job).then(function (result: JobResult) {
      deps.log("job", {
        kind: job.kind,
        entry: job.entryId,
        ok: result.ok,
        code: result.code ?? null
      });
    });
  };
  /** One job at a time per app: a request for another kind of job on a busy app is refused, not lost. */
  const submit = function (job: Job): Promise<void> {
    const active = queue.active(job.entryId);
    if (active && active.kind !== job.kind) {
      return refuse(
        codedError("JOB_RUNNING", "Another job for that app is already waiting or running")
      );
    }
    begin(job);
    return Promise.resolve();
  };
  /** Unreviewed (community) apps stay off the phone, which shows no warning, while the switch is off. */
  const hidden = function (entry: { badge?: string } | null | undefined): boolean {
    return entry?.badge === "community" && !settings.get().unreviewed;
  };
  const known = function (entryId: string, community?: boolean): void {
    const allowed = catalog.installable(entryId, community === true && settings.get().unreviewed);
    if (!allowed) {
      throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
    }
  };
  const installed = function (entryId: string): AppRecord {
    const record = apps.get(entryId);
    if (!record) throw codedError("NOT_INSTALLED", "That app is not installed");
    return record;
  };
  const notRunning = function (record: AppRecord): Promise<void> {
    return deps.tizen.runningApps().then(function (running) {
      if (
        running.some(function (id) {
          return id === appIdOf(record);
        })
      ) {
        throw codedError("BUSY_APP_RUNNING", "Close the app first");
      }
    });
  };

  const actions = {
    install: function (entryId: string, reason: Job["reason"] = "user"): Promise<void> {
      try {
        // (on the TV the page warns before a listed community app is installed)
        known(entryId, true);
        if (reason === "phone" && hidden(catalog.entry(entryId))) {
          throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
        }
        if (apps.get(entryId)) throw codedError("JOB_RUNNING", "That app is already installed");
      } catch (error) {
        return refuse(error as Error);
      }
      return submit({ kind: "install", entryId: entryId, reason: reason });
    },
    update: function (entryId: string): Promise<void> {
      try {
        known(entryId);
        installed(entryId);
      } catch (error) {
        return refuse(error as Error);
      }
      // The store's own page is what runs when it updates itself, and the helper exists for that.
      if (entryId === STORE_ENTRY_ID) {
        return submit({ kind: "update", entryId: entryId, reason: "user" });
      }
      return notRunning(installed(entryId)).then(function () {
        return submit({ kind: "update", entryId: entryId, reason: "user" });
      });
    },
    updateAll: function (): Promise<void> {
      // The store's own update goes last: it stops the service, so the others are queued first.
      apps
        .list()
        .filter(function (record) {
          return offeredUpdate(record, catalog) !== null;
        })
        .sort(function (a, b) {
          return Number(a.entryId === STORE_ENTRY_ID) - Number(b.entryId === STORE_ENTRY_ID);
        })
        .forEach(function (record) {
          begin({ kind: "update", entryId: record.entryId, reason: "user" });
        });
      return Promise.resolve();
    },
    asked: function (entryId: string): Promise<void> {
      asks.asked(entryId);
      tellApps();
      return Promise.resolve();
    },
    undo: function (entryId: string): Promise<void> {
      try {
        undo.check(entryId);
      } catch (error) {
        return refuse(error as Error);
      }
      return submit({ kind: "undo", entryId: entryId, reason: "user" });
    },
    remove: function (entryId: string): Promise<void> {
      let record: AppRecord;
      try {
        record = installed(entryId);
      } catch (error) {
        return refuse(error as Error);
      }
      return notRunning(record).then(function () {
        return submit({ kind: "remove", entryId: entryId, reason: "user" });
      });
    },
    setPolicy: function (entryId: string, policy: Policy): Promise<void> {
      try {
        apps.put({ ...installed(entryId), policy: policy });
      } catch (error) {
        return refuse(error as Error);
      }
      return Promise.resolve();
    },
    setSettings: function (patch: Record<string, unknown>): Promise<void> {
      try {
        settings.patch(patch);
      } catch (error) {
        return refuse(error as Error);
      }
      return Promise.resolve();
    },
    refreshCatalog: function (): Promise<void> {
      return catalog.refresh().then(catalogRefreshed);
    },
    health: health,
    open: function (entryId: string): Promise<void> {
      let record: AppRecord;
      try {
        record = installed(entryId);
      } catch (error) {
        return refuse(error as Error);
      }
      // A site mod that runs through DevTools: its service starts the app with DevTools at once, so
      // the TV does not show the app's start page, close it and start it again.
      const entry = catalog.knownEntry(record.entryId);
      if (entry?.kind === "tizenbrew-mods" && entry.debugStart)
        return deps.tizen.command(record.packageId + ".Svc", "relaunch-debug");
      return deps.tizen.launch(appIdOf(record));
    },
    certBackup: function (): Promise<{ passphrase: string }> {
      if (!phone) return refuse(codedError("NOT_AVAILABLE", "The phone page is off"));
      if (!phone.paired) return refuse(codedError("NOT_AVAILABLE", "Pair a phone first"));
      const bytes = crypto.randomBytes(8).toString("hex");
      const passphrase = bytes.replace(/(.{4})(?=.)/g, "$1-");
      try {
        phone.armBackup(identity.exportBackup(passphrase));
      } catch (error) {
        return refuse(error as Error);
      }
      return Promise.resolve({ passphrase: passphrase });
    },
    certLock: function (pin: string): Promise<void> {
      try {
        identity.setPin(pin);
      } catch (error) {
        return refuse(error as Error);
      }
      return Promise.resolve();
    },
    certUnlock: function (pin: string): Promise<void> {
      try {
        identity.unlock(pin);
      } catch (error) {
        return refuse(error as Error);
      }
      return Promise.resolve();
    },
    certRemoveShared: function (): Promise<{ removed: boolean }> {
      return Promise.resolve({ removed: identity.removeSharedCopy() });
    },
    tizenbrew: function (): Promise<unknown> {
      return Promise.resolve(readTizenbrew(deps.tizenbrewFile ?? TIZENBREW_FILE));
    },
    devInstall: function (body: Record<string, unknown>) {
      return devApps.request(body);
    },
    devRemoveAll: function () {
      return devApps.removeAll();
    },
    devWindow: function (): Promise<void> {
      devOpenUntil = now().getTime() + DEV_WINDOW_MS;
      return Promise.resolve();
    },
    setDevtools: function (entryId: string, on: boolean) {
      return devApps.setDevtools(entryId, on);
    }
  };

  let phone: PhoneServer | null = null;
  // How many page event streams are open, and what to do when the first opens or the last closes.
  let pageStreams = 0;
  // Set once the API listens, before it can handle any request.
  let pageOpened!: () => void;
  let pageClosed!: () => void;
  const subscribe = function (listener: (event: StoreEvent) => void): () => void {
    listeners.push(listener);
    return function () {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    };
  };

  const listed = function (entryId: string): boolean {
    return (
      entryId === STORE_ENTRY_ID ||
      !!catalog.knownEntry(entryId) ||
      !!catalog.installable(entryId, true)
    );
  };
  /**
   * Apps the store installed before it was removed and installed again: on the TV under the store's
   * package id, without a record. Which version they are nobody knows, so the record claims none.
   */
  const findApps = function (): void {
    const wanted = shown().filter(function (entry) {
      return entry.id !== STORE_ENTRY_ID && !apps.get(entry.id);
    });
    if (!wanted.length) return;
    const look = function (entry: CatalogEntry, list: { id: string; packageId?: string }[]) {
      const packageId = packageIdFor(entry.id);
      const own = list.find(function (app) {
        // the store's own services beside the app, should the TV list them with a tile
        return app.packageId === packageId && !/\.(Svc|TsNotice)$/.test(app.id);
      });
      if (!own) return Promise.resolve();
      // Asked again, for this app alone: the list may be older than a removal that just finished.
      return deps.tizen.appInfo(own.id).then(function (info) {
        const counter = counterOf(info?.version ?? "");
        if (counter === null || apps.get(entry.id) || queue.active(entry.id)) return;
        apps.put({
          entryId: entry.id,
          packageId: packageId,
          appId: own.id,
          version: "",
          counter: counter,
          status: "installed",
          policy: entry.badge === "community" ? "ask" : settings.get().defaultPolicy,
          installedAt: now().toISOString()
        });
        deps.log("app-found", entry.id);
        emit({ type: "catalog", data: { found: true } });
      });
    };
    deps.tizen
      .installedApps()
      .then(function (list) {
        return Promise.all(
          wanted.map(function (entry) {
            return look(entry, list);
          })
        );
      })
      .then(undefined, function (error: unknown) {
        deps.log("find-apps-failed", String(error));
      });
  };
  // When the catalog was last refreshed, by the TV's own clock: the apps compare it with theirs.
  let refreshedAt = Date.parse(catalog.current()?.fetchedAt ?? "") || 0;
  // What the installed apps are told (the notice file), once the scheduler keeps it.
  let tellApps = function (): void {
    // not yet: the scheduler writes it as it starts
  };
  // What the page last heard of the catalog, but for the time of the refresh.
  let lastView = "";
  // The page hears of a refresh that changed what it shows, and again once new icons are kept.
  // A refresh that found nothing new costs it no new state.
  const catalogRefreshed = function (view: CatalogView): void {
    const data = { fetchedAt: view.fetchedAt, stale: view.stale };
    const seen = JSON.stringify({ ...view, fetchedAt: "" });
    const changed = seen !== lastView;
    lastView = seen;
    if (changed) emit({ type: "catalog", data: data });
    if (!view.stale) refreshedAt = deps.now().getTime();
    tellApps();
    findApps();
    // each picture as soon as it is kept (the page reads the state once for a burst of them),
    // and at the end, for the icons given up
    const tell = function (): void {
      emit({ type: "catalog", data: data });
    };
    void icons.sync(shown(), tell).then(function () {
      if (changed) tell();
    });
  };
  // True while the first download of a session runs with no saved catalog: the page keeps its
  // splash instead of showing "no apps" for the moment before the catalog arrives.
  let firstRefresh = false;
  const state = function (): unknown {
    const view = catalog.current();
    return {
      catalogLoading: !view && firstRefresh,
      phone: phone?.url ? { url: phone.url, code: phone.code, paired: phone.paired } : null,
      apps: apps.list().map(function (record) {
        const next = offeredUpdate(record, catalog);
        return {
          ...record,
          updateVersion: next ? entryVersion(next) : null,
          // Set when the page is to ask about it.
          ask: next && !queue.active(record.entryId) ? asks.ask(record, next) : null,
          // Gone from the catalog and the community list (the saved copies, switch or not).
          unlisted: !!view && record.dev !== true && !listed(record.entryId),
          // The catalog withdrew the version installed: why, or null.
          withdrawn: withdrawn(record)
        };
      }),
      queue: queue.list(),
      // The last failure per app, until it is tried again: also for a page that was not listening.
      failures: queue.failures(),
      devtools: devApps.devtools(),
      catalog: view
        ? {
            entries: view.entries,
            fetchedAt: view.fetchedAt,
            version: view.version,
            expires: view.expires,
            stale: view.stale,
            community: settings.get().unreviewed ? view.community : [],
            // while they are off, only for Search to say how many more would match
            hidden: settings.get().unreviewed ? [] : view.community
          }
        : null,
      icons: icons.kept(shown()),
      screenshots: icons.screenshots(shown()),
      made: icons.made(),
      settings: settings.get(),
      // Built from a release tag: anything else is a test build, and Settings says so.
      release: typeof TIZENSHELF_RELEASE_BUILD !== "undefined" && TIZENSHELF_RELEASE_BUILD,
      certificate: identity.status(),
      health: lastHealth
        ? {
            ok: lastHealth.every(function (row) {
              return row.ok;
            }),
            problems: lastHealth.filter(function (row) {
              return !row.ok;
            }).length,
            // the TV takes the store's own connection (both rows that probe it are fine)
            tv: !lastHealth.some(function (row) {
              return (row.id === "developer-mode" || row.id === "install-service") && !row.ok;
            })
          }
        : null
    };
  };

  const api = startApi({
    port: deps.port ?? API_PORT,
    token: function () {
      return loadToken(dir);
    },
    state: state,
    icon: function (sha256) {
      return icons.read(sha256);
    },
    keepMade: function (name, data) {
      return icons.keepMade(name, data);
    },
    // The page's own stream: the phone page listens only while the store is open.
    subscribe: function (listener) {
      pageStreams += 1;
      pageOpened();
      const unsubscribe = subscribe(listener);
      let gone = false;
      return function () {
        if (gone) return;
        gone = true;
        unsubscribe();
        pageStreams -= 1;
        pageClosed();
      };
    },
    actions: actions
  });

  const startFailed = function (error: unknown): Promise<RunningStore | null> {
    const code = (error as { code?: unknown }).code;
    // Listening fails with an errno code (EADDRINUSE, EACCES, ...) or Node's own ERR_ code.
    deps.log("api-not-started", String(code));
    if (code !== "EADDRINUSE") return Promise.resolve(null);
    // The port is taken. A twin of this service can prove it holds the token; anything else is
    // another program sitting on the store's port, which the page must not talk to.
    const port = deps.port ?? API_PORT;
    const token = readSmallFile(dir + "/" + TOKEN_FILE);
    return (token === null ? Promise.resolve(false) : probePort(port, token.trim())).then(
      function (twin) {
        if (twin) return null;
        deps.log("port-held-by-other");
        mirror("port", { held: true });
        try {
          writeJsonAtomic(dir + "/port-problem.json", { at: now().toISOString() });
        } catch {
          // The log and the status mirror have it.
        }
        const retry = deps.portRetryMs ?? PORT_RETRY_MS;
        if (retry > 0) {
          setTimeout(function () {
            void startStore(deps).then(function (late) {
              if (late && deps.onLate) deps.onLate(late);
            });
          }, retry);
        }
        return null;
      }
    );
  };

  // Undoes what a start did so far: a start that fails after it took the port must not leave the
  // port answering for a store that never started, or every later start finds it "running".
  let halt = function (): void {
    api.close();
  };
  const ready = function (): Promise<RunningStore> {
    // This instance owns the port: now the token of this start.
    createToken(dir);
    // The status logs test builds leave in the shared folder are the store's to clear.
    pruneTestStatus(now());
    try {
      fs.unlinkSync(dir + "/port-problem.json");
    } catch {
      // There was none.
    }
    let stopped = false;
    const timers: ReturnType<typeof setInterval>[] = [];
    const later = function (fn: () => void, ms: number): void {
      timers.push(setTimeout(fn, ms));
    };
    halt = function () {
      stopped = true;
      timers.forEach(function (timer) {
        clearInterval(timer);
        clearTimeout(timer);
      });
      api.close();
      if (phone) phone.close();
    };

    const checkTampered = function (): void {
      installer.findTampered().then(
        function (found) {
          tampered.clear();
          found.forEach(function (item) {
            tampered.set(item.entryId, item);
            const attempts = repairs.get(item.entryId) ?? 0;
            deps.log("tampered", {
              entry: item.entryId,
              found: item.found,
              expected: item.expected
            });
            mirror("tampered", { entry: item.entryId });
            // Put the recorded version back, a few times at most: a TV that refuses stays flagged.
            if (attempts < 3 && !queue.active(item.entryId)) {
              repairs.set(item.entryId, attempts + 1);
              begin({ kind: "repair", entryId: item.entryId, reason: "repair" });
            }
          });
          if (!found.length) repairs.clear();
        },
        function (error: unknown) {
          deps.log("tamper-check-failed", String(error));
        }
      );
    };
    // Each step of the running job once, with the ms since its first: the log times every job.
    let lastStep = "";
    let firstAt = 0;
    queue.onChange(function (event) {
      if (event.step !== "queued" && event.step !== lastStep) {
        const at = Date.now();
        if (lastStep === "") firstAt = at;
        deps.log("job-step", event.step + " " + String(at - firstAt));
        lastStep = event.step === "done" || event.step === "failed" ? "" : event.step;
      }
      emit({ type: "queue", data: event });
      mirror("job", {
        step: event.step,
        entry: event.entryId,
        kind: event.kind,
        code: "code" in event ? event.code : null
      });
      if (event.step === "done" || event.step === "failed") {
        tellApps();
        checkTampered();
      }
      // What a refused install met on the TV.
      if (event.step === "failed") findApps();
    });
    mirror("start", { api: true });
    const openPhone = function (): PhoneServer | null {
      return deps.phone === false
        ? null
        : startPhoneServer({
            address: deps.phone ? deps.phone.address : undefined,
            port: deps.phone ? deps.phone.port : undefined,
            widgetDir: deps.widgetDir,
            // The store's clock: a real clock set back must not keep a pairing code alive.
            now: function () {
              return now().getTime();
            },
            state: function () {
              const full = state() as { catalog: { entries: { badge?: string }[] } | null };
              if (!full.catalog) return full;
              return {
                ...full,
                catalog: {
                  ...full.catalog,
                  entries: full.catalog.entries.filter(function (entry) {
                    return !hidden(entry);
                  })
                }
              };
            },
            subscribe: subscribe,
            icon: function (sha256) {
              return icons.read(sha256);
            },
            install: function (entryId) {
              return actions.install(entryId, "phone");
            },
            devInstall: function (body) {
              return devApps.request(body);
            },
            devAllowed: function () {
              return now().getTime() < devOpenUntil;
            },
            log: function (event, detail) {
              deps.log(event, detail);
            }
          });
    };
    phone = openPhone();
    // Closed (with its pairings) a minute after the store page's last stream is gone, opened again
    // with a new address and code when the page comes back: the service outlives the page.
    let idle: ReturnType<typeof setTimeout> | null = null;
    const idleMs = deps.phoneIdleMs ?? PHONE_IDLE_MS;
    // Only called with no idle timer pending: at start, and when the last page stream closes.
    const armIdle = function (): void {
      idle = setTimeout(function () {
        idle = null;
        if (phone) phone.close();
        phone = null;
      }, idleMs);
      timers.push(idle);
    };
    let pageSeen = false;
    const refreshOld = function (): void {
      const view = catalog.current();
      const age = view ? now().getTime() - Date.parse(view.fetchedAt) : 0;
      if (refreshMs > 0 && age >= OPEN_REFRESH_MS) void refresh();
    };
    pageOpened = function () {
      if (idle) clearTimeout(idle);
      idle = null;
      pageSeen = true;
      refreshOld();
      if (!phone && !stopped) {
        phone = openPhone();
        emit({ type: "catalog", data: { phone: true } });
      }
    };
    pageClosed = function () {
      if (pageStreams === 0 && !stopped) armIdle();
    };
    if (pageStreams === 0) armIdle();

    // The store's own record, so the store is updated like any other app: its version (`widget`)
    // mapped to the catalog's name for it.
    const outcome = selfUpdate.collectResult();
    if (outcome) {
      deps.log("self-update-result", { ok: outcome.ok, code: outcome.code });
      mirror("self-update", { ok: outcome.ok, code: outcome.code });
      if (!outcome.ok) {
        notes["self-update"] = {
          id: "self-update",
          ok: false,
          code: "self-update",
          args: { version: outcome.version, why: outcome.code ?? "INSTALL_FAILED" },
          fix: "update-store"
        };
      }
    }
    const known = apps.get(STORE_ENTRY_ID);
    if (widget && !known) {
      // The store is updated by the person asking ("ask"), never from quiet hours over a film.
      apps.put({
        entryId: STORE_ENTRY_ID,
        packageId: PACKAGE_ID,
        version: widget,
        widget: widget,
        counter: 0,
        status: "installed",
        policy: "ask",
        installedAt: now().toISOString()
      });
    } else if (known?.widget && widget && olderWidget(widget, known.widget)) {
      // Something put an older, signed copy of the store back over sdbd. The record's version
      // becomes what runs, so the newer one is offered again; its widget stays the high-water
      // mark, so this fires until the update lands, and the health check says so.
      deps.log("store-downgraded", { found: widget, expected: known.widget });
      apps.put({ ...known, version: widget });
      notes.downgrade = {
        id: "downgrade",
        ok: false,
        code: "downgrade",
        args: { found: widget, expected: known.widget },
        fix: "update-store"
      };
    } else if (widget && known && known.widget !== widget) {
      const entry = catalog.knownEntry(STORE_ENTRY_ID);
      let version = widget;
      if (outcome?.ok === true && sameVersion(outcome.version, widget))
        version = outcome.entryVersion;
      else if (entry && sameVersion(entryVersion(entry), widget)) version = entryVersion(entry);
      apps.put({ ...known, version: version, widget: widget });
    }

    const tidy = function (): void {
      installer.purgeKept();
      // Staged packages an install or update left when it was cut short (the real clock: an hour).
      sweepStaged(deps.stageDir, deps.now().getTime(), STAGED_MAX_AGE_MS);
    };
    tidy();
    timers.push(setInterval(tidy, DAY_MS));
    const refreshMs = deps.refreshMs ?? REFRESH_MS;
    const retryMs = deps.refreshRetryMs ?? REFRESH_RETRY_MS;
    let retries = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    // After a refresh: a failed one (a stale view is the last good copy) is tried again shortly,
    // waiting longer each time, until one succeeds; the 6-hour interval goes on meanwhile.
    const settle = function (ok: boolean): void {
      if (retry) clearTimeout(retry);
      retry = null;
      if (ok) {
        retries = 0;
        return;
      }
      if (stopped) return;
      const wait = retryMs[Math.min(retries, retryMs.length - 1)];
      retries += 1;
      retry = setTimeout(function () {
        retry = null;
        void refresh();
      }, wait);
      timers.push(retry);
    };
    const refresh = function (): Promise<void> {
      return catalog.refresh().then(
        function (view) {
          catalogRefreshed(view);
          settle(!view.stale);
        },
        function (error: unknown) {
          deps.log("catalog-refresh-failed", String((error as { code?: unknown }).code ?? error));
          settle(false);
        }
      );
    };
    if (refreshMs > 0) {
      firstRefresh = true;
      void refresh().then(function () {
        firstRefresh = false;
        // A failed first download sends no catalog event: this one tells the page to stop waiting.
        emit({ type: "catalog", data: { settled: true } });
      });
      timers.push(
        setInterval(function () {
          void refresh();
        }, refreshMs)
      );
    }

    // The certificate: the installer's handoff (files only, no sdb). The look repeats whenever the page starts the service (`checkHandoff`), so a retry of the installer finds it.
    let looking = false;
    const lookForHandoff = function (): void {
      if (looking || stopped || identity.status().present) return;
      looking = true;
      void takeHandoff({
        ...deps.handoffDeps,
        dir: deps.stageDir,
        identity: identity,
        cancelled: function () {
          return stopped;
        }
      }).then(function (result) {
        looking = false;
        deps.log("handoff", { state: result.state, code: result.code ?? null });
        mirror("handoff", { state: result.state, code: result.code ?? null });
        if (result.state === "failed" || result.ackFailed) {
          notes.handoff = {
            id: "handoff",
            ok: false,
            code: "handoff",
            // a failed or unacknowledged handoff always says why
            args: { why: String(result.message) }
          };
        } else {
          // A later handoff that worked answers the earlier failure.
          delete notes.handoff;
        }
      });
    };
    lookForHandoff();

    const startDelay = deps.startDelayMs ?? START_DELAY_MS;
    const checkMs = deps.checkMs ?? CHECK_MS;
    const check = function (): void {
      installer.reconcile().then(checkTampered, function (error: unknown) {
        deps.log("reconcile-failed", String(error));
      });
    };
    // Installs the TV never confirmed are settled before the scheduler may start new ones.
    return installer
      .reconcile()
      .then(
        function () {
          return undefined;
        },
        function (error: unknown) {
          deps.log("reconcile-failed", String(error));
        }
      )
      .then(function () {
        const scheduler = createScheduler({
          apps: apps,
          catalog: catalog,
          settings: settings.get,
          runningApps: deps.tizen.runningApps,
          wasAsked: asks.wasAsked,
          enqueue: queue.enqueue,
          writeNotice: function (list) {
            const written = writeNoticeFile(list, deps.noticeFile, {
              checkedAt: refreshedAt,
              language: settings.get().language
            });
            emit({ type: "notice", data: { apps: list.length, written: written } });
          },
          noticeStamp: function () {
            return String(refreshedAt) + settings.get().language;
          },
          localNow: deps.tizen.localNow,
          intervalMs: deps.tickMs ?? TICK_MS
        });
        tellApps = function () {
          scheduler.notice();
        };
        // sdbd serves one session at a time and the TV is busy right after the service starts.
        later(function () {
          void health();
          checkTampered();
          findApps();
          // What an abandoned update of the store left (an update under way has a fresh plan),
          // and the helper installed ahead of the next update, so that one need not.
          selfUpdate.prepare().then(undefined, function (error: unknown) {
            deps.log("self-update-prepare-failed", String(error));
          });
        }, startDelay);
        if (checkMs > 0) timers.push(setInterval(check, checkMs));
        return {
          api: api,
          queue: queue,
          catalog: catalog,
          identity: identity,
          scheduler: scheduler,
          selfUpdate: selfUpdate,
          state: state,
          checkHandoff: lookForHandoff,
          look: refreshOld,
          pageSeen: function () {
            return pageSeen;
          },
          busy: function () {
            return queue.list().length > 0;
          },
          stop: function () {
            scheduler.stop();
            devApps.stop();
            halt();
          }
        };
      });
  };
  return api.ready.then(function () {
    return Promise.resolve()
      .then(ready)
      .then(undefined, function (error: unknown) {
        halt();
        throw error;
      });
  }, startFailed);
}
