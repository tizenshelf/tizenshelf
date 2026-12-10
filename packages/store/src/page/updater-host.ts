// SPDX-License-Identifier: GPL-3.0-only
// What the page's scripts leave each other on the window: boot.js makes it, page.js puts its store
// in, updater.js (loaded when there is something to show) reads it. settings.js (loaded when
// Settings opens) takes page.js's modules from it and leaves its panes in it.

import type { Router } from "./router";
import type { Store } from "./state";
import type { Panes, SHARED } from "./screens/settings/index";

export interface Host {
  store?: Store;
  router?: Router;
  /** A key was pressed on a screen of the store. */
  moved?: boolean;
  /** page.js, once: its store and its router. */
  attach(store: Store, router: Router): void;
  /** Runs one of the page's own scripts, once; a script that failed to load may be asked again. */
  load(file: string, done?: () => void, failed?: () => void): void;
  /** page.js: the modules settings.js uses, by their path. */
  shared?: typeof SHARED;
  /** settings.js: the panes of Settings. */
  panes?: Panes;
}

/** The store's own entry in the catalog. */
export const SELF = "tizenshelf";
/** localStorage: the store began to update itself (JSON: the version it was, and its language). */
export const UPDATING = "tizenshelf.updating";

export function hostWindow(): { __osHost?: Host } {
  return window as unknown as { __osHost?: Host };
}

export interface Asked {
  /** The package to update, as the app that opened the store named it; "" for none. */
  packageId: string;
  /** Who opened the store, as the TV says. */
  caller: string;
}

interface TizenRequests {
  application: {
    getCurrentApplication(): {
      getRequestedAppControl(): {
        appControl: { data: { key: string; value: string[] }[] };
        callerAppId?: string;
      } | null;
    };
  };
}

/** The update an app asked for as it opened the store. Any app can ask: nothing here is believed. */
export function asked(): Asked {
  try {
    const tizen = (window as unknown as { tizen: TizenRequests }).tizen;
    const request = tizen.application.getCurrentApplication().getRequestedAppControl();
    const data = request?.appControl.data ?? [];
    for (let i = 0; i < data.length; i += 1) {
      const value = data[i].value[0];
      if (data[i].key === "update" && /^[A-Za-z0-9]{10}$/.test(value))
        return { packageId: value, caller: String(request?.callerAppId) };
    }
  } catch {
    // Not opened by an app, or not on a TV.
  }
  return { packageId: "", caller: "" };
}
