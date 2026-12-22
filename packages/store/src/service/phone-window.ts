// SPDX-License-Identifier: GPL-3.0-only
// The phone page is open while the store page is: closed (with its pairings) a minute after the
// page's last event stream is gone, opened again with a new address and code when the page comes
// back. A computer that works on an app keeps it open: the app covers the store's page then. The
// service outlives the page.

import { hiddenOnPhone } from "./actions";
import { createComputerRoutes, type ComputerRoutesDeps } from "./computer-routes";
import { startPhoneServer, type PhoneDeps, type PhoneServer } from "./phone-server";
import type { SettingsStore } from "./settings";

export const PHONE_IDLE_MS = 60 * 1000;

export interface PhoneWindow {
  /** The phone page's server, or null while it is closed. */
  current: () => PhoneServer | null;
  start: () => void;
  /** A page event stream opened or closed. */
  streamOpened: () => void;
  streamClosed: () => void;
  close: () => void;
}

export interface PhoneWindowDeps
  extends Omit<PhoneDeps, "address" | "port" | "computer">, Omit<ComputerRoutesDeps, "used"> {
  /** The listener: the TV's own address and port 2792 unless given; false turns it off. */
  listen?: { address?: string; port?: number } | false;
  /** How long the phone page stays open after the store page's last stream closed. */
  idleMs: number;
  settings: SettingsStore;
}

/** The store's state as the phone sees it: no unreviewed apps while the switch is off. */
function phoneState(full: unknown, settings: SettingsStore): unknown {
  const state = full as { catalog: { entries: { badge?: string }[] } | null };
  if (!state.catalog) return state;
  const entries = state.catalog.entries.filter(function (entry) {
    return !hiddenOnPhone(entry, settings);
  });
  return { ...state, catalog: { ...state.catalog, entries: entries } };
}

function serverDeps(d: PhoneWindowDeps, used: () => void): PhoneDeps | null {
  if (d.listen === false) return null;
  return {
    address: d.listen ? d.listen.address : undefined,
    port: d.listen ? d.listen.port : undefined,
    widgetDir: d.widgetDir,
    now: d.now,
    state: function () {
      return phoneState(d.state(), d.settings);
    },
    subscribe: d.subscribe,
    emit: d.emit,
    icon: d.icon,
    install: d.install,
    computer: createComputerRoutes({
      testing: d.testing,
      devApps: d.devApps,
      queue: d.queue,
      apps: d.apps,
      used: used
    }),
    ready: d.ready,
    log: d.log
  };
}

export function createPhoneWindow(d: PhoneWindowDeps): PhoneWindow {
  let phone: PhoneServer | null = null;
  let streams = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  // A remembered computer is at work: the minute starts again.
  const server = serverDeps(d, function () {
    if (!idle) return;
    clearTimeout(idle);
    armIdle();
  });
  const open = function (): PhoneServer | null {
    return server ? startPhoneServer(server) : null;
  };
  // Only called with no idle timer pending: at start, and when the last page stream closes.
  const armIdle = function (): void {
    idle = setTimeout(function () {
      idle = null;
      if (phone) phone.close();
      phone = null;
      d.testing.computers.open(false);
    }, d.idleMs);
  };

  return {
    current: function () {
      return phone;
    },
    start: function () {
      phone = open();
      if (streams === 0) armIdle();
    },
    streamOpened: function () {
      streams += 1;
      if (idle) clearTimeout(idle);
      idle = null;
      if (!phone && !closed) {
        phone = open();
        d.emit({ type: "catalog", data: { phone: true } });
      }
    },
    streamClosed: function () {
      streams -= 1;
      if (streams === 0 && !closed) armIdle();
    },
    close: function () {
      closed = true;
      if (idle) clearTimeout(idle);
      if (phone) phone.close();
    }
  };
}
