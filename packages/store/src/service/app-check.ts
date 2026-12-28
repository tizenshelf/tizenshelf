// SPDX-License-Identifier: GPL-3.0-only
// An app's look for updates as it opens: its page starts this service with "check", no store on
// screen. The service refreshes the catalog, writes the notice file and, if nothing else needs it,
// ends itself. With an update on "Automatic" it stays for the quiet hours: after a restart of the TV
// this may be its only start. Up to Tizen 6.5 no app may start this service: there the person opens
// the store.

import type { RunningStore } from "./controller";

// The app reads the notice file for 20 s; the service is gone well inside a minute.
const END_MS = 30000;
const AGAIN_MS = 5000;

export interface AppCheckDeps {
  store(): RunningStore | null;
  /** Stops the store and ends the service. */
  end(): void;
  later(fn: () => void, ms: number): void;
}

export interface AppCheck {
  /** A request came: `cmd` is its command, "check" from an app. */
  request(cmd: string | undefined): void;
}

export function createAppCheck(deps: AppCheckDeps): AppCheck {
  // The store's own page asked for the service too: it stays, as it always has.
  let stays = false;
  let waiting = false;
  const tryEnd = function (): void {
    const store = deps.store();
    if (stays || store?.pageSeen() || store?.updatesItself()) {
      waiting = false;
      return;
    }
    if (store?.busy()) deps.later(tryEnd, AGAIN_MS);
    else {
      waiting = false;
      deps.end();
    }
  };
  return {
    request: function (cmd) {
      if (cmd !== "check") {
        stays = true;
        return;
      }
      // (a store that is still starting looks by itself)
      deps.store()?.look();
      if (stays || waiting) return;
      waiting = true;
      deps.later(tryEnd, END_MS);
    }
  };
}
