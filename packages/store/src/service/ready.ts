// SPDX-License-Identifier: GPL-3.0-only
// What /ready on the phone page's port answers: whether the TV's sdbd takes the store's own connection
// at 127.0.0.1 now. The installer's last step ends on it (docs/handoff.md).

import { parseDuid } from "@tizenshelf/core/dist/device";

const PROBE_TIMEOUT_MS = 3000;
const SHARE_MS = 2000;

export interface ReadyDeps {
  /** Runs one command on the TV's own sdbd (the core's sdbShell). */
  sdbShell(command: string, options: { timeoutMs: number }): Promise<string>;
  /** Whether a job waits or runs: sdbd serves one session at a time, and the job needs it. */
  busy(): boolean;
  /** How long an answer serves everyone (default 2 s). */
  shareMs?: number;
}

/**
 * Null when nothing sure is known: a job runs, or the TV was too slow to say. However many ask, one
 * probe runs at a time and its answer serves everyone for two seconds.
 */
export function createReady(d: ReadyDeps): () => Promise<boolean | null> {
  let shared: Promise<boolean | null> | null = null;
  const probe = function (): Promise<boolean | null> {
    return d.sdbShell("0 getduid", { timeoutMs: PROBE_TIMEOUT_MS }).then(
      function (output) {
        return parseDuid(output) !== null;
      },
      function (error: unknown) {
        return (error as { code?: unknown }).code === "SDB_TIMEOUT" ? null : false;
      }
    );
  };
  return function () {
    if (d.busy()) return Promise.resolve(null);
    if (!shared) {
      shared = probe();
      void shared.then(function () {
        setTimeout(function () {
          shared = null;
        }, d.shareMs ?? SHARE_MS).unref();
      });
    }
    return shared;
  };
}
