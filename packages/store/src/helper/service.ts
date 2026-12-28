// The store's updater helper service: installs a staged store update and opens the store again.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// The store cannot outlive the install of its own package, so it hands the
// install to this small package, which stays installed between updates (out
// of the TV's app list): the store installs it once, and again only when the
// store itself changed.
//
// Per update the store writes a plan into the shared folder (which package to
// install, from which staged file and with which SHA-256, when it was made and
// when it expires) and signs it with its author key. Any app can write that
// folder, so the plan is believed only when its signature checks against the
// author certificate built into this package, it has not expired, it is newer
// it did not already run here (kept in this package's private folder, which no
// other app can write), and it installs a newer store than the one installed.
// The staged file is copied into the private folder, the copy checked against
// its SHA-256 and installed, and the TV itself refuses a package from another
// author.
// The plan may also name the installed store, packed and signed by itself: when the new store does
// not start (its service never takes the result), that one is installed again.
//
// The page and this service share a token built into both at install. It is
// not a secret from other apps; it only keeps a page that is not ours from
// driving a retry, which re-runs the same checked install.
// The helper's own progress and the result are files under /home/owner/share,
// which every app of this user can read.

import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import {
  packageCommand,
  uncertain,
  type PackageResult,
  type SdbOptions
} from "@tizenshelf/core/dist/sdb";
import { makeFolders, readSmallFile, SHARED_DIR } from "@tizenshelf/runtime/build/service/files";
import { findDataDir } from "../service/private-data";

export interface UpdatePlan {
  kind?: undefined;
  planId: string;
  packageId: string;
  appId: string;
  stagedPath: string;
  stagedSha256: string;
  /** The widget version being installed: newer than the installed store's. */
  version: string;
  /** When the store made the plan and until when it may run, in ms. */
  createdAt: number;
  expires: number;
  /**
   * The installed store, packed and signed by itself before the update: put back when the new one
   * does not take its result within START_WAIT_MS. Absent when the store could not pack itself.
   */
  previousPath?: string;
  previousSha256?: string;
  /** Must be the installed store's version. */
  previousVersion?: string;
}

/**
 * The store asks to be removed: the helper uninstalls the store, deletes the store's files in the
 * shared folder, then uninstalls itself. `version` must be the installed store's.
 */
export interface RemovePlan {
  kind: "remove";
  planId: string;
  packageId: string;
  appId: string;
  version: string;
  createdAt: number;
  expires: number;
}

type Plan = UpdatePlan | RemovePlan;

/** What the store builds into this package when it installs it. */
export interface HelperKeys {
  token: string;
  /** The store's author certificate, PEM: plans are signed with its key. */
  certificate: string;
}

export interface UpdaterPaths {
  /** Built into the package: the token and the author certificate. */
  keys: string;
  /** In the shared folder: the plan and its signature (base64). */
  plan: string;
  signature: string;
  /**
   * In this package's private folder, null when there is none: the last plan it ran, and where
   * the staged update is copied before it is checked and installed.
   */
  last: string | null;
  dir: string;
  result: string;
  staging: string;
  /** The store's update notice for the apps it installed: it goes with the store. */
  notice: string;
}

export interface UpdaterState {
  step: "starting" | "installing" | "opening" | "done" | "removing" | "removed" | "failed";
  errorCode: string | null;
  version: string | null;
}

export interface UpdaterDeps {
  sdb: { packageCommand(command: string, options?: SdbOptions): Promise<PackageResult> };
  paths: UpdaterPaths;
  setTimeout: (fn: () => void, ms: number) => unknown;
  now: () => number;
  /** Seconds since the TV started. */
  uptime: () => number;
  /** The installed store's widget version, null when the TV does not say. */
  storeVersion: () => string | null;
  /** Ends this service. */
  exit: () => void;
}

export const HELPER_PORT = 2791;
export const HELPER_PACKAGE_ID = "TizenShlfU";
export const STORE_PACKAGE_ID = "TizenShelf";
const HELPER_DIR = "/home/owner/share/tizenshelf-updater";
export const PLAN_FILE = HELPER_DIR + "/plan.json";
export const SIGNATURE_FILE = HELPER_DIR + "/plan.sig";
/** How long a plan may wait for the helper to run it. */
export const PLAN_LIFE_MS = 10 * 60 * 1000;
function defaultPaths(): UpdaterPaths {
  const data = findDataDir({ packageId: HELPER_PACKAGE_ID });
  return {
    keys: path.join(__dirname, "keys.json"),
    plan: PLAN_FILE,
    signature: SIGNATURE_FILE,
    last: data === null ? null : data + "/last-plan.json",
    dir: HELPER_DIR,
    result: HELPER_DIR + "/result.json",
    staging: "/home/owner/share/tmp/sdk_tools",
    notice: SHARED_DIR + "/updates.json"
  };
}
const PACKAGE_TIMEOUT_MS = 180000;
// How long after its start an install that the TV took without an answer may still land: past the
// limit above, and before the page gives up (STUCK_MS in helper/page.js).
const LAND_MS = PACKAGE_TIMEOUT_MS + 45000;
const LAUNCH_TIMEOUT_MS = 30000;
// Nothing asked of the service this long, and no install under way: it ends.
const IDLE_END_MS = 60000;
const LOCK_STALE_MS = 15 * 60 * 1000;
// The new store's service deletes the result once it runs: not gone in this time, the store did not
// start, and the previous one is put back. Cold starts on old TVs take tens of seconds.
export const START_WAIT_MS = 120000;
const START_POLL_MS = 1000;
// The updater's page asks every second or so while it is in sight; the new store's first frame covers it.
const PAGE_ASKS_MS = 3000;
export const REOPEN_MS = 20000;
// When the TV loaded this module, for the store's log.
const moduleAt = new Date().getTime();

function isLoopback(request: http.IncomingMessage): boolean {
  const address = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return address === "::1" || address.startsWith("127.");
}

function send(response: http.ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

// Compares in a time that does not depend on where the texts differ
// (Node 4 has no crypto.timingSafeEqual). An empty secret never matches.
function sameSecret(expected: string, given: string): boolean {
  let difference = expected.length ^ given.length;
  for (let i = 0; i < expected.length; i += 1) {
    difference |= expected.charCodeAt(i) ^ given.charCodeAt(i % Math.max(given.length, 1));
  }
  return expected.length > 0 && difference === 0;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const VERSION = /^[0-9]{1,5}(\.[0-9]{1,5}){0,3}$/;

function stagedHere(file: string, paths: UpdaterPaths): boolean {
  return (
    file.startsWith(paths.staging + "/") &&
    /^[A-Za-z0-9._-]+\.wgt$/.test(file.slice(paths.staging.length + 1))
  );
}

/** The plan if it is well formed and names only what the helper may touch; otherwise null. */
export function validPlan(value: unknown, paths: UpdaterPaths): UpdatePlan | RemovePlan | null {
  if (typeof value !== "object" || value === null) return null;
  const plan = value as Record<string, unknown>;
  const store =
    /^[A-Za-z0-9._-]{1,80}$/.test(text(plan.planId)) &&
    plan.packageId === STORE_PACKAGE_ID &&
    plan.appId === STORE_PACKAGE_ID + ".App" &&
    VERSION.test(text(plan.version)) &&
    typeof plan.createdAt === "number" &&
    typeof plan.expires === "number";
  if (plan.kind === "remove") {
    const only = Object.keys(plan).length === 7;
    return store && only ? (plan as unknown as RemovePlan) : null;
  }
  const previous =
    plan.previousPath === undefined
      ? plan.previousSha256 === undefined && plan.previousVersion === undefined
      : stagedHere(text(plan.previousPath), paths) &&
        /^[0-9a-f]{64}$/.test(text(plan.previousSha256)) &&
        VERSION.test(text(plan.previousVersion));
  const valid =
    previous &&
    store &&
    plan.kind === undefined &&
    /^[0-9a-f]{64}$/.test(text(plan.stagedSha256)) &&
    stagedHere(text(plan.stagedPath), paths);
  return valid ? (plan as unknown as UpdatePlan) : null;
}

// Any app can leave a link or a FIFO in the shared folder: only a small plain file is read.
function readJson(file: string | null): unknown {
  const content = file === null ? null : readSmallFile(file);
  try {
    return content === null ? null : JSON.parse(content);
  } catch {
    return null;
  }
}

function readKeys(file: string): HelperKeys | null {
  const keys = readJson(file) as Record<string, unknown> | null;
  return keys &&
    /^[0-9a-f]{32}$/.test(text(keys.token)) &&
    text(keys.certificate).startsWith("-----BEGIN CERTIFICATE-----")
    ? (keys as unknown as HelperKeys)
    : null;
}

/** Below zero when widget version `a` is older than `b`, above when newer. */
function compareVersions(a: string, b: string): number {
  const x = a.split(".");
  const y = b.split(".");
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const difference = (Number(x[i]) || 0) - (Number(y[i]) || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Whether `signature` (base64) is the author key's signature over `content`. */
export function signedBy(certificate: string, content: string, signature: string): boolean {
  try {
    return crypto.createVerify("sha256").update(content).verify(certificate, signature, "base64");
  } catch {
    return false;
  }
}

/**
 * The plan in the shared folder if the store signed it, it is well formed, it has not expired, it
 * did not already run to the end here, and it installs a newer store than the installed one (or
 * removes the store that is installed). Otherwise the reason, as a code.
 */
function acceptPlan(
  keys: HelperKeys,
  paths: UpdaterPaths,
  now: number,
  storeVersion: string | null,
  wasCut: (plan: Plan) => boolean
): UpdatePlan | RemovePlan | "PLAN_MISSING" | "PLAN_INVALID" | "PLAN_DONE" {
  const content = readSmallFile(paths.plan);
  const signature = readSmallFile(paths.signature);
  if (content === null || signature === null) return "PLAN_MISSING";
  if (!signedBy(keys.certificate, content, signature.trim())) return "PLAN_INVALID";
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(content);
  } catch {
    parsed = null;
  }
  const plan = validPlan(parsed, paths);
  if (!plan || now >= plan.expires || plan.expires - plan.createdAt > PLAN_LIFE_MS) {
    return "PLAN_INVALID";
  }
  // A plan this helper already ran to the end is not run again. Plans are not ordered by their
  // time: a TV clock that was once ahead would hold up every later one. A replayed older plan
  // fails the version check instead, once the store it installed (or a newer one) is in.
  const last = readJson(paths.last) as { planId?: unknown; ok?: unknown } | null;
  if (last?.planId === plan.planId && last.ok === true) return "PLAN_DONE";
  if (plan.kind === "remove") return plan.version === storeVersion ? plan : "PLAN_INVALID";
  // The install outlived the service that began it: the plan goes on after it.
  if (plan.version === storeVersion && wasCut(plan)) return plan;
  if (
    storeVersion === null ||
    compareVersions(plan.version, storeVersion) <= 0 ||
    // The way back is only ever the store that is installed now.
    (plan.previousVersion !== undefined && plan.previousVersion !== storeVersion)
  ) {
    return "PLAN_INVALID";
  }
  return plan;
}

function sha256Of(file: string): string {
  try {
    return sha256Hex(fs.readFileSync(file));
  } catch {
    return "";
  }
}

function removeFile(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
}

// A file in a folder every app may write to is created fresh beside the
// target with an exclusive open (which refuses any existing entry, a link
// included) and renamed over the target, which replaces a link instead of
// following it.
function writeShared(file: string, data: string): void {
  makeFolders(path.dirname(file));
  const temporary = file + ".new-" + String(process.pid);
  removeFile(temporary);
  fs.writeFileSync(temporary, data, { mode: 384, flag: "wx" });
  fs.renameSync(temporary, file);
}

export interface Updater {
  handle(request: http.IncomingMessage, response: http.ServerResponse): void;
  run(): void;
  /** Ends the service after a minute without a question (once started, it keeps watching). */
  watchIdle(): void;
  /** Removes the locks of a service that ended during its install. */
  dropOldLocks(): void;
  state(): UpdaterState;
}

export function createUpdater(options?: Partial<UpdaterDeps>): Updater {
  const settings = options ?? {};
  const deps: UpdaterDeps = {
    sdb: settings.sdb ?? { packageCommand: packageCommand },
    paths: settings.paths ?? defaultPaths(),
    setTimeout:
      settings.setTimeout ??
      function (fn, ms) {
        // The port it listens on keeps the service up, not a timer.
        const timer = setTimeout(fn, ms);
        timer.unref();
        return timer;
      },
    now:
      settings.now ??
      function () {
        return new Date().getTime();
      },
    uptime: settings.uptime ?? os.uptime,
    storeVersion:
      settings.storeVersion ??
      function () {
        // Off the TV there is no tizen global at all: the reference throws.
        try {
          return tizen?.application.getAppInfo(STORE_PACKAGE_ID + ".App").version ?? null;
        } catch {
          return null;
        }
      },
    exit:
      settings.exit ??
      function () {
        try {
          tizen?.application.getCurrentApplication().exit();
        } catch {
          // Then the TV ends it with the rest.
        }
      }
  };
  const state: UpdaterState = { step: "starting", errorCode: null, version: null };
  // For the store's log: when this service started and when it began the install.
  const startedAt = deps.now();
  let installAt = 0;
  // The first state question answered, and what the page said with it: when its script began and
  // each way it started this service ("method.time", comma-separated). Plain words only.
  let answeredAt = 0;
  let pageAt = 0;
  let tried = "";
  let running = false;
  // a removal took the store: only this package is left
  let storeGone = false;
  let askedAt = startedAt;
  let installFrom = "";
  let current: Plan | null = null;
  // the signature of the plan that run() looked at last (the store writes it after the plan)
  let lookedAt: string | null = null;
  const keys = readKeys(deps.paths.keys);

  const setStep = function (step: UpdaterState["step"], errorCode?: string): void {
    state.step = step;
    state.errorCode = errorCode ?? null;
  };
  const command = function (
    line: string,
    timeoutMs: number,
    done: (code: string | null, unsure?: boolean) => void
  ): void {
    deps.sdb.packageCommand(line, { timeoutMs: timeoutMs }).then(
      function (result) {
        done(result.ok ? null : (result.code ?? "INSTALL_FAILED"), uncertain(result));
      },
      function () {
        done("INSTALL_FAILED");
      }
    );
  };
  const writeResult = function (plan: Plan, ok: boolean, code: string | null): void {
    try {
      writeShared(
        deps.paths.result,
        JSON.stringify({
          packageId: plan.packageId,
          planId: plan.planId,
          version: plan.version,
          ok: ok,
          code: code,
          startedAt: startedAt,
          installAt: installAt,
          moduleAt: moduleAt,
          pageAt: pageAt,
          answeredAt: answeredAt,
          tried: tried,
          installFrom: installFrom,
          at: deps.now()
        })
      );
    } catch {
      // The store then reports the outcome from its own version number.
    }
  };
  // The last plan run, in the private folder: one that ran to the end does not run again.
  const remember = function (plan: Plan, ok: boolean): void {
    if (deps.paths.last === null) return;
    try {
      makeFolders(path.dirname(deps.paths.last));
      const temporary = deps.paths.last + ".new";
      fs.writeFileSync(temporary, JSON.stringify({ planId: plan.planId, ok: ok }));
      fs.renameSync(temporary, deps.paths.last);
    } catch {
      // Unwritable: the next plan finds the older record, and the version check still holds.
    }
  };
  // Until when the install of a service that died may still land, by its lock.
  const landUntil: Record<string, number | undefined> = {};
  const lockOf = function (plan: Plan): string {
    return deps.paths.dir + "/run-" + plan.planId + ".lock";
  };
  const fail = function (plan: Plan, code: string): void {
    running = false;
    remember(plan, false);
    removeFile(lockOf(plan));
    writeResult(plan, false, code);
    setStep("failed", code);
  };
  // A staged file sits in a folder other apps can write to: it is read once into this package's
  // private folder, and the copy that matches the plan's SHA-256 is what gets installed. Null when
  // it does not match; the shared file itself when there is no private folder to copy into.
  const copyFile =
    deps.paths.last === null ? null : path.join(path.dirname(deps.paths.last), "update.wgt");
  const checkedCopy = function (staged: string, sha256: string): string | null {
    let data: Buffer;
    try {
      data = fs.readFileSync(staged);
    } catch {
      return null;
    }
    if (sha256Hex(data) !== sha256) return null;
    if (copyFile === null) return staged;
    try {
      makeFolders(path.dirname(copyFile));
      removeFile(copyFile);
      fs.writeFileSync(copyFile, data, { mode: 420, flag: "wx" });
      return copyFile;
    } catch {
      return staged;
    }
  };
  // The TV took the package and gave no answer: the installed version tells when it is in.
  const awaitVersion = function (
    version: string | undefined,
    until: number,
    done: (code: string | null) => void
  ): void {
    if (deps.storeVersion() === version) done(null);
    else if (deps.now() >= until) done("INSTALL_UNCONFIRMED");
    else {
      deps.setTimeout(function () {
        awaitVersion(version, until, done);
      }, START_POLL_MS);
    }
  };
  const installStaged = function (
    staged: string,
    sha256: string,
    version: string | undefined,
    done: (code: string | null) => void
  ): void {
    const file = checkedCopy(staged, sha256);
    if (file === null) {
      done("DAMAGED_PACKAGE");
      return;
    }
    const until = deps.now() + LAND_MS;
    const install = function (from: string, then: (code: string | null) => void): void {
      installFrom = from === staged ? "shared" : "private";
      const line = "0 vd_appinstall " + STORE_PACKAGE_ID + " " + from;
      command(line, PACKAGE_TIMEOUT_MS, function (code, unsure) {
        if (unsure) awaitVersion(version, until, then);
        else then(code);
      });
    };
    install(file, function (code) {
      if (file !== staged) removeFile(file);
      const final = code === "INSTALL_UNCONFIRMED" || code?.startsWith("INSTALL_REFUSED");
      if (!code || file === staged || final) {
        done(code);
        return;
      }
      // Not known yet whether the TV's installer may read this package's private folder: if it
      // cannot, the shared file is checked again and installed as before.
      if (sha256Of(staged) !== sha256) done("DAMAGED_PACKAGE");
      else install(staged, done);
    });
  };
  // The new store's service deletes the result as it starts. Still there after START_WAIT_MS, the
  // new store did not start: the one installed before goes back, and opens.
  const awaitStart = function (plan: UpdatePlan, since: number, openedAt = since): void {
    const now = deps.now();
    if (!fs.existsSync(deps.paths.result)) {
      running = false;
      setStep("done");
    } else if (now - since < START_WAIT_MS) {
      // A TV can give the request to the old store's page, still on its way out, and call it done.
      // The updater's page leaves once the new store covers it: while it asks, nothing opened.
      const lost = now - openedAt >= REOPEN_MS && now - askedAt < PAGE_ASKS_MS;
      if (lost) command("0 was_execute " + plan.appId, LAUNCH_TIMEOUT_MS, () => undefined);
      deps.setTimeout(function () {
        awaitStart(plan, since, lost ? now : openedAt);
      }, START_POLL_MS);
    } else {
      const { previousPath = "", previousSha256 = "", previousVersion } = plan;
      installStaged(previousPath, previousSha256, previousVersion, function (code) {
        const back = function (): void {
          running = false;
          setStep("failed", code ?? "UPDATE_ROLLED_BACK");
        };
        writeResult(plan, false, code ?? "UPDATE_ROLLED_BACK");
        if (code) back();
        else command("0 was_execute " + plan.appId, LAUNCH_TIMEOUT_MS, back);
      });
    }
  };
  const finish = function (plan: UpdatePlan): void {
    remember(plan, true);
    writeResult(plan, true, null);
    removeFile(plan.stagedPath);
    removeFile(deps.paths.plan);
    removeFile(deps.paths.signature);
    removeFile(lockOf(plan));
    setStep("opening");
    command("0 was_execute " + plan.appId, LAUNCH_TIMEOUT_MS, function () {
      if (plan.previousPath !== undefined) {
        awaitStart(plan, deps.now());
        return;
      }
      running = false;
      setStep("done");
    });
  };
  // The store first; once it is gone its files in the shared folder, then this package itself,
  // last: its own uninstall ends this service.
  const removeStore = function (plan: RemovePlan): void {
    setStep("removing");
    command("0 vd_appuninstall " + STORE_PACKAGE_ID, PACKAGE_TIMEOUT_MS, function (code) {
      if (code) {
        fail(plan, code);
        return;
      }
      remember(plan, true);
      [
        deps.paths.plan,
        deps.paths.signature,
        deps.paths.result,
        deps.paths.notice,
        lockOf(plan)
      ].forEach(removeFile);
      storeGone = true;
      setStep("removed");
      removeSelf();
    });
  };
  const removeSelf = function (): void {
    command("0 vd_appuninstall " + HELPER_PACKAGE_ID, PACKAGE_TIMEOUT_MS, function (code) {
      running = false;
      if (code) setStep("failed", code);
      else deps.exit();
    });
  };
  // Two instances of the service (or an app holding the port) must not install at once: whoever
  // creates the plan's lock file runs it; a lock older than a quarter of an hour is left over. Each
  // plan has its own: one left by a power cut does not hold up the update tried again after it.
  const acquire = function (plan: Plan): boolean {
    const lockFile = lockOf(plan);
    makeFolders(deps.paths.dir);
    try {
      if (deps.now() - fs.lstatSync(lockFile).mtime.getTime() > LOCK_STALE_MS) removeFile(lockFile);
    } catch {
      // No lock yet.
    }
    try {
      fs.closeSync(fs.openSync(lockFile, "wx", 384));
      return true;
    } catch {
      return false;
    }
  };
  const run = function (): void {
    if (running) return;
    if (storeGone) {
      // The TV kept this package: tried again.
      running = true;
      setStep("removing");
      removeSelf();
      return;
    }
    lookedAt = readSmallFile(deps.paths.signature);
    const accepted = keys
      ? acceptPlan(keys, deps.paths, deps.now(), deps.storeVersion(), function (plan) {
          return landUntil[lockOf(plan)] !== undefined;
        })
      : "PLAN_MISSING";
    // The TV can keep this service running between two updates: a new plan runs, and a start
    // after the store opened again finds the plan used up, with nothing to show for it.
    if (accepted === "PLAN_DONE" || (accepted === "PLAN_MISSING" && state.step === "done")) {
      setStep("done");
      return;
    }
    if (typeof accepted === "string") {
      setStep("failed", accepted);
      return;
    }
    const plan = accepted;
    if (!acquire(plan)) {
      // Another instance runs it, or something holds its lock: the page shows it.
      setStep("failed", "BUSY");
      return;
    }
    running = true;
    current = plan;
    state.version = plan.version;
    if (plan.kind === "remove") {
      removeStore(plan);
      return;
    }
    setStep("installing");
    if (plan.previousPath !== undefined && sha256Of(plan.previousPath) !== plan.previousSha256) {
      fail(plan, "DAMAGED_PACKAGE");
      return;
    }
    awaitVersion(plan.version, landUntil[lockOf(plan)] ?? 0, function (missing) {
      if (!missing) {
        if (copyFile !== null) removeFile(copyFile);
        finish(plan);
        return;
      }
      installAt = deps.now();
      installStaged(plan.stagedPath, plan.stagedSha256, plan.version, function (code) {
        if (code) fail(plan, code);
        else finish(plan);
      });
    });
  };
  // Tizen 6.0 tells a service that is loaded nothing of a later launch: after an update this one
  // still says "done" to the page that the next plan opened. So the page's question starts that plan.
  const runNewPlan = function (): void {
    if (running) return;
    const signature = readSmallFile(deps.paths.signature);
    if (signature !== null && signature !== lookedAt) run();
  };
  // For the instance that has just got the port, before it answers: a lock that is there then is of
  // one that ended during its install (a crash, a power cut), and the update can go on. The TV may
  // still be at that install: until LAND_MS after its start, the new version is waited for first.
  // An install from before the TV's own start ended with it.
  const dropOldLocks = function (): void {
    if (running) return;
    try {
      fs.readdirSync(deps.paths.dir)
        .filter(function (name) {
          return /^run-.*\.lock$/.test(name);
        })
        .forEach(function (name) {
          const lock = path.join(deps.paths.dir, name);
          const began = Math.min(fs.lstatSync(lock).mtime.getTime(), deps.now());
          const bootedAt = deps.now() - deps.uptime() * 1000;
          landUntil[lock] = began < bootedAt ? 0 : began + LAND_MS;
          removeFile(lock);
        });
    } catch {
      // No folder yet.
    }
  };
  // Ends the service once nobody asked anything for a minute and nothing is being installed.
  const watchIdle = function (): void {
    deps.setTimeout(function () {
      if (!running && deps.now() - askedAt >= IDLE_END_MS) deps.exit();
      else watchIdle();
    }, IDLE_END_MS);
  };

  return {
    handle: function (request, response) {
      askedAt = deps.now();
      const origin = request.headers.origin ?? "";
      if (!isLoopback(request) || /^https?:/i.test(origin)) {
        send(response, 403, { returnValue: false });
        return;
      }
      const url = request.url ?? "";
      const route = url.split("?")[0];
      const given = /[?&]token=([^&]*)/.exec(url);
      // Retry and Close act on the plan: only for the page built with its
      // token, never another app that reaches the port.
      if (
        (route === "/retry" || route === "/close") &&
        !sameSecret(current && keys ? keys.token : "", given ? given[1] : "")
      ) {
        send(response, 403, { returnValue: false });
        return;
      }
      if (route === "/state" && request.method === "GET") {
        if (!answeredAt) {
          answeredAt = deps.now();
          pageAt = Number((/[?&]page=([0-9]{1,15})(&|$)/.exec(url) || [])[1]) || 0;
          tried = (/[?&]tried=([a-z0-9.,-]{1,200})(&|$)/.exec(url) || [])[1] || "";
        }
        runNewPlan();
        send(response, 200, {
          returnValue: true,
          step: state.step,
          version: state.version,
          errorCode: state.errorCode
        });
      } else if (route === "/retry" && request.method === "POST") {
        run();
        send(response, 200, { returnValue: true });
      } else if (route === "/close" && request.method === "POST") {
        send(response, 200, { returnValue: true });
      } else {
        send(response, 404, { returnValue: false });
      }
    },
    run: run,
    dropOldLocks: dropOldLocks,
    watchIdle: watchIdle,
    state: function () {
      return state;
    }
  };
}

let updater: Updater | null = null;
let server: http.Server | null = null;

/**
 * Only the instance that holds the port runs the plan. The page may start the
 * service more than once (Tizen 9 acknowledges a start that has not run yet,
 * so the next method is tried), and two instances must never install at the
 * same time.
 */
export function start(options?: {
  updater?: Pick<Updater, "run" | "handle"> & Partial<Pick<Updater, "watchIdle" | "dropOldLocks">>;
  port?: number;
}): void {
  const settings = options ?? {};
  const fresh = updater === null;
  const active = updater ?? settings.updater ?? createUpdater();
  updater = active as Updater;
  if (fresh && active.watchIdle) active.watchIdle();
  if (server) {
    active.run();
    return;
  }
  const listener = http.createServer(function (request, response) {
    active.handle(request, response);
  });
  server = listener;
  listener.on("error", function () {
    // Another instance holds the port, or an app took it first. The plan still runs once: the
    // lock file keeps two instances from installing together.
    server = null;
    active.run();
  });
  listener.listen(
    settings.port === undefined ? HELPER_PORT : settings.port,
    "127.0.0.1",
    function () {
      if (active.dropOldLocks) active.dropOldLocks();
      active.run();
    }
  );
}

export function onStart(): void {
  start();
}

// A launch of the service while it still runs comes here, not to onStart: on Tizen 10 it stays
// loaded in the shared web service process after an update, and the next update launches it so.
export function onRequest(): void {
  start();
}

export function onStop(): void {
  if (server) server.close();
  server = null;
}

export function onExit(): void {
  onStop();
}
