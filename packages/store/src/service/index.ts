// SPDX-License-Identifier: GPL-3.0-only
// The entry points Tizen calls on the store's service: onStart, onRequest, onStop, onExit.

import * as fs from "fs";
import * as path from "path";
import { packageCommand, sdbShell } from "@tizenshelf/core/dist/sdb";
import { runtimeFiles } from "@tizenshelf/runtime/build/files";
import { createLogSink } from "@tizenshelf/runtime/build/service/log";
import { createFetch } from "./catalog-sync";
import { startStore, type RunningStore } from "./controller";
import { NOTICE_FILE } from "./notice-file";
import { findDataDir } from "./private-data";
import { createTizenFacade, locateDataDir } from "./tizen-facade";
import { testConfig } from "./test-config";

const STAGE_DIR = "/home/owner/share/tmp/sdk_tools";
const sink = createLogSink(function () {
  return new Date().getTime();
});
let store: RunningStore | null = null;
let starting = false;
let stopped = false;

// Node 4's own root list is from 2016: the service brings its own for the catalog's https.
function legacyCa(widgetDir: string): string | undefined {
  if (Number(/^v?(\d+)/.exec(process.version)?.[1] ?? "0") >= 8) return undefined;
  try {
    return fs.readFileSync(path.join(widgetDir, "ca", "roots.pem"), "utf8");
  } catch {
    return undefined;
  }
}

export function onStart(): void {
  if (store !== null || starting) return;
  stopped = false;
  starting = true;
  const facade = createTizenFacade(typeof tizen === "undefined" ? undefined : tizen);
  locateDataDir(facade, findDataDir).then(
    function (dataDir) {
      if (dataDir === null) {
        // No private folder, no store: it never falls back to a shared one.
        starting = false;
        sink.log("data-dir-unavailable");
        return;
      }
      sink.attach(dataDir);
      begin(dataDir, facade);
    },
    function (error: unknown) {
      starting = false;
      sink.log("service-start-failed", String(error));
    }
  );
}

function begin(dataDir: string, facade: ReturnType<typeof createTizenFacade>): void {
  // The service sits in <widget>/service/; the widget's own files are one folder up.
  const widgetDir = path.join(__dirname, "..");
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
      ...(test ? { mirrors: test.mirrors, root: test.root } : {}),
      onLate: function (late) {
        // The port was held by another program and has become free: the store starts then.
        if (stopped) late.stop();
        else store = late;
      }
    });
  } catch (error) {
    // A start that throws before it returns must not leave the service "starting" for good.
    starting = false;
    sink.log("service-start-failed", String(error));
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
      sink.log("service-start", { node: process.version, owner: running !== null });
    },
    function (error: unknown) {
      starting = false;
      sink.log("service-start-failed", String(error));
    }
  );
}

export function onRequest(): void {
  // The page starts the service by app control; nothing here depends on the request.
  sink.log("request");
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
