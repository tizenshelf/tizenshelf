// The store's updater helper service: installs a staged store update, opens the store again, removes itself.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// The store cannot outlive the install of its own package, so it hands the
// install to this small package: install the staged update, record the
// result, open the store again, then remove this package. On failure the
// package stays so the user can try again.
//
// Starting the helper puts the store in the background, where the TV freezes
// its page and its services. The store therefore builds this package with the
// plan inside it (service/plan.json): which package to install, from which
// staged file and with which SHA-256, and the token the page built with it
// sends on /retry and /close. Nothing outside the package can change the plan. The token is
// not a secret from other apps (the package sits readable in the shared folder while it
// installs); it only keeps a page that is not ours from driving a retry, which re-runs the
// same sha-checked install.
// The helper's own progress and the result are files under /home/owner/share,
// which every app of this user can read.

import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import { packageCommand, type PackageResult, type SdbOptions } from "@tizenshelf/core/dist/sdb";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";

export interface UpdatePlan {
  planId: string;
  packageId: string;
  appId: string;
  stagedPath: string;
  stagedSha256: string;
  token: string;
  /** The widget version being installed, for the result. */
  version: string;
}

export interface UpdaterPaths {
  plan: string;
  dir: string;
  result: string;
  staging: string;
}

export interface UpdaterState {
  step: "starting" | "installing" | "opening" | "done" | "failed";
  errorCode: string | null;
  version: string | null;
}

export interface UpdaterDeps {
  sdb: { packageCommand(command: string, options?: SdbOptions): Promise<PackageResult> };
  paths: UpdaterPaths;
  setTimeout: (fn: () => void, ms: number) => unknown;
  now: () => number;
}

export const HELPER_PORT = 2791;
export const HELPER_PACKAGE_ID = "TizenShlfU";
export const STORE_PACKAGE_ID = "TizenShelf";
export const DEFAULT_PATHS: UpdaterPaths = {
  plan: path.join(__dirname, "plan.json"),
  dir: "/home/owner/share/tizenshelf-updater",
  result: "/home/owner/share/tizenshelf-updater/result.json",
  staging: "/home/owner/share/tmp/sdk_tools"
};
const PACKAGE_TIMEOUT_MS = 180000;
const LAUNCH_TIMEOUT_MS = 30000;
// Time for the reopened store to start before this package removes itself.
const SELF_REMOVE_DELAY_MS = 15000;
const LOCK_STALE_MS = 15 * 60 * 1000;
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

/** The plan if it is well formed and names only what the helper may touch; otherwise null. */
export function validPlan(value: unknown, paths: UpdaterPaths): UpdatePlan | null {
  if (typeof value !== "object" || value === null) return null;
  const plan = value as Record<string, unknown>;
  const staged = text(plan.stagedPath);
  const valid =
    /^[A-Za-z0-9._-]{1,80}$/.test(text(plan.planId)) &&
    plan.packageId === STORE_PACKAGE_ID &&
    plan.appId === STORE_PACKAGE_ID + ".App" &&
    /^[0-9a-f]{64}$/.test(text(plan.stagedSha256)) &&
    /^[0-9a-f]{32}$/.test(text(plan.token)) &&
    /^[0-9A-Za-z.+-]{1,40}$/.test(text(plan.version)) &&
    staged.startsWith(paths.staging + "/") &&
    /^[A-Za-z0-9._-]+\.wgt$/.test(staged.slice(paths.staging.length + 1));
  return valid ? (plan as unknown as UpdatePlan) : null;
}

function readJson(file: string): unknown {
  try {
    // Any app can leave a link or a FIFO where a result was: only a small plain file is read.
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 65536) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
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
  state(): UpdaterState;
}

export function createUpdater(options?: Partial<UpdaterDeps>): Updater {
  const settings = options ?? {};
  const deps: UpdaterDeps = {
    sdb: settings.sdb ?? { packageCommand: packageCommand },
    paths: settings.paths ?? DEFAULT_PATHS,
    setTimeout:
      settings.setTimeout ??
      function (fn, ms) {
        return setTimeout(fn, ms);
      },
    now:
      settings.now ??
      function () {
        return new Date().getTime();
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
  let current: UpdatePlan | null = null;

  const setStep = function (step: UpdaterState["step"], errorCode?: string): void {
    state.step = step;
    state.errorCode = errorCode ?? null;
  };
  const command = function (
    line: string,
    timeoutMs: number,
    done: (code: string | null) => void
  ): void {
    deps.sdb.packageCommand(line, { timeoutMs: timeoutMs }).then(
      function (result) {
        done(result.ok ? null : (result.code ?? "INSTALL_FAILED"));
      },
      function () {
        done("INSTALL_FAILED");
      }
    );
  };
  const writeResult = function (plan: UpdatePlan, ok: boolean, code: string | null): void {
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
          at: deps.now()
        })
      );
    } catch {
      // The store then reports the outcome from its own version number.
    }
  };
  const lockOf = function (plan: UpdatePlan): string {
    return deps.paths.dir + "/run-" + plan.planId + ".lock";
  };
  const fail = function (plan: UpdatePlan, code: string): void {
    running = false;
    removeFile(lockOf(plan));
    writeResult(plan, false, code);
    setStep("failed", code);
  };
  const stagedMatches = function (plan: UpdatePlan): boolean {
    try {
      return sha256Hex(fs.readFileSync(plan.stagedPath)) === plan.stagedSha256;
    } catch {
      return false;
    }
  };
  const finish = function (plan: UpdatePlan): void {
    writeResult(plan, true, null);
    removeFile(plan.stagedPath);
    removeFile(lockOf(plan));
    setStep("opening");
    command("0 was_execute " + plan.appId, LAUNCH_TIMEOUT_MS, function () {
      deps.setTimeout(function () {
        setStep("done");
        // Removing this package ends this service, so it is the last step.
        command("0 vd_appuninstall " + HELPER_PACKAGE_ID, PACKAGE_TIMEOUT_MS, function () {
          // Nothing more to do either way.
        });
      }, SELF_REMOVE_DELAY_MS);
    });
  };
  // Two instances of the service (or an app holding the port) must not install at once: whoever
  // creates the plan's lock file runs it; a lock older than a quarter of an hour is left over. Each
  // plan has its own: one left by a power cut does not hold up the update tried again after it.
  const acquire = function (plan: UpdatePlan): boolean {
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
    const plan = validPlan(readJson(deps.paths.plan), deps.paths);
    if (!plan) {
      setStep("failed", "PLAN_MISSING");
      return;
    }
    // The plan is built into this package and stays after it succeeded: run
    // again (a second start of this service), it would find the staged
    // package gone and overwrite the good result with a failure.
    const done = readJson(deps.paths.result) as { ok?: unknown; planId?: unknown } | null;
    if (done?.ok === true && done.planId === plan.planId) {
      setStep("done");
      return;
    }
    if (!acquire(plan)) return;
    running = true;
    current = plan;
    state.version = plan.version;
    setStep("installing");
    // The staged file sits in a folder other apps can write to.
    if (!stagedMatches(plan)) {
      fail(plan, "DAMAGED_PACKAGE");
      return;
    }
    installAt = deps.now();
    command(
      "0 vd_appinstall " + plan.packageId + " " + plan.stagedPath,
      PACKAGE_TIMEOUT_MS,
      function (code) {
        if (code) fail(plan, code);
        else finish(plan);
      }
    );
  };

  return {
    handle: function (request, response) {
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
        !sameSecret(current ? current.token : "", given ? given[1] : "")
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
  updater?: Pick<Updater, "run" | "handle">;
  port?: number;
}): void {
  const settings = options ?? {};
  const active = updater ?? settings.updater ?? createUpdater();
  updater = active as Updater;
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
      active.run();
    }
  );
}

export function onStart(): void {
  start();
}

export function onStop(): void {
  if (server) server.close();
  server = null;
}

export function onExit(): void {
  onStop();
}
