// SPDX-License-Identifier: GPL-3.0-only
// Whether the TV's sdbd takes the store's own connection at 127.0.0.1: without it nothing installs.
// One answer for everyone: the page shows it, an install or update is refused by it, and /ready on
// the phone page's port tells it to the installer, whose last step ends on it (docs/handoff.md).

import type { TvAnswer } from "../page/state-types";
import { lanAddress } from "./phone-server";

/**
 * What a TV that lets the store work answers, with its apps (the store is one of them). Its id is no
 * proof: a TV that was switched off and on after its Host PC IP changed gives it, and refuses this
 * question and every install until it restarts (Tizen 9).
 */
export const LIST_APPS = "0 vd_applist";
export const listsApps = (output: string): boolean => output.includes("app_tizen_id");

/** The codes of a TV that refused or closed the store's connection. */
export const isRefusal = (code: unknown): boolean =>
  code === "SDB_UNREACHABLE" || code === "SDB_CLOSED";

const PROBE_TIMEOUT_MS = 3000;
const SHARE_MS = 2000;

export interface ReadyDeps {
  /** Runs one command on the TV's own sdbd (the core's sdbShell). */
  sdbShell(command: string, options: { timeoutMs: number }): Promise<string>;
  /** Whether a job waits or runs: sdbd serves one session at a time, and the job needs it. */
  busy(): boolean;
  /** Whether the TV says it has its own address in Developer mode (tv-rest.ts). */
  hasOwnAddress(): Promise<boolean>;
  /** The TV's address on its network, for the code that a phone scans (tests). */
  address?: () => string | null;
  /** The answer is another one than before. */
  changed(answer: TvAnswer | null): void;
  log(event: string, detail?: unknown): void;
  /** How long an answer serves everyone (default 2 s). */
  shareMs?: number;
}

export interface Ready {
  /**
   * Tries the TV now. Null when nothing sure is known: a job runs, or the TV was too slow to say.
   * However many ask, one probe runs at a time and its answer serves everyone for two seconds.
   */
  ask: () => Promise<boolean | null>;
  /** The same, and resolves with the live answer once it is up to date. */
  look: () => Promise<TvAnswer | null>;
  /** The last sure answer; null while there is none. */
  answer: () => TvAnswer | null;
  /** The code with which the TV refuses an install now, or null; asked again unless it is known to take it. */
  refusal: () => Promise<string | null>;
  /** A job failed with `code`: when the TV refused it, nothing is known until the TV is asked again. */
  failed: (code: string) => void;
}

interface Asked {
  takes: Promise<boolean | null>;
  known: Promise<void>;
}

export function createReady(d: ReadyDeps): Ready {
  let shared: Asked | null = null;
  let live: TvAnswer | null = null;
  const know = function (next: TvAnswer | null): void {
    if (JSON.stringify(next) === JSON.stringify(live)) return;
    if (next && next.takes !== live?.takes) d.log("tv-takes-store", next.takes);
    live = next;
    d.changed(next);
  };
  /** The code of the refusal, "" when the TV takes the store, null when it was too slow to say. */
  const probe = function (): Promise<string | null> {
    return d.sdbShell(LIST_APPS, { timeoutMs: PROBE_TIMEOUT_MS }).then(
      function (output) {
        return listsApps(output) ? "" : "SDB_CLOSED";
      },
      function (error: unknown) {
        const code = (error as { code?: unknown }).code;
        if (code === "SDB_TIMEOUT") return null;
        return isRefusal(code) ? String(code) : "SDB_CLOSED";
      }
    );
  };
  const learn = function (code: string | null): Promise<void> | void {
    if (code === null) return;
    if (code === "") {
      know({ takes: true });
      return;
    }
    return d.hasOwnAddress().then(function (own) {
      know({ takes: false, code: code, restart: own, address: (d.address ?? lanAddress)() });
    });
  };
  const start = function (): Asked {
    const code = probe();
    const asked: Asked = {
      takes: code.then(function (said) {
        return said === null ? null : said === "";
      }),
      known: code.then(learn)
    };
    void asked.known.then(function () {
      setTimeout(function () {
        if (shared === asked) shared = null;
      }, d.shareMs ?? SHARE_MS).unref();
    });
    return asked;
  };
  const current = function (): Asked | null {
    if (d.busy()) return null;
    shared = shared ?? start();
    return shared;
  };
  const look = function (): Promise<TvAnswer | null> {
    return (current()?.known ?? Promise.resolve()).then(function () {
      return live;
    });
  };
  return {
    ask: function () {
      return current()?.takes ?? Promise.resolve(null);
    },
    look: look,
    answer: function () {
      return live;
    },
    refusal: function () {
      return (live?.takes ? Promise.resolve(live) : look()).then(function (tv) {
        return tv && !tv.takes ? tv.code : null;
      });
    },
    failed: function (code) {
      if (!isRefusal(code)) return;
      shared = null;
      know(null);
      void look();
    }
  };
}
