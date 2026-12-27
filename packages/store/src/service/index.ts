// SPDX-License-Identifier: GPL-3.0-only
// The entry points Tizen calls on the store's service: onStart, onRequest, onStop, onExit.

import * as fs from "fs";
import * as path from "path";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { runtimeFiles } from "@tizenshelf/runtime/build/files";
import { createLogSink } from "@tizenshelf/runtime/build/service/log";
import { createAppCheck, type AppCheck } from "./app-check";
import { createFetch } from "./catalog-sync";
import { readWidgetVersion } from "./jobs";
import { startStore, type RunningStore } from "./controller";
import { NOTICE_FILE } from "./notice-file";
import { findDataDir } from "./private-data";
import { endWhenReplaced } from "./replaced";
import { createTizenFacade, locateDataDir } from "./tizen-facade";
import { hasOwnAddress, tvName } from "./tv-rest";
import { testConfig } from "./test-config";

const STAGE_DIR = "/home/owner/share/tmp/sdk_tools";
const sink = createLogSink(function () {
  return new Date().getTime();
});
let store: RunningStore | null = null;
let starting = false;
let stopped = false;
// The next request starts the store: its start failed, or the service ended itself (end).
let startOnRequest = false;
// The service sits in <widget>/service/; the widget's own files are one folder up.
const WIDGET_DIR = path.join(__dirname, "..");
// Read as this code loads: code that outlives its package's update still knows it is the old one.
const LOADED_VERSION = readWidgetVersion(WIDGET_DIR);
let watchingVersion = false;

// Node 4's own root list is from 2016: the service brings its own for the catalog's https.
// Node 4 reads only the first certificate of a `ca` string, so each root goes on its own.
function legacyCa(widgetDir: string): string[] | undefined {
  if (Number(/^v?(\d+)/.exec(process.version)?.[1] ?? "0") >= 8) return undefined;
  try {
    const roots = fs.readFileSync(path.join(widgetDir, "ca", "roots.pem"), "utf8");
    return (
      roots.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? undefined
    );
  } catch {
    return undefined;
  }
}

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
      begin(dataDir, facade);
    },
    function (error: unknown) {
      startFailed("service-start-failed", String(error));
    }
  );
}

function begin(dataDir: string, facade: ReturnType<typeof createTizenFacade>): void {
  const widgetDir = WIDGET_DIR;
  const test = testConfig();
  let started: ReturnType<typeof startStore>;
  try {
    started = startStore({
      dataDir: dataDir,
      widgetDir: widgetDir,
      fetch: createFetch(legacyCa(widgetDir)),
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
      handedOver: watchVersion,
      ...(test ? { mirrors: test.mirrors, root: test.root } : {}),
      onLate: function (late) {
        // The port was held by another program and has become free: the store starts then.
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

// Only once the helper has the store's update: the package is about to change under this code.
function watchVersion(): void {
  if (watchingVersion) return;
  watchingVersion = true;
  endWhenReplaced({
    own: LOADED_VERSION,
    installed: function () {
      return readWidgetVersion(WIDGET_DIR);
    },
    end: function (version) {
      watchingVersion = false;
      sink.log("service-replaced", version);
      end();
    },
    gaveUp: function () {
      watchingVersion = false;
    },
    later: function (fn, ms) {
      setTimeout(fn, ms);
    }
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

// The package of an app that asked as it opened, until the store that it started runs.
let opened: string | undefined;
function tellOpened(): void {
  if (!store || !opened) return;
  store.opened(opened);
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
  if (command === "check" && caller) opened = caller.split(".")[0];
  tellOpened();
  // A retry of the installer reopens the page: the look for its handoff starts again.
  if (store) store.checkHandoff();
}

export function onStop(): void {
  stopped = true;
  if (store) store.stop();
  store = null;
}

export function onExit(): void {
  onStop();
}
