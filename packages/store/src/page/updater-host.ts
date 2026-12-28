// SPDX-License-Identifier: GPL-3.0-only
// What the page's scripts leave each other on the window: boot.js makes it, page.js puts its store
// in, updater.js (loaded when there is something to show) reads it.

import type { Router } from "./router";
import type { Store } from "./state";

export interface Host {
  store?: Store;
  router?: Router;
  /** What /whoami answered boot.js, for page.js's first look at who answers. */
  hello?: Hello;
  /** A key was pressed on a screen of the store. */
  moved?: boolean;
  /** page.js, once: its store and its router. */
  attach(store: Store, router: Router): void;
}

export interface Hello {
  nonce: string;
  /** The body of the answer. */
  text: string;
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
  /** What tells this request from the next one of the same app; "" from an app packed before v0.11. */
  id: string;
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
  const none = { packageId: "", caller: "", id: "" };
  try {
    const tizen = (window as unknown as { tizen: TizenRequests }).tizen;
    const request = tizen.application.getCurrentApplication().getRequestedAppControl();
    const data: Record<string, string> = {};
    (request?.appControl.data ?? []).forEach(function (item) {
      data[item.key] = item.value[0];
    });
    return /^[A-Za-z0-9]{10}$/.test(data.update)
      ? { packageId: data.update, caller: String(request?.callerAppId), id: data.id || "" }
      : none;
  } catch {
    // Not opened by an app, or not on a TV.
    return none;
  }
}

/**
 * Calls `look` whenever an app may have opened the store that runs already. Tizen 10 sends no
 * event for that: the store only comes into view, and its request is the new one by then.
 */
export function onOpened(look: () => void): void {
  window.addEventListener("appcontrol", look);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) look();
  });
}
