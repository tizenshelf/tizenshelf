// SPDX-License-Identifier: GPL-3.0-only
// The service every packed app runs: the entry point Tizen calls (onStart, onRequest, onStop, onExit).

import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { sdbShell } from "@tizenshelf/core/dist/sdb";
import { connectWebSocket } from "@tizenshelf/core/dist/websocket";
import { makeFolders, SHARED_DIR, writeSafely } from "./files";
import { createLogSink } from "./log";
import { dueNotice } from "./notice";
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
  userAgent: string | null;
  debugStart: boolean;
  moduleVersion: string;
}

const sink = createLogSink(function () {
  return new Date().getTime();
});
let config: AppConfig | undefined;
let relauncher: Relauncher | undefined;
let moduleService: RunningService | undefined;
// The app's private data folder; null until known, and always null when Tizen names none.
let dataDir: string | null = null;
// A start request that came before the folder was known is answered once it is.
let startWaiting = false;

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
  return new Promise(function (resolve, reject) {
    if (typeof tizen === "undefined") {
      reject(new Error("no tizen"));
      return;
    }
    tizen.application.getAppsContext(function (contexts) {
      resolve(contexts.map((context) => context.appId));
    }, reject);
  });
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
    config: {
      websiteURL: app.websiteURL,
      userAgent: app.userAgent,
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
function answer(api: TizenApi, value: string): void {
  try {
    api.application
      .getCurrentApplication()
      .getRequestedAppControl()
      .replyResult([new api.ApplicationControlData("answer", [value])]);
  } catch (error) {
    sink.log("answer-failed", String(error));
  }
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

// Tells the running app about an update through app control; the page has no file access of its own.
function announceNotice(app: AppConfig, dir: string): void {
  /* c8 ignore next 2 -- unreachable: only tizen names the private folder; this narrows the type */
  if (typeof tizen === "undefined") return;
  const version = dueNotice(app.packageId, dir);
  if (version === null) return;
  try {
    const control = new tizen.ApplicationControl(
      "http://tizen.org/appcontrol/operation/view",
      null,
      null,
      null,
      [new tizen.ApplicationControlData("notice", [version])]
    );
    tizen.application.launchAppControl(control, app.packageId + ".App");
    sink.log("notice-sent", { version: version });
  } catch (error) {
    sink.log("notice-failed", String(error));
  }
}

export function onStart(): void {
  try {
    const app = readConfig();
    config = app;
    sink.log("service-start", { node: process.version, entry: app.entryId });
    relauncher = makeRelauncher(app);
    resolvePrivateDir(function (dir) {
      if (dir === null) {
        // No private folder, no module service: it never falls back to a shared one.
        sink.log("module-service-refused", { reason: "data-dir-unavailable" });
        writeStatus(app.packageId, "data-dir-unavailable");
        return;
      }
      makeFolders(dir);
      dataDir = dir;
      sink.attach(dir);
      startModuleService(app, dir);
      if (startWaiting) announceNotice(app, dir);
    });
  } catch (error) {
    sink.log("service-start-failed", String(error));
  }
}

export function onRequest(): void {
  const request = readRequest();
  const command = request?.cmd;
  sink.log("request", { cmd: command ?? null });
  if (request && command === "relaunch-debug") {
    if (config !== undefined && relauncher?.isBusy() === true) {
      // A relaunch under way: this request comes from the very page it launched with DevTools (the
      // store starts the relaunch itself), or from the store while the app already runs. The page
      // stays, and the app comes to the front as it is.
      answer(request.api, "attach");
      sink.log("relaunch-attaching");
      toFront(request.api, config.packageId + ".App");
    } else {
      // Any other page steps aside for the relaunch.
      answer(request.api, "exit");
      if (relauncher) void relauncher.request();
      else sink.log("relaunch-unavailable", { debugStart: config?.debugStart ?? null });
    }
  }
  if (command === "start" && config) {
    if (dataDir === null) startWaiting = true;
    else announceNotice(config, dataDir);
  }
}

export function onStop(): void {
  sink.log("service-stop");
  if (moduleService) moduleService.stop();
}

export function onExit(): void {
  if (moduleService) moduleService.stop();
}
