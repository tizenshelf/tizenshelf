// SPDX-License-Identifier: GPL-3.0-only
// The entry points Tizen calls on the store's service: onStart, onRequest, onStop, onExit.

import * as fs from "fs";
import * as path from "path";
import { createRoots } from "@tizenshelf/core/dist/roots";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { runtimeFiles } from "@tizenshelf/runtime/build/files";
import { createLogSink } from "@tizenshelf/runtime/build/service/log";
import { createAppCheck, type AppCheck } from "./app-check";
import { API_PORT } from "./api";
import { createFetch } from "./catalog-sync";
import { readWidgetVersion } from "./jobs";
import { startStore, type RunningStore } from "./controller";
import { NOTICE_FILE } from "./notice-file";
import { tellTwin } from "./port";
import { findDataDir } from "./private-data";
import { createTizenFacade, locateDataDir } from "./tizen-facade";
import { hasOwnAddress, tvName } from "./tv-rest";
import { testConfig } from "./test-config";

const STAGE_DIR = "/home/owner/share/tmp/sdk_tools";
const sink = createLogSink(function () {
  return new Date().getTime();
});
// Only told, never held back: the service ends as before (from Node 12.17 on; older ones tell nothing).
process.on("uncaughtExceptionMonitor", function (error) {
  sink.log("service-crash", error.stack);
});
let store: RunningStore | null = null;
// The private folder, once it is known.
let folder: string | null = null;
let starting = false;
let stopped = false;
// Counts the starts: one that waits for the port gives up when another start follows it.
let lastStart = 0;
// The next request starts the store: its start failed, or the service ended itself (end).
let startOnRequest = false;
// The service sits in <widget>/service/; the widget's own files are one folder up.
const WIDGET_DIR = path.join(__dirname, "..");
// Read as this code loads: code that outlives its package's update still knows it is the old one.
const LOADED_VERSION = readWidgetVersion(WIDGET_DIR);
const CONFIG = path.join(WIDGET_DIR, "config.xml");

// A TV never gets new root certificates: the store brings them (ca/README.md). The list of Node 4
// is from 2016, so there they serve from the start.
const roots = createRoots(
  function () {
    try {
      const text = fs.readFileSync(path.join(WIDGET_DIR, "ca", "roots.pem"), "utf8");
      return text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
    } catch {
      return [];
    }
  },
  Number(/^v?(\d+)/.exec(process.version)?.[1] ?? "0") < 8
);

function startFailed(event: string, detail?: string): void {
  starting = false;
  startOnRequest = true;
  sink.log(event, detail);
}

export function onStart(): void {
  if (store !== null || starting) return;
  startOnRequest = false;
  stopped = false;
  starting = true;
  const facade = createTizenFacade(typeof tizen === "undefined" ? undefined : tizen);
  locateDataDir(facade, findDataDir).then(
    function (dataDir) {
      if (dataDir === null) {
        // No private folder, no store: it never falls back to a shared one.
        startFailed("data-dir-unavailable");
        return;
      }
      sink.attach(dataDir);
      folder = dataDir;
      begin(dataDir, facade);
    },
    function (error: unknown) {
      startFailed("service-start-failed", String(error));
    }
  );
}

function begin(dataDir: string, facade: ReturnType<typeof createTizenFacade>): void {
  const widgetDir = WIDGET_DIR;
  lastStart += 1;
  const thisStart = lastStart;
  endWithPackage();
  const test = testConfig();
  let started: ReturnType<typeof startStore>;
  try {
    started = startStore({
      dataDir: dataDir,
      widgetDir: widgetDir,
      fetch: createFetch(roots),
      tizen: facade,
      sdb: { packageCommand: packageCommand, sdbShell: sdbShell },
      runtime: function () {
        return runtimeFiles(path.join(widgetDir, "runtime"));
      },
      stageDir: STAGE_DIR,
      noticeFile: NOTICE_FILE,
      now: function () {
        return new Date();
      },
      log: sink.log,
      hasOwnAddress: function () {
        return hasOwnAddress();
      },
      tvName: function () {
        return tvName();
      },
      ...(test ? { mirrors: test.mirrors, root: test.root, tickMs: test.tickMs } : {}),
      wanted: function () {
        if (stopped || thisStart !== lastStart) return false;
        // Waiting code that outlived its package's update must not run the store.
        const installed = readWidgetVersion(widgetDir);
        if (!installed || installed === LOADED_VERSION) return true;
        end();
        return false;
      },
      onLate: function (late) {
        // The port was held and has become free: the store starts then.
        if (stopped) late.stop();
        else store = late;
      }
    });
  } catch (error) {
    // A start that throws before it returns must not leave the service "starting" for good.
    startFailed("service-start-failed", String(error));
    return;
  }
  started.then(
    function (running) {
      starting = false;
      if (stopped) {
        // The service was stopped while it was starting: nothing may keep running.
        if (running) running.stop();
        return;
      }
      store = running;
      tellOpened();
      sink.log("service-start", { node: process.version, owner: running !== null });
    },
    function (error: unknown) {
      startFailed("service-start-failed", String(error));
    }
  );
}

// Tizen 6.0 runs a web service inside the TV's shared web service process, and keeps it loaded when
// its package is updated or removed: the old code keeps the port and the person's key in memory, and
// the page of the store that is installed next talks to it.
function endWithPackage(): void {
  fs.unwatchFile(CONFIG);
  fs.watchFile(CONFIG, { persistent: false, interval: 2000 }, function (now, before) {
    const installed = readWidgetVersion(WIDGET_DIR);
    if (now.ino === before.ino && installed === LOADED_VERSION) return;
    sink.log("service-replaced", installed);
    end();
  });
}

function requested(): { command?: string; caller?: string } {
  try {
    if (typeof tizen === "undefined") return {};
    const request = tizen.application.getCurrentApplication().getRequestedAppControl();
    const command = request.appControl.data.find((item) => item.key === "cmd")?.value[0];
    return { command: command, caller: request.callerAppId };
  } catch {
    return {};
  }
}

// The package of an app that asked as it opened ("" when the TV does not name it), until the store
// knows: this one, or a twin that has the port.
let opened: string | undefined;
function tellOpened(): void {
  if (opened === undefined || starting || folder === null) return;
  if (!store) void tellTwin(folder, API_PORT, opened);
  else if (opened) store.opened(opened);
  opened = undefined;
}

// Ends the service an app's check started; a TV that keeps it all the same starts it again on request.
function end(): void {
  sink.log("service-end");
  onStop();
  startOnRequest = true;
  check = newCheck();
  try {
    if (typeof tizen !== "undefined") tizen.application.getCurrentApplication().exit();
  } catch (error) {
    sink.log("service-end-failed", String(error));
  }
}

function newCheck(): AppCheck {
  return createAppCheck({
    store: () => store,
    end: end,
    later: function (fn, ms) {
      setTimeout(fn, ms);
    }
  });
}
let check = newCheck();

export function onRequest(): void {
  // The page starts the service by app control, and an app its check for updates.
  const { command, caller } = requested();
  sink.log("request", command === "check" ? command : undefined);
  if (startOnRequest) onStart();
  check.request(command);
  if (command === "check") opened = caller?.split(".")[0] ?? "";
  tellOpened();
  // A retry of the installer reopens the page: the look for its handoff starts again.
  if (store) store.checkHandoff();
}

export function onStop(): void {
  stopped = true;
  fs.unwatchFile(CONFIG);
  if (store) store.stop();
  store = null;
}

export function onExit(): void {
  sink.log("service-exit");
  onStop();
}
