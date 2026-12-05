// SPDX-License-Identifier: GPL-3.0-only
// Relaunches the app with DevTools through the TV's own sdbd, then drives it (spike V4, tightened).

import type { SdbOptions } from "@tizenshelf/core/dist/sdb";
import type { WebSocketClient } from "@tizenshelf/core/dist/websocket";
import { startSession } from "./cdp";
import type { Logger } from "./log";

export interface RelaunchDeps {
  /** "<packageId>.App" */
  appId: string;
  config: { websiteURL: string; userAgent: string | null; evaluateScriptOnDocumentStart: boolean };
  /** The text of the module's main script. */
  readScript(): string;
  sdbShell(command: string, options?: SdbOptions): Promise<string>;
  /** The app ids that are running now. */
  listRunningApps(): Promise<string[]>;
  getJson(url: string): Promise<unknown>;
  connect(url: string): Promise<WebSocketClient>;
  sleep(ms: number): Promise<void>;
  log: Logger;
  /** Test builds only: told the DevTools port of the relaunched app. */
  onPort?: (port: number) => void;
  /** Called when a relaunch fails: the app is not running with DevTools. */
  onFailure(reason: string): void;
}

export interface Relauncher {
  /** Starts a relaunch unless one is under way. Resolves when the session is attached or the attempt failed. */
  request(): Promise<void>;
  isBusy(): boolean;
}

// Short polls: each one the app has left, or DevTools has its page, sooner is that much sooner
// to the site. The limits stay 3 s and 5 s.
const EXIT_POLL_MS = 50;
const EXIT_POLLS = 60;
const ATTACH_POLL_MS = 50;
const ATTACH_POLLS = 100;
const DEBUG_TIMEOUT_MS = 30000;
const PORT = /port[^0-9]*(\d+)/i;

interface DebugTarget {
  type?: unknown;
  webSocketDebuggerUrl?: unknown;
}

export function createRelauncher(deps: RelaunchDeps): Relauncher {
  let busy = false;

  // sdbd refuses "debug" while the app runs, and the page needs a moment to leave.
  function waitForExit(): Promise<void> {
    function poll(left: number): Promise<void> {
      if (left <= 0) return Promise.resolve();
      return deps.listRunningApps().then(
        function (running) {
          if (!running.some((id) => id === deps.appId)) return undefined;
          return deps.sleep(EXIT_POLL_MS).then(function () {
            return poll(left - 1);
          });
        },
        function () {
          // No list to wait on: give the page a short, fixed moment instead.
          return deps.sleep(400);
        }
      );
    }
    return poll(EXIT_POLLS);
  }

  function findTarget(port: string): Promise<string> {
    function attempt(left: number): Promise<string> {
      return deps.getJson("http://127.0.0.1:" + port + "/json").then(
        function (list) {
          const targets = Array.isArray(list) ? (list as DebugTarget[]) : [];
          const page = targets.find(
            (target) => target.type === "page" && typeof target.webSocketDebuggerUrl === "string"
          );
          if (page) return page.webSocketDebuggerUrl as string;
          return retry(left);
        },
        function () {
          return retry(left);
        }
      );
    }
    function retry(left: number): Promise<string> {
      if (left <= 1) return Promise.reject(new Error("CDP_NO_TARGET"));
      return deps.sleep(ATTACH_POLL_MS).then(function () {
        return attempt(left - 1);
      });
    }
    return attempt(ATTACH_POLLS);
  }

  function run(): Promise<void> {
    return waitForExit()
      .then(function () {
        deps.log("debug-command");
        return deps.sdbShell("0 debug " + deps.appId, {
          timeoutMs: DEBUG_TIMEOUT_MS,
          doneMarker: PORT
        });
      })
      .then(function (output) {
        const match = PORT.exec(output);
        if (!match) throw new Error("SDB_NO_PORT");
        deps.log("debug-attached");
        if (deps.onPort) deps.onPort(Number(match[1]));
        return findTarget(match[1]);
      })
      .then(function (url) {
        return deps.connect(url);
      })
      .then(function (client) {
        client.onClose(function () {
          deps.log("cdp-close");
          busy = false;
        });
        startSession({
          client: client,
          websiteURL: deps.config.websiteURL,
          userAgent: deps.config.userAgent,
          script: deps.readScript(),
          atDocumentStart: deps.config.evaluateScriptOnDocumentStart,
          log: deps.log
        });
      });
  }

  return {
    isBusy: function () {
      return busy;
    },
    request: function () {
      if (busy) {
        deps.log("relaunch-ignored", { reason: "busy" });
        // The page that asked is waiting: tell it, so it does not hang on "Starting".
        deps.onFailure("BUSY");
        return Promise.resolve();
      }
      busy = true;
      return run().catch(function (error: unknown) {
        busy = false;
        const code = (error as { code?: string }).code ?? (error as Error).message;
        deps.log("relaunch-failed", { reason: code });
        deps.onFailure(code);
      });
    }
  };
}
