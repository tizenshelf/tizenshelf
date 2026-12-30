// SPDX-License-Identifier: GPL-3.0-only
// The phone page is open while the store page is: closed a minute after the page's last event stream
// is gone, opened again with the same address and a new code when the page comes back. A computer
// that works on an app keeps it open (the app covers the store's page then), and so does an install
// that a phone started, until it ends. The service outlives the page.
// A TV that wakes gets its network after the store, or another address: the phone page follows it.

import { createComputerRoutes, type ComputerRoutesDeps } from "./computer-routes";
import {
  lanAddress,
  sixDigits,
  startPhoneServer,
  type PhoneDeps,
  type PhoneServer
} from "./phone-server";
import { createPhones } from "./phones";
import type { Actions } from "./actions";
import type { Showing, StoreEvent } from "./api";
import type { StoreState } from "../page/state-types";

export const PHONE_IDLE_MS = 60 * 1000;
/** How often the TV's address is looked at while the store page is open. */
const FOLLOW_MS = 10 * 1000;

export interface PhoneWindow {
  /** The phone page's server, or null while it is closed. */
  current: () => PhoneServer | null;
  start: () => void;
  /** A page event stream opened or closed. */
  streamOpened: () => void;
  streamClosed: () => void;
  /** The store's page shows something else. */
  showing: (view: Showing) => void;
  /** Whether the store's page is on the screen, on one of the screens that a phone follows. */
  inFront: () => boolean;
  /** "Forget phones": all of them, and the address. */
  forget: () => void;
  close: () => void;
}

const NOTHING: Showing = { page: "other" };

export interface PhoneWindowDeps
  extends
    Omit<
      PhoneDeps,
      | "address"
      | "port"
      | "now"
      | "computer"
      | "phones"
      | "tv"
      | "takesLetters"
      | "state"
      | "install"
      | "stop"
    >,
    Omit<ComputerRoutesDeps, "used"> {
  /** The store's private data folder. */
  dir: string;
  state: () => StoreState;
  /** The TV's name, "" when it does not say. */
  tvName?: () => Promise<string>;
  now: () => Date;
  actions: Pick<Actions, "onPhone" | "installFromPhone" | "stopFromPhone">;
  /** The listener: the TV's own address and port 2792 unless given; false turns it off. */
  listen?: { address?: string; port?: number } | false;
  /** How long the phone page stays open after the store page's last stream closed. */
  idleMs: number;
}

/** Those of the table whose app is in the phone's list. */
function only<T>(
  table: Record<string, T> | undefined,
  on: (id: string) => boolean
): Record<string, T> {
  const kept: Record<string, T> = {};
  Object.keys(table ?? {}).forEach(function (id) {
    if (table && on(id)) kept[id] = table[id];
  });
  return kept;
}

/** The store's state as a phone sees it: nothing of an app that is not in its list. */
function phoneState(state: StoreState, on: (id: string) => boolean): unknown {
  const listed = function (one: { entryId: string }): boolean {
    return on(one.entryId);
  };
  return {
    apps: state.apps.filter(listed),
    queue: state.queue.filter(listed),
    failures: only(state.failures, on),
    icons: only(state.icons, on),
    screenshots: only(state.screenshots, on),
    catalog: state.catalog && {
      entries: state.catalog.entries.filter(function (entry) {
        return on(entry.id);
      })
    }
  };
}

export function createPhoneWindow(d: PhoneWindowDeps): PhoneWindow {
  let phone: PhoneServer | null = null;
  let streams = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let watch: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let view = NOTHING;
  let name = "";
  const phones = createPhones({
    dir: d.dir,
    now: d.now,
    makeDigits: sixDigits
  });

  const show = function (next: Showing): void {
    view = next;
  };
  const listen = d.listen;
  const server: PhoneDeps | null =
    listen === false
      ? null
      : {
          ...d,
          address: listen?.address,
          port: listen?.port,
          now: function () {
            return d.now().getTime();
          },
          install: d.actions.installFromPhone,
          stop: d.actions.stopFromPhone,
          phones: phones,
          state: function () {
            return phoneState(d.state(), d.actions.onPhone);
          },
          tv: function () {
            return { name: name };
          },
          takesLetters: function () {
            return view.page === "home" || view.page === "search";
          },
          subscribe: function (listener: (event: StoreEvent) => void) {
            return d.subscribe(function (event) {
              const about = event.type === "queue" ? (event.data as { entryId: string }) : null;
              if (!about || d.actions.onPhone(about.entryId)) listener(event);
            });
          },
          computer: createComputerRoutes({
            ...d,
            // A remembered computer is at work: the minute starts again.
            used: function () {
              if (!idle) return;
              clearTimeout(idle);
              armIdle();
            }
          })
        };
  const open = function (): PhoneServer | null {
    if (!server) return null;
    void d.tvName?.().then(function (found) {
      name = found;
      if (phone) phone.tvChanged();
    });
    return startPhoneServer(server);
  };
  const follow = function (): void {
    const address = lanAddress();
    if (address === null || address === phone?.address) return;
    if (phone) phone.close();
    phone = open();
    void phone?.ready.then(function () {
      d.emit({ type: "catalog", data: { phone: true } });
    });
  };
  const unwatch = function (): void {
    if (watch) clearInterval(watch);
    watch = null;
  };
  const phoneInstalls = function (): boolean {
    return d.state().queue.some(function (job) {
      return job.reason === "phone";
    });
  };
  // Only called with no idle timer pending: at start, and when the last page stream closes.
  const armIdle = function (): void {
    idle = setTimeout(function () {
      idle = null;
      if (phoneInstalls()) {
        armIdle();
        return;
      }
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
      if (!closed && server && !server.address) watch = watch ?? setInterval(follow, FOLLOW_MS);
      if (!phone && !closed) {
        phone = open();
        d.emit({ type: "catalog", data: { phone: true } });
      }
    },
    streamClosed: function () {
      streams -= 1;
      if (streams > 0 || closed) return;
      unwatch();
      show(NOTHING);
      armIdle();
    },
    showing: show,
    inFront: function () {
      return view.page !== NOTHING.page;
    },
    forget: function () {
      if (phone) phone.forget();
      else phones.forget();
    },
    close: function () {
      closed = true;
      unwatch();
      if (idle) clearTimeout(idle);
      if (phone) phone.close();
    }
  };
}
