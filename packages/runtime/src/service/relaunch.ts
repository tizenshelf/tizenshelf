// SPDX-License-Identifier: GPL-3.0-only
// Relaunches the app with DevTools through the TV's own sdbd, then drives it (spike V4, tightened).

import { debugCommand, type SdbOptions } from "@tizenshelf/core/dist/sdb";
import type { WebSocketClient } from "@tizenshelf/core/dist/websocket";
import { startSession } from "./cdp";
import type { Logger } from "./log";

export interface RelaunchDeps {
  /** "<packageId>.App" */
  appId: string;
  /** The TV's Tizen version ("6.0"), or null when the TV does not say. */
  platformVersion: string | null;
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
  /** Called when a start is over: it failed (after onFailure), or the app it started has ended. */
  onIdle(): void;
}

export interface Relauncher {
  /** Starts a relaunch unless one is under way. Resolves when the session is attached or the attempt failed. */
  request(): Promise<void>;
  isBusy(): boolean;
  /** Whether DevTools drives the app now: it only needs to come to the front. */
  isAttached(): boolean;
  /**
   * What a page of the app that asks how it starts is told while a relaunch is under way, null when
   * none is: "leave" before sdbd started it (a page from the app list, which must go first), else
   * "attach" (the page sdbd started).
   */
  pageAsks(): "attach" | "leave" | null;
  /**
   * Ends the relaunch under way unless a page was already told to attach: before sdbd starts the
   * app nothing starts, after it the page it started is told to leave.
   */
  cancel(): void;
}

// Short looks at the app's state: each one the app has left, or DevTools has its page, sooner is
// that much sooner to the site.
const EXIT_POLL_MS = 50;
const ATTACH_POLL_MS = 50;
const DEBUG_TIMEOUT_MS = 30000;
const CLOSE_SETTLE_MS = 1000;
const PORT = /port[^0-9]*(\d+)/i;
const ENDED = "APP_ENDED";
const CANCELLED = "CANCELLED";

interface DebugTarget {
  type?: unknown;
  webSocketDebuggerUrl?: unknown;
}

export function createRelauncher(deps: RelaunchDeps): Relauncher {
  // idle; leave: waits for the app to leave; debug: sdbd starts it; attached: DevTools drives it
  let phase: "idle" | "leave" | "debug" | "attached" = "idle";
  // a page was told to attach: from then on the start goes on
  let told = false;
  let cancelled = false;

  function unlessCancelled(): void {
    if (cancelled) throw new Error(CANCELLED);
  }

  // sdbd refuses "debug" while the app runs: this waits until the app's page has left (it leaves
  // once the store covers it), however long that takes. An app list the TV refuses is a failure.
  function waitForExit(): Promise<void> {
    return isRunning().then(function (running) {
      return running ? deps.sleep(EXIT_POLL_MS).then(waitForExit) : undefined;
    });
  }

  function isRunning(): Promise<boolean> {
    return deps.listRunningApps().then(
      function (running) {
        return running.some((id) => id === deps.appId);
      },
      function () {
        throw new Error("APP_LIST");
      }
    );
  }

  function findTarget(port: string): Promise<string> {
    function attempt(): Promise<string> {
      return deps.getJson("http://127.0.0.1:" + port + "/json").then(function (list) {
        const targets = Array.isArray(list) ? (list as DebugTarget[]) : [];
        const page = targets.find(
          (target) => target.type === "page" && typeof target.webSocketDebuggerUrl === "string"
        );
        if (page) return page.webSocketDebuggerUrl as string;
        return retry();
      }, retry);
    }
    // DevTools has the page once the app has loaded it; an app that ended has none to give. It
    // was left (Back on its start screen) or ended by the TV: no failure to bring back.
    function retry(): Promise<string> {
      return deps
        .sleep(ATTACH_POLL_MS)
        .then(isRunning)
        .then(function (running) {
          if (!running) throw new Error(ENDED);
          return attempt();
        });
    }
    return attempt();
  }

  // The app ends a moment after its DevTools session closes: looked at once it has had the time.
  function failIfRunning(): Promise<void> {
    return deps
      .sleep(CLOSE_SETTLE_MS)
      .then(isRunning)
      .then(function (running) {
        // a new start under way tells its own page
        if (running && phase === "idle") deps.onFailure("CDP_CLOSED");
        else deps.log("cdp-close-before-load", { running: running });
      })
      .catch(function (error: unknown) {
        deps.log("relaunch-failed", { reason: (error as Error).message });
      });
  }

  function ended(): void {
    if (phase === "idle") deps.onIdle();
  }

  function run(): Promise<void> {
    return waitForExit()
      .then(function () {
        unlessCancelled();
        phase = "debug";
        deps.log("debug-command");
        return deps.sdbShell(debugCommand(deps.appId, deps.platformVersion), {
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
        // the page sdbd started is told to leave as it asks: done once it has
        if (cancelled)
          return waitForExit().then(function (): never {
            throw new Error(CANCELLED);
          });
        return deps.connect(url);
      })
      .then(function (client) {
        phase = "attached";
        client.onClose(function () {
          deps.log("cdp-close");
          phase = "idle";
          // Closed after a load, or with the app ended: the person left it. Closed before a load
          // with the app still running: its page waits for a site that never comes.
          if (loaded()) ended();
          else void failIfRunning().then(ended);
        });
        const loaded = startSession({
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
      return phase !== "idle";
    },
    isAttached: function () {
      return phase === "attached";
    },
    pageAsks: function () {
      if (phase === "idle") return null;
      if (phase === "leave" || cancelled) return "leave";
      told = true;
      return "attach";
    },
    cancel: function () {
      if (phase === "leave" || (phase === "debug" && !told)) cancelled = true;
    },
    request: function () {
      if (phase !== "idle") {
        deps.log("relaunch-ignored", { reason: "busy" });
        // The page that asked is waiting: tell it, so it does not hang on "Starting".
        deps.onFailure("BUSY");
        return Promise.resolve();
      }
      phase = "leave";
      told = false;
      cancelled = false;
      return run().catch(function (error: unknown) {
        phase = "idle";
        const code = (error as { code?: string }).code ?? (error as Error).message;
        deps.log("relaunch-failed", { reason: code });
        if (code !== ENDED && code !== CANCELLED) deps.onFailure(code);
        ended();
      });
    }
  };
}
