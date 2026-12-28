// SPDX-License-Identifier: GPL-3.0-only
// Puts the store service together: state files, catalog, queue, scheduler, certificate, health and the local API.

import * as fs from "fs";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { runtimeHash, type RuntimeFiles } from "@tizenshelf/core/dist/packer";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import { parseCertificate } from "@tizenshelf/core/dist/x509";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { createActions } from "./actions";
import { startApi, API_PORT, type RunningApi, type StoreEvent } from "./api";
import { createAppsStore, noteOpened, type AppsStore } from "./apps";
import { createAsks } from "./asks";
import { createCatalogRefresh, REFRESH_MS, REFRESH_RETRY_MS } from "./catalog-refresh";
import { createCatalogSync, MIRRORS, versionBelow, type CatalogSync } from "./catalog-sync";
import { createClock } from "./clock";
import { createAppFinder, type AppFinder } from "./found-apps";
import { createCompared, createHandoffWatch, watchPointer, type HandoffDeps } from "./handoff";
import { createIconCache, type IconCache } from "./icons";
import { createIdentityStore, type IdentityStore } from "./identity-store";
import { createJobs, readWidgetVersion, type Jobs, type Sdb } from "./jobs";
import { writeNoticeFile } from "./notice-file";
import { settleOwnVersion } from "./own-version";
import { createPhoneWindow, PHONE_IDLE_MS } from "./phone-window";
import { claimPort, listenFailed } from "./port";
import { PACKAGE_ID, loadToken } from "./private-data";
import type { JobEvent, Queue } from "./queue";
import { createReady, type Ready } from "./ready";
import { createScheduler, TICK_MS, type Scheduler } from "./scheduler";
import { STORE_ENTRY_ID, type SelfUpdate } from "./self-update";
import { createSettings } from "./settings";
import { sweepStaged } from "./stage";
import { createStateView } from "./state-view";
import { createStatusMirror, type StatusMirror } from "./test-status";
import { createStoreHealth, type StoreHealth } from "./store-health";
import { createTesting } from "./testing";
import type { TizenFacade } from "./tizen-facade";
import { contains } from "./util";

export interface StoreDeps {
  /** The private data folder. */
  dataDir: string;
  /** The widget's own folder (config.xml, helper/). */
  widgetDir: string;
  /** The phone page's listener: the TV's own address and port 2792 unless given; false turns it off. */
  phone?: { address?: string; port?: number } | false;
  /** The TV's name, "" when it does not say (tv-rest.ts). */
  tvName?: () => Promise<string>;
  /** How long the phone page stays open after the store page's last stream closed. */
  phoneIdleMs?: number;
  fetch: Fetch;
  tizen: TizenFacade;
  sdb: Sdb;
  runtime: () => RuntimeFiles;
  stageDir: string;
  now: () => Date;
  log(event: string, detail?: unknown): void;
  port?: number;
  mirrors?: [string, string];
  root?: object;
  sharedIdentityFile?: string;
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
  /** False once this start was stopped: it then tries no more to get the port. */
  wanted?: () => boolean;
  /** Called with the store when it only started after a retry. */
  onLate?: (store: RunningStore) => void;
  /** Whether the TV says it has its own address in Developer mode (tv-rest.ts). */
  hasOwnAddress: () => Promise<boolean>;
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
  /** An app was opened: it asked for the look. */
  opened(packageId: string): void;
  /** Whether the store's own page was open since the start. */
  pageSeen(): boolean;
  /** Whether the store or an app is on "Automatic": the quiet hours need this service. */
  updatesItself(): boolean;
  /** Whether a job waits or runs. */
  busy(): boolean;
  stop(): void;
}

const CHECK_MS = 10 * 60 * 1000;
/** The steps a job ends with. */
const ENDS = ["done", "failed", "cancelled"];
const START_DELAY_MS = 3000;
const PORT_RETRY_MS = 30000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STAGED_MAX_AGE_MS = 60 * 60 * 1000;

/** The certificate the store's own package is signed with, or null. */
function readAuthorCert(widgetDir: string): Buffer | null {
  try {
    const xml = fs.readFileSync(widgetDir + "/author-signature.xml", "utf8");
    const match = /<X509Certificate>([^<]+)<\/X509Certificate>/.exec(xml);
    return match ? fromString(match[1].replace(/\s+/g, ""), "base64") : null;
  } catch {
    return null;
  }
}

/** The public key in a certificate, or null for none. */
function keyOf(certificate: Buffer | null): Buffer | null {
  try {
    return certificate && parseCertificate(certificate).publicKey;
  } catch {
    return null;
  }
}

/**
 * Whether the TV would refuse an update of its copy of an app for who signed that one; false when
 * the TV does not say. It compares the author's key with the one of the certificate that the store
 * signs with, and below Tizen 4.0 the whole certificate: there a renewed one is another author.
 */
function otherKeyCheck(
  storeCert: Buffer | null,
  identity: IdentityStore,
  tizen: TizenFacade
): (appId: string) => boolean {
  return function (appId) {
    const there = tizen.authorCert(appId);
    // (after a renewal it is not the one that the store's own package was signed with)
    const ours = identity.loadIdentity()?.author.chain[0] ?? storeCert;
    const version = tizen.platformVersion();
    if (there && ours && version !== null && versionBelow(version, "4.0")) {
      return !there.equals(ours);
    }
    const key = keyOf(there);
    const ownKey = keyOf(ours);
    return ownKey !== null && key !== null && !key.equals(ownKey);
  };
}

/** The store's events and who listens to them. */
function createEvents(): {
  emit: (event: StoreEvent) => void;
  subscribe: (listener: (event: StoreEvent) => void) => () => void;
} {
  const listeners: ((event: StoreEvent) => void)[] = [];
  return {
    emit: function (event) {
      listeners.slice().forEach(function (listener) {
        listener(event);
      });
    },
    subscribe: function (listener) {
      listeners.push(listener);
      return function () {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      };
    }
  };
}

function once(run: () => void): () => void {
  let done = false;
  return function () {
    if (done) return;
    done = true;
    run();
  };
}

/** An entry to look at arrived: its pictures are fetched, and the page reads the state again. */
function withPictures(
  emit: (event: StoreEvent) => void,
  icons: IconCache,
  shown: () => CatalogEntry[]
): (event: StoreEvent) => void {
  return function (event) {
    emit(event);
    if (event.type !== "preview") return;
    void icons.sync(shown(), function () {
      emit({ type: "catalog", data: null });
    });
  };
}

/** The apps of `shown`, and those on the TV that it leaves out: they keep their name and picture. */
function withInstalled(
  shown: () => CatalogEntry[],
  apps: AppsStore,
  catalog: CatalogSync
): () => CatalogEntry[] {
  return function () {
    const entries = shown();
    apps.list().forEach(function (record) {
      const entry = catalog.remembered(record.entryId);
      if (entry && !entries.some((one) => one.id === entry.id)) entries.push(entry);
    });
    return entries;
  };
}

/** Logs each step of the running job once, with the ms since its first: the log times every job. */
function stepLog(log: StoreDeps["log"]): (event: JobEvent) => void {
  let lastStep = "";
  let firstAt = 0;
  return function (event) {
    if (event.step === "queued" || event.step === lastStep) return;
    const at = Date.now();
    if (lastStep === "") firstAt = at;
    log("job-step", event.step + " " + String(at - firstAt));
    lastStep = contains(ENDS, event.step) ? "" : event.step;
  };
}

interface JobWatchDeps extends Pick<StoreDeps, "log"> {
  emit: (event: StoreEvent) => void;
  ready: Pick<Ready, "failed">;
  mirror: StatusMirror;
  health: Pick<StoreHealth, "checkTampered">;
  finder: Pick<AppFinder, "look">;
}

/** What follows from each step of a job. */
function jobWatch(d: JobWatchDeps, tellApps: () => void): (event: JobEvent) => void {
  const logStep = stepLog(d.log);
  return function (event) {
    logStep(event);
    // (before the page hears of the failure: it says why, and not what was true before the job)
    if (event.step === "failed") d.ready.failed(event.code);
    if (event.reason !== "repack") d.emit({ type: "queue", data: event });
    d.mirror("job", {
      step: event.step,
      entry: event.entryId,
      kind: event.kind,
      code: "code" in event ? event.code : null
    });
    if (event.step === "done" || event.step === "failed") {
      tellApps();
      void d.health.checkTampered();
    }
    // What a refused install met on the TV.
    if (event.step === "failed") d.finder.look();
  };
}

/** Brings the store's list of apps in line with the TV's. */
function compareWithTv(
  jobs: Jobs,
  health: StoreHealth,
  finder: Pick<AppFinder, "lookAgain">,
  failed: (error: unknown) => void
): () => void {
  return function () {
    // The TV may not name an app while it installs over it.
    if (jobs.running()) return;
    finder.lookAgain();
    jobs.installer.reconcile().then(jobs.tellFailures).then(health.checkTampered, failed);
  };
}

function someAutomatic(apps: AppsStore): boolean {
  return apps.list().some(function (record) {
    return record.policy === "auto";
  });
}

/** Starts the service: the API first, so a second start of the service finds the port taken and does nothing. */
export function startStore(deps: StoreDeps): Promise<RunningStore | null> {
  const dir = deps.dataDir;
  const log = function (event: string, detail?: unknown): void {
    deps.log(event, detail);
  };
  const { emit, subscribe } = createEvents();

  // Expiries and windows never see a clock set back.
  const now = createClock(dir + "/clock.json", deps.now);
  const apps = createAppsStore(dir + "/apps.json", function (error) {
    log("apps-save-failed", String(error));
  });
  const widget = readWidgetVersion(deps.widgetDir);
  // The runtime this store packs apps with: an app packed with another is offered its version again.
  const runtime = runtimeHash(deps.runtime());
  // The store's own record from an earlier version (written at each start, below): a store in use,
  // even when its person never changed a setting and so has no settings file.
  const own = apps.get(STORE_ENTRY_ID);
  const settings = createSettings(dir + "/settings.json", own !== null && own.widget !== widget);
  const identity = createIdentityStore({
    dir: dir,
    sharedFile: deps.sharedIdentityFile,
    ownAuthorCert: function () {
      return readAuthorCert(deps.widgetDir);
    }
  });
  const catalog = createCatalogSync({
    version: widget,
    mirrors: deps.mirrors ?? MIRRORS,
    fetch: deps.fetch,
    stateDir: dir + "/catalog",
    // The real clock: a time that was once ahead must not keep the signed metadata "expired" for good.
    now: deps.now,
    storeNow: now,
    // A store time a signed timestamp shows to be far ahead (a real clock once set forward) heals.
    verified: (timestampExpires) => {
      now.heal(timestampExpires);
    },
    earlyGroup: () => settings.get().earlyGroup,
    onTv: (id) => apps.get(id) !== null,
    platformVersion: deps.tizen.platformVersion,
    root: deps.root
  });
  const icons = createIconCache({ dir: dir + "/icons", fetch: deps.fetch });
  // Every app the store can show: the offered entries, the community rows and the ones to try.
  const shown = function (): CatalogEntry[] {
    const view = catalog.current();
    return (view ? view.entries.concat(view.community) : []).concat(testing.entries());
  };
  const pictured = withInstalled(shown, apps, catalog);
  const asks = createAsks({
    file: dir + "/asks.json",
    noticeFile: deps.noticeFile,
    catalog: catalog,
    // The real clock: the one a signed catalog must be valid by.
    now: deps.now,
    signedUntil: now.signedUntil
  });
  const otherKey = otherKeyCheck(readAuthorCert(deps.widgetDir), identity, deps.tizen);
  const ready = createReady({
    ...deps.sdb,
    busy: () => jobs.usesTv(),
    hasOwnAddress: deps.hasOwnAddress,
    changed: (answer) => {
      emit({ type: "tv", data: answer });
      // (its rows say the same of the TV; before the first check there are none)
      if (answer && health.summary()) void health.check();
      // (after an install from a phone or a computer the TV takes the store only later)
      if (answer?.takes) finder.look();
    },
    log: log
  });
  const jobs = createJobs({
    dataDir: dir,
    widgetDir: deps.widgetDir,
    stageDir: deps.stageDir,
    resultFile: deps.resultFile,
    catalog: catalog,
    tried: (entryId) => testing.entry(entryId),
    apps: apps,
    settings: settings,
    icons: icons,
    asks: asks,
    identity: function () {
      return identity.loadIdentity();
    },
    runtime: deps.runtime,
    sdb: deps.sdb,
    tizen: deps.tizen,
    now: now,
    find: (entry) => finder.find(entry),
    storeInFront: () => phoneWindow.inFront(),
    otherKey: otherKey,
    refreshCatalog: () => refresher.refresh(),
    refusal: ready.refusal,
    log: log
  });
  const { queue, installer, selfUpdate, devApps } = jobs;
  const testing = createTesting({
    dir: dir + "/testing",
    fetch: deps.fetch,
    now: now,
    settings: settings,
    apps: apps,
    catalog: catalog,
    trials: jobs.trials,
    queue: queue,
    platformVersion: deps.tizen.platformVersion,
    emit: withPictures(emit, icons, pictured),
    log: log
  });
  const mirror = createStatusMirror(PACKAGE_ID, now);

  const health = createStoreHealth({
    tv: {
      sdbShell: deps.sdb.sdbShell,
      hasOwnAddress: deps.hasOwnAddress,
      freeSpace: deps.tizen.freeSpace,
      identity: identity.status,
      now: now
    },
    catalog: catalog,
    apps: apps,
    installer: installer,
    queue: queue,
    begin: jobs.begin,
    emit: emit,
    log: log,
    mirror: mirror
  });
  const finder = createAppFinder({
    shown: shown,
    apps: apps,
    queue: queue,
    settings: settings,
    tizen: deps.tizen,
    otherKey: otherKey,
    sdb: deps.sdb,
    now: now,
    log: log,
    emit: emit
  });
  // What the installed apps are told (the notice file), once the scheduler keeps it.
  let tellApps = function (): void {
    // not yet: the scheduler writes it as it starts
  };
  const refresher = createCatalogRefresh({
    catalog: catalog,
    icons: icons,
    shown: pictured,
    emit: emit,
    now: deps.now,
    storeNow: now,
    log: log,
    refreshed: function () {
      testing.adopt();
      tellApps();
      finder.look();
    },
    refreshMs: deps.refreshMs ?? REFRESH_MS,
    retryMs: deps.refreshRetryMs ?? REFRESH_RETRY_MS
  });

  const opened = function (packageId: string): void {
    noteOpened(apps, packageId, deps.tizen.localNow().getTime());
  };
  const compared = createCompared(emit);
  const actions = createActions({
    catalog: catalog,
    apps: apps,
    settings: settings,
    asks: asks,
    undo: jobs.undo,
    devApps: devApps,
    testing: testing,
    identity: identity,
    tizen: deps.tizen,
    submit: jobs.submit,
    queue: queue,
    phones: () => phoneWindow,
    tellApps: function () {
      tellApps();
    },
    opened: opened,
    numberDrawn: compared.drawn,
    refreshCatalog: () => catalog.refresh().then(refresher.tell),
    refreshOld: refresher.refreshOld,
    health: health,
    ready: ready
  });
  const state = createStateView({
    compare: compared.number,
    catalog: catalog,
    apps: apps,
    queue: queue,
    asks: asks,
    devApps: devApps,
    testing: testing,
    settings: settings,
    icons: icons,
    identity: identity,
    health: health,
    tv: ready.answer,
    phone: () => phoneWindow.current(),
    loading: refresher.loading,
    shown: pictured
  });
  const phoneWindow = createPhoneWindow({
    dir: dir,
    listen: deps.phone,
    idleMs: deps.phoneIdleMs ?? PHONE_IDLE_MS,
    widgetDir: deps.widgetDir,
    // The store's clock: a real clock set back must not keep a pairing code alive.
    now: now,
    state: state,
    tvName: deps.tvName,
    subscribe: subscribe,
    emit: emit,
    icon: icons.read,
    actions: actions,
    testing: testing,
    devApps: devApps,
    queue: queue,
    apps: apps,
    ready: ready.ask,
    log: log
  });

  let pageSeen = false;
  const api = startApi({
    port: deps.port ?? API_PORT,
    token: function () {
      return loadToken(dir);
    },
    state: state,
    icon: function (sha256) {
      return icons.read(sha256) ?? testing.picture(sha256);
    },
    keepMade: icons.keepMade,
    // The page's own stream: the phone page listens only while the store is open.
    subscribe: function (listener) {
      pageSeen = true;
      refresher.refreshOld();
      void testing.refresh();
      void ready.look();
      void health.checkTampered();
      phoneWindow.streamOpened();
      const unsubscribe = subscribe(listener);
      return once(function () {
        unsubscribe();
        phoneWindow.streamClosed();
      });
    },
    actions: actions
  });

  const startFailed = function (error: unknown): Promise<null> {
    return listenFailed(
      {
        dataDir: dir,
        port: deps.port ?? API_PORT,
        now: now,
        log: log,
        mirror: mirror,
        retryMs: deps.portRetryMs ?? PORT_RETRY_MS,
        wanted: deps.wanted ?? (() => true),
        retry: function () {
          void startStore(deps).then((late) => late && deps.onLate?.(late));
        }
      },
      error
    );
  };

  let stopped = false;
  const timers: ReturnType<typeof setInterval>[] = [];
  // Undoes what a start did so far: a start that fails after it took the port must not leave the
  // port answering for a store that never started, or every later start finds it "running".
  let halt = function (): void {
    api.close();
  };

  const jobChanged = jobWatch({ log, emit, ready, mirror, health, finder }, () => {
    tellApps();
  });

  const lookForHandoff = createHandoffWatch({
    take: { ...deps.handoffDeps, dir: deps.stageDir, identity: identity },
    tizen: deps.tizen,
    stopped: () => stopped,
    log: log,
    mirror: mirror,
    compare: compared.show,
    notes: health.notes
  });

  const tidy = function (): void {
    installer.purgeKept();
    // Staged packages an install or update left when it was cut short (the real clock: an hour).
    sweepStaged(deps.stageDir, deps.now().getTime(), STAGED_MAX_AGE_MS);
  };
  const reconcileFailed = function (error: unknown): void {
    log("reconcile-failed", String(error));
  };
  // sdbd serves one session at a time and the TV is busy right after the service starts.
  const afterStartDelay = function (): void {
    void health.check().then(ready.look);
    void health.checkTampered();
    finder.start();
    // What an abandoned update of the store left (an update under way has a fresh plan),
    // and the helper installed ahead of the next update, so that one need not.
    selfUpdate.prepare().then(undefined, function (error: unknown) {
      log("self-update-prepare-failed", String(error));
    });
  };

  const startScheduler = function (): RunningStore {
    const scheduler = createScheduler({
      apps: apps,
      catalog: catalog,
      settings: settings.get,
      runningApps: deps.tizen.runningApps,
      storeInFront: phoneWindow.inFront,
      wasAsked: asks.wasAsked,
      enqueue: queue.enqueue,
      refusal: ready.refusal,
      refreshCatalog: refresher.refresh,
      writeNotice: function (list) {
        const written = writeNoticeFile(list, deps.noticeFile, {
          checkedAt: refresher.checkedAt(),
          language: settings.get().language
        });
        emit({ type: "notice", data: { apps: list.length, written: written } });
      },
      noticeStamp: function () {
        return String(refresher.checkedAt()) + settings.get().language;
      },
      localNow: deps.tizen.localNow,
      runtime: runtime,
      intervalMs: deps.tickMs ?? TICK_MS
    });
    tellApps = scheduler.notice;
    timers.push(setTimeout(afterStartDelay, deps.startDelayMs ?? START_DELAY_MS));
    const checkMs = deps.checkMs ?? CHECK_MS;
    if (checkMs > 0) {
      timers.push(setInterval(compareWithTv(jobs, health, finder, reconcileFailed), checkMs));
    }
    return {
      api: api,
      queue: queue,
      catalog: catalog,
      identity: identity,
      scheduler: scheduler,
      selfUpdate: selfUpdate,
      state: state,
      checkHandoff: lookForHandoff,
      look: refresher.refreshOld,
      opened: opened,
      pageSeen: function () {
        return pageSeen;
      },
      updatesItself: () => someAutomatic(apps),
      busy: function () {
        return queue.list().length > 0;
      },
      stop: function () {
        scheduler.stop();
        devApps.stop();
        halt();
      }
    };
  };

  const begin = function (): Promise<RunningStore> {
    claimPort(dir, now());
    const closeWatch = watchPointer(deps.stageDir, lookForHandoff);
    halt = function () {
      stopped = true;
      timers.forEach(function (timer) {
        clearInterval(timer);
        clearTimeout(timer);
      });
      refresher.stop();
      closeWatch();
      api.close();
      phoneWindow.close();
    };
    queue.onChange(jobChanged);
    mirror("start", { api: true });
    phoneWindow.start();
    settleOwnVersion({
      apps: apps,
      catalog: catalog,
      widget: widget,
      outcome: jobs.ownResult(),
      now: now,
      log: log,
      mirror: mirror,
      notes: health.notes
    });
    tidy();
    timers.push(setInterval(tidy, DAY_MS));
    refresher.start();
    lookForHandoff();
    void ready.look();
    // Installs the TV never confirmed are settled before the scheduler may start new ones.
    return installer.reconcile().then(jobs.tellFailures, reconcileFailed).then(startScheduler);
  };

  return api.ready.then(function () {
    return Promise.resolve()
      .then(begin)
      .then(undefined, function (error: unknown) {
        halt();
        throw error;
      });
  }, startFailed);
}
