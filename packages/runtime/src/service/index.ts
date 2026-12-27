// SPDX-License-Identifier: GPL-3.0-only
// The service every packed app runs: the entry point Tizen calls (onStart, onRequest, onStop, onExit).

import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { inTime } from "@tizenshelf/core/dist/in-time";
import { sdbShell } from "@tizenshelf/core/dist/sdb";
import { connectWebSocket } from "@tizenshelf/core/dist/websocket";
import { makeFolders, SHARED_DIR, writeSafely } from "./files";
import { createLogSink } from "./log";
import { dueNotice, knownNotice, noticeFresh } from "./notice";
import { createRelauncher, type Relauncher } from "./relaunch";
import { publishDevtoolsPort } from "./test-status";
import { runModuleService, type RunningService } from "./sandbox";

/** What packModule writes to tizenshelf/app.json. */
export interface AppConfig {
  entryId: string;
  packageId: string;
  kind: string;
  appName: string;
  appPath: string | null;
  websiteURL: string | null;
  main: string | null;
  serviceFile: string | null;
  evaluateScriptOnDocumentStart: boolean;
  keys: string[];
  /** The hosts the catalog entry declares; the guard lets the module service reach these. */
  hosts?: string[];
  debugStart: boolean;
  moduleVersion: string;
}

const sink = createLogSink(function () {
  return new Date().getTime();
});
let config: AppConfig | undefined;
let relauncher: Relauncher | undefined;
let moduleService: RunningService | undefined;
let idleEnd: ReturnType<typeof setTimeout> | undefined;

// A service with nothing of its own to run (a widget's notice service) ends this long after it was
// last asked, as the store's service does after an app's look (app-check.ts): each one is a Node
// process held on the TV. The page starts it again with its next question.
const IDLE_END_MS = 30000;
/** How long the TV has to list the apps that run. */
const LIST_MS = 5000;

function end(): void {
  sink.log("service-idle-end");
  try {
    if (typeof tizen !== "undefined") tizen.application.getCurrentApplication().exit();
  } catch (error) {
    sink.log("service-end-failed", String(error));
  }
}

function endWhenIdle(): void {
  if (config?.serviceFile !== null || relauncher !== undefined) return;
  if (idleEnd !== undefined) clearTimeout(idleEnd);
  idleEnd = setTimeout(end, IDLE_END_MS);
  // The wait alone does not keep a service alive: the TV keeps it, until it ends.
  idleEnd.unref();
}

function platformVersion(): string | null {
  try {
    if (typeof tizen === "undefined") return null;
    const key = "http://tizen.org/feature/platform.version";
    return String(tizen.systeminfo.getCapability(key));
  } catch {
    return null;
  }
}

// Tizen 6.0 hands a service the request that loads it, and loses every later one while it is loaded.
// So there the first question of a site mod's page starts the relaunch too, and the service ends
// once that start is over: the next one loads it again.
function hearsOneRequest(): boolean {
  return platformVersion()?.startsWith("6.0") === true;
}

function readConfig(): AppConfig {
  const file = path.join(__dirname, "..", "tizenshelf", "app.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as AppConfig;
}

function getJson(url: string): Promise<unknown> {
  return new Promise(function (resolve, reject) {
    http
      .get(url, function (response) {
        const chunks: Buffer[] = [];
        response.on("data", function (chunk: Buffer) {
          chunks.push(chunk);
        });
        response.on("end", function () {
          // A body that is not JSON rejects with JSON.parse's own SyntaxError.
          resolve(
            Promise.resolve(Buffer.concat(chunks).toString("utf8")).then(
              (text) => JSON.parse(text) as unknown
            )
          );
        });
      })
      .on("error", reject);
  });
}

function listRunningApps(): Promise<string[]> {
  return inTime(
    LIST_MS,
    new Promise(function (resolve, reject) {
      if (typeof tizen === "undefined") {
        reject(new Error("no tizen"));
        return;
      }
      tizen.application.getAppsContext(function (contexts) {
        resolve(contexts.map((context) => context.appId));
      }, reject);
    })
  );
}

// A failed relaunch brings the app back to the foreground with the reason as launch data;
// the page shows "Could not start" from that. Nothing about it goes to the shared folder.
function relaunchFailed(app: AppConfig, reason: string): void {
  try {
    if (typeof tizen === "undefined") return;
    const control = new tizen.ApplicationControl(
      "http://tizen.org/appcontrol/operation/view",
      null,
      null,
      null,
      [new tizen.ApplicationControlData("error", [reason])]
    );
    tizen.application.launchAppControl(control, app.packageId + ".App");
  } catch (error) {
    sink.log("failure-note-failed", String(error));
  }
}

// TizenBrew's way of running a module service, with the guard around it. It needs the
// private data folder; without one the module service does not start.
function startModuleService(app: AppConfig, dir: string): void {
  if (app.serviceFile === null) return;
  const serviceFile = app.serviceFile;
  sink.log("module-service-start", { file: serviceFile });
  // The sandbox catches what the module throws in a timer. A throw in the callback of a server or a
  // stream comes here: it costs that request, not the service.
  process.on("uncaughtException", function (error) {
    sink.log("module-callback-failed", String(error));
  });
  try {
    const entry = path.join(__dirname, "..", serviceFile);
    moduleService = runModuleService(fs.readFileSync(entry, "utf8"), {
      dataDir: dir,
      moduleDir: path.join(__dirname, "..", "module"),
      hosts: app.hosts ?? [],
      log: function (line) {
        sink.log("guard", line);
      },
      tizen: tizen,
      entryFile: entry
    });
  } catch (error) {
    sink.log("module-service-failed", String(error));
  }
}

function makeRelauncher(app: AppConfig): Relauncher | undefined {
  if (!app.debugStart || app.websiteURL === null || app.main === null) return undefined;
  const scriptPath = path.join(__dirname, "..", app.main);
  return createRelauncher({
    appId: app.packageId + ".App",
    platformVersion: platformVersion(),
    config: {
      websiteURL: app.websiteURL,
      evaluateScriptOnDocumentStart: app.evaluateScriptOnDocumentStart
    },
    readScript: function () {
      return fs.readFileSync(scriptPath, "utf8");
    },
    sdbShell: sdbShell,
    listRunningApps: listRunningApps,
    getJson: getJson,
    connect: connectWebSocket,
    sleep: function (ms) {
      return new Promise(function (resolve) {
        setTimeout(resolve, ms);
      });
    },
    log: sink.log,
    onPort: function (port) {
      publishDevtoolsPort(app.packageId, port, function () {
        return new Date().getTime();
      });
    },
    onFailure: function (reason) {
      relaunchFailed(app, reason);
    },
    onIdle: function () {
      if (hearsOneRequest()) end();
    }
  });
}

// The request that started this call: its "cmd" item, and the TV's API to answer it with.
function readRequest(): { cmd: string | undefined; api: TizenApi } | null {
  if (typeof tizen === "undefined") return null;
  let cmd: string | undefined;
  try {
    const data = tizen.application.getCurrentApplication().getRequestedAppControl().appControl.data;
    cmd = data.find((item) => item.key === "cmd")?.value[0];
  } catch (error) {
    sink.log("request-read-error", String(error));
  }
  return { cmd, api: tizen };
}

// The answer to the app control that started this request (the page waits for it).
function answer(api: TizenApi, value: string[]): void {
  try {
    api.application
      .getCurrentApplication()
      .getRequestedAppControl()
      .replyResult([new api.ApplicationControlData("answer", value)]);
  } catch (error) {
    sink.log("answer-failed", String(error));
  }
}

// What a page about to be relaunched learns with its answer: the update the store named, which it
// offers the next time it opens, and whether the store should look again.
function withNotice(app: AppConfig, value: string): string[] {
  const known = knownNotice(app.packageId);
  const fresh = noticeFresh(new Date().getTime()) ? "fresh" : "stale";
  return [value, fresh].concat(known ? [known.version, known.language] : []);
}

function toFront(api: TizenApi, appId: string): void {
  try {
    api.application.launch(appId);
  } catch (error) {
    sink.log("front-failed", String(error));
  }
}

// What is in the shared folder about this app: a bare state, never a path, port or secret.
function writeStatus(packageId: string, state: string): void {
  const dir = path.join(SHARED_DIR, "status");
  makeFolders(dir);
  writeSafely(
    path.join(dir, packageId + ".json"),
    JSON.stringify({ state: state, at: new Date().getTime() })
  );
}

// The app's private data folder, or null: there is no fallback to a shared one.
function resolvePrivateDir(done: (dir: string | null) => void): void {
  if (typeof tizen === "undefined") {
    done(null);
    return;
  }
  try {
    tizen.filesystem.resolve(
      "wgt-private",
      function (dir) {
        const resolved = decodeURI(dir.toURI()).replace(/^file:\/\//, "");
        done(resolved.startsWith("/") ? resolved : null);
      },
      function () {
        done(null);
      },
      "rw"
    );
  } catch {
    done(null);
  }
}

export function onStart(): void {
  try {
    const app = readConfig();
    config = app;
    sink.log("service-start", { node: process.version, entry: app.entryId });
    relauncher = makeRelauncher(app);
    endWhenIdle();
    resolvePrivateDir(function (dir) {
      if (dir === null) {
        // No private folder, no module service: it never falls back to a shared one.
        sink.log("module-service-refused", { reason: "data-dir-unavailable" });
        writeStatus(app.packageId, "data-dir-unavailable");
        return;
      }
      makeFolders(dir);
      sink.attach(dir);
      startModuleService(app, dir);
    });
  } catch (error) {
    sink.log("service-start-failed", String(error));
  }
}

// The store asks for the DevTools start (opened in the store, or taking over the start from the
// app's page).
function relaunchDebug(api: TizenApi): void {
  if (config !== undefined && relauncher?.isBusy() === true) {
    // A relaunch under way: the store asks again. Once DevTools drives the app, it comes to the
    // front as it is; before that, the start under way brings it.
    answer(api, ["attach"]);
    sink.log("relaunch-attaching");
    if (relauncher.isAttached()) toFront(api, config.packageId + ".App");
    return;
  }
  answer(api, config ? withNotice(config, "exit") : ["exit"]);
  if (relauncher) void relauncher.request();
  else sink.log("relaunch-unavailable", { debugStart: config?.debugStart ?? null });
}

export function onRequest(): void {
  const request = readRequest();
  const command = request?.cmd;
  sink.log("request", { cmd: command ?? null });
  endWhenIdle();
  if (request && command === "begin") {
    // A site mod's page asks how it starts: the page the relaunch started stays and is driven, a
    // page started while the relaunch waits for the app to leave goes too; any other page has no
    // DevTools and hands its start to the store, which asks for the relaunch once it covers the page.
    const asks = relauncher?.pageAsks();
    if (asks) answer(request.api, [asks]);
    else if (relauncher && config) {
      answer(request.api, withNotice(config, "store"));
      if (hearsOneRequest()) void relauncher.request();
    } else {
      answer(request.api, ["fail"]);
      sink.log("relaunch-unavailable", { debugStart: config?.debugStart ?? null });
    }
  }
  if (request && command === "relaunch-debug") relaunchDebug(request.api);
  if (request && command === "cancel") {
    // Back on the store's start screen, or the store took another app's start.
    sink.log("relaunch-cancel");
    if (relauncher) relauncher.cancel();
  }
  // The page asks whether there is an update to offer.
  if (request && command === "notice" && config) {
    answer(request.api, dueNotice(config.packageId, new Date().getTime()));
  }
}

export function onStop(): void {
  sink.log("service-stop");
  if (moduleService) moduleService.stop();
}

export function onExit(): void {
  if (moduleService) moduleService.stop();
}
