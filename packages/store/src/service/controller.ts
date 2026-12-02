// Puts the store service together: state files, catalog, queue, scheduler, certificate, health and the local API.
// Written for TizenShelf (GPL-3.0).

import * as crypto from "crypto";
import * as fs from "fs";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { RuntimeFiles } from "@tizenshelf/core/dist/packer";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { parseDuid } from "@tizenshelf/core/dist/device";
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
import { createAppsStore, type AppRecord } from "./apps";
import {
  createCatalogSync,
  entryVersion,
  MIRRORS,
  sameVersion,
  type CatalogSync
} from "./catalog-sync";
import { checkHealth, type HealthRow } from "./health";
import { createIdentityStore, type IdentityStore } from "./identity-store";
import { createInstaller, type Job, type JobResult, type Tampered } from "./installer";
import { createClock } from "./clock";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { HANDOFF_POINTER, takeHandoff, type HandoffDeps } from "./handoff";
import { contains } from "./util";
import { createDevApps } from "./dev-apps";
import { writeNoticeFile } from "./notice-file";
import { createQueue, type Queue } from "./queue";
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
  /** Test seam: the device ids a certificate names. */
  deviceIdsOf?: (der: Buffer) => string[];
  /** 0 turns the timers off (tests). */
  tickMs?: number;
  refreshMs?: number;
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
  stop(): void;
}

const TIZENBREW_FILE = "/home/owner/share/tizenbrewConfig.json";
const DEV_WINDOW_MS = 10 * 60 * 1000;
const MODULE_SOURCE =
  /^(npm\/[A-Za-z0-9@._/-]{1,100}|gh\/[A-Za-z0-9._-]{1,40}\/[A-Za-z0-9._-]{1,100})$/;

/**
 * TizenBrew's config is read as untrusted input (any app can write the shared folder): `modules`
 * is a list of "npm/<name>" or "gh/<owner>/<repo>"; `autoLaunchModules` names the ones it starts.
 * ponytail: shape taken from TizenBrew's docs, not checked against a real TV's file.
 */
function readTizenbrew(file: string, identity: IdentityStore): unknown {
  const raw = readUntrusted(file, 256 * 1024);
  const installerCertificate = identity.status().sharedCopyPresent;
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
    installerCertificate: installerCertificate,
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
const REFRESH_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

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
    deviceIdsOf: deps.deviceIdsOf,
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
  const catalog = createCatalogSync({
    mirrors: deps.mirrors ?? MIRRORS,
    fetch: deps.fetch,
    stateDir: dir + "/catalog",
    // The real clock: a time that was once ahead must not keep the signed metadata "expired" for good.
    now: deps.now,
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
    log: function (event, detail) {
      deps.log(event, detail);
    }
  });
  const queue: Queue = createQueue({
    run: function (job, report) {
      return certificateReady(job).then(function () {
        if (job.kind === "undo") return undo.run(job, report);
        if (job.kind === "install" && devApps.owns(job.entryId)) return devApps.run(job, report);
        if (job.entryId === STORE_ENTRY_ID) return selfUpdate.run(job, report);
        return installer.run(job, report);
      });
    }
  });
  // The service takes TizenBrew Installer's certificate a little after it starts (sdbd is busy
  // then); a job that signs and comes first takes it itself instead of failing on NO_IDENTITY.
  // A handoff from the installer under way wins: the job then fails as before and can be retried.
  const certificateReady = function (job: Job): Promise<void> {
    const status = identity.status();
    if (job.kind === "remove" || status.present || !status.sharedCopyPresent) {
      return Promise.resolve();
    }
    if (fs.existsSync(deps.stageDir + "/" + HANDOFF_POINTER)) return Promise.resolve();
    return adoptNow().then(
      function () {
        deps.log("certificate-adopted", { by: "job" });
      },
      function (error: unknown) {
        deps.log("certificate-adopt-failed", String((error as { code?: unknown }).code ?? error));
      }
    );
  };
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
  const extraRows = function (): HealthRow[] {
    const rows: HealthRow[] = [];
    if (tampered.size) {
      const names: string[] = [];
      tampered.forEach(function (_item, entryId) {
        names.push(entryId);
      });
      rows.push({
        id: "tampered",
        ok: false,
        detail:
          "Changed outside the store (an older copy was installed): " +
          names.join(", ") +
          "; the store is putting it back"
      });
    }
    (["handoff", "downgrade"] as const).forEach(function (id) {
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
  /** Unreviewed (community) apps stay off the phone while "Allow unreviewed apps" is off. */
  const hidden = function (entry: { badge?: string } | null | undefined): boolean {
    return entry?.badge === "community" && !settings.get().unreviewed;
  };
  const known = function (entryId: string, community?: boolean): void {
    const allowed = catalog.installable(entryId, community === true && settings.get().unreviewed);
    // A catalog entry marked community stays out of reach while unreviewed apps are off.
    if (!allowed || hidden(catalog.entry(entryId))) {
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
          return id === record.packageId + ".App";
        })
      ) {
        throw codedError("BUSY_APP_RUNNING", "Close the app first");
      }
    });
  };

  const actions = {
    install: function (entryId: string, reason: Job["reason"] = "user"): Promise<void> {
      try {
        known(entryId, true);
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
      return deps.tizen.launch(record.packageId + ".App");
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
    certAdopt: function (): Promise<void> {
      if (identity.status().present) {
        return refuse(codedError("BAD_REQUEST", "The store already has a certificate"));
      }
      if (!identity.status().sharedCopyPresent) {
        return refuse(codedError("NO_IDENTITY", "TizenBrew Installer left no certificate"));
      }
      return adoptNow();
    },
    tizenbrew: function (): Promise<unknown> {
      return Promise.resolve(readTizenbrew(deps.tizenbrewFile ?? TIZENBREW_FILE, identity));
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
  const adoptNow = function (): Promise<void> {
    return deps.sdb.sdbShell("0 getduid", { timeoutMs: 3000 }).then(function (output) {
      const duid = parseDuid(output);
      if (!duid) throw codedError("IDENTITY_OTHER_TV", "The TV did not say which TV it is");
      identity.adoptTizenBrewInstallerIdentity({ duid: duid, now: now() });
      delete notes.handoff;
    });
  };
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
  // The page hears of a refresh at once, and again once new icons are kept, to show them.
  const catalogRefreshed = function (view: { fetchedAt: string; stale: boolean }): void {
    const data = { fetchedAt: view.fetchedAt, stale: view.stale };
    emit({ type: "catalog", data: data });
    void icons.sync(shown()).then(function (added) {
      if (added) emit({ type: "catalog", data: data });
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
          // Gone from the catalog and the community list (the saved copies, switch or not).
          unlisted: !!view && record.dev !== true && !listed(record.entryId)
        };
      }),
      queue: queue.list(),
      devtools: devApps.devtools(),
      catalog: view
        ? {
            entries: view.entries,
            fetchedAt: view.fetchedAt,
            expires: view.expires,
            stale: view.stale,
            community: settings.get().unreviewed ? view.community : []
          }
        : null,
      icons: icons.kept(shown()),
      screenshots: icons.screenshots(shown()),
      settings: settings.get(),
      certificate: identity.status(),
      health: lastHealth
        ? {
            ok: lastHealth.every(function (row) {
              return row.ok;
            }),
            problems: lastHealth.filter(function (row) {
              return !row.ok;
            }).length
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

  return api.ready.then(function () {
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
    queue.onChange(function (event) {
      emit({ type: "queue", data: event });
      mirror("job", {
        step: event.step,
        entry: event.entryId,
        kind: event.kind,
        code: "code" in event ? event.code : null
      });
      if (event.step === "done" || event.step === "failed") {
        deps.log("job-step", event.step);
        checkTampered();
      }
    });
    mirror("start", { api: true });
    const openPhone = function (): PhoneServer | null {
      return deps.phone === false
        ? null
        : startPhoneServer({
            address: deps.phone ? deps.phone.address : undefined,
            port: deps.phone ? deps.phone.port : undefined,
            widgetDir: deps.widgetDir,
            now: function () {
              return deps.now().getTime();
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
    pageOpened = function () {
      if (idle) clearTimeout(idle);
      idle = null;
      if (!phone && !stopped) {
        phone = openPhone();
        emit({ type: "catalog", data: { phone: true } });
      }
    };
    pageClosed = function () {
      if (pageStreams === 0 && !stopped) armIdle();
    };
    if (pageStreams === 0) armIdle();

    // The store's own record, so the store is updated like any other app. Its version comes from its
    // own config.xml at every start, mapped to the catalog's name for it, never from a shared file.
    let widget = "";
    try {
      widget = readConfigXml(fs.readFileSync(deps.widgetDir + "/config.xml", "utf8")).version;
    } catch {
      widget = "";
    }
    const outcome = selfUpdate.collectResult();
    if (outcome) {
      deps.log("self-update-result", { ok: outcome.ok, code: outcome.code });
      mirror("self-update", { ok: outcome.ok, code: outcome.code });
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
        detail:
          "TizenShelf " +
          widget +
          " is older than " +
          known.widget +
          ", which already ran on this TV: something installed an older copy. Update TizenShelf."
      };
    } else if (widget && known && known.widget !== widget) {
      const entry = catalog.knownEntry(STORE_ENTRY_ID);
      let version = widget;
      if (outcome?.ok === true && sameVersion(outcome.version, widget))
        version = outcome.entryVersion;
      else if (entry && sameVersion(entryVersion(entry), widget)) version = entryVersion(entry);
      apps.put({ ...known, version: version, widget: widget });
    }

    installer.purgeKept();
    timers.push(
      setInterval(function () {
        installer.purgeKept();
      }, DAY_MS)
    );
    const refresh = function (): Promise<void> {
      return catalog.refresh().then(catalogRefreshed, function (error: unknown) {
        deps.log("catalog-refresh-failed", String((error as { code?: unknown }).code ?? error));
      });
    };
    const refreshMs = deps.refreshMs ?? REFRESH_MS;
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

    // A handoff in progress comes first: adopting at the same moment would make it find a certificate.
    let handoffPending = false;
    const adopt = function (): void {
      if (handoffPending || fs.existsSync(deps.stageDir + "/" + HANDOFF_POINTER)) return;
      if (identity.status().present || !identity.status().sharedCopyPresent) return;
      deps.sdb.sdbShell("0 getduid", { timeoutMs: 3000 }).then(
        function (output) {
          const duid = parseDuid(output);
          try {
            if (!duid) throw codedError("IDENTITY_OTHER_TV", "The TV did not say which TV it is");
            identity.adoptTizenBrewInstallerIdentity({ duid: duid, now: now() });
            delete notes.handoff;
            deps.log("certificate-adopted");
          } catch (error) {
            deps.log(
              "certificate-not-adopted",
              // The identity store throws coded errors only.
              String((error as { code?: unknown }).code)
            );
            notes.handoff = {
              id: "handoff",
              ok: false,
              detail:
                "TizenBrew Installer's certificate was not taken over: " +
                (error as Error).message +
                ". Run the installer to make one for this TV"
            };
          }
        },
        function () {
          deps.log("certificate-not-adopted", "sdb");
        }
      );
    };

    // The certificate: the installer's handoff (files only, no sdb) and, when the TV already has
    // TizenBrew Installer's, that one after the checks (it needs sdb, so it waits). The look repeats
    // whenever the page starts the service (`checkHandoff`), so a retry of the installer finds it.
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
        },
        onTaking: function () {
          handoffPending = true;
        }
      }).then(function (result) {
        looking = false;
        handoffPending = false;
        deps.log("handoff", { state: result.state, code: result.code ?? null });
        mirror("handoff", { state: result.state, code: result.code ?? null });
        if (result.state === "failed" || result.ackFailed) {
          notes.handoff = {
            id: "handoff",
            ok: false,
            detail:
              // A failed or unacknowledged handoff always says why.
              String(result.message) + ": run the installer again if the store has no certificate"
          };
        }
        // The shared copy waited for the handoff; it may be taken now.
        if (result.state !== "ok") adopt();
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
          enqueue: queue.enqueue,
          writeNotice: function (list) {
            const written = writeNoticeFile(list, deps.noticeFile);
            emit({ type: "notice", data: { apps: list.length, written: written } });
          },
          localNow: deps.tizen.localNow,
          intervalMs: deps.tickMs ?? TICK_MS
        });
        // sdbd serves one session at a time and the TV is busy right after the service starts.
        later(function () {
          adopt();
          void health();
          checkTampered();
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
          stop: function () {
            stopped = true;
            scheduler.stop();
            devApps.stop();
            timers.forEach(function (timer) {
              clearInterval(timer);
              clearTimeout(timer);
            });
            api.close();
            if (phone) phone.close();
          }
        };
      });
  }, startFailed);
}
