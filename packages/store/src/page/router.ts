// SPDX-License-Identifier: GPL-3.0-only
// Routes and the Screen registration pattern.
//
// A screen module registers itself at load:
//   registerScreen({ name: "my-apps", parent: "home", rail: "my-apps", render: (params) => <MyApps params={params} /> });
// `render` returns an element of your own component (hooks go in that component, never in render).
// Anything navigates with `router.go("search")` (top level, resets history) or
// `router.push("app", { id: "tizentube" })` (deeper). Back goes to the previous route, or to the
// screen's `parent`; on a screen with neither (Home) it returns false and the keys exit the app.
// An overlay (on-screen keyboard, dialog) takes Back first with `router.pushBack(handler)`.
// On a top-level screen, Back below the top bar first goes up to the open screen's tab
// (backToBar); only Back in the bar leaves the screen.

import type { VNode } from "preact";

export type Params = Record<string, string>;
export interface Route {
  name: string;
  params: Params;
}
export type RailItem = "home" | "search" | "my-apps" | "testing" | "settings";
export interface Screen {
  name: string;
  /** Where Back goes when the history is empty. Omit on Home. */
  parent?: string;
  /** Its top bar tab. A screen without one shows the tab it was opened from (Router.tab). */
  rail?: RailItem;
  /** It has the large picture (room.tsx: it calls setRoom); any other screen has the plain ground. */
  room?: boolean;
  /** Its parts are in their places from its first frame: it does not rise as it comes in. */
  still?: boolean;
  /** A scene of its own (what is new): the top bar shows the brand only, nothing to navigate to. */
  scene?: boolean;
  /** It shows the mark itself (first run): no top bar at all. */
  bare?: boolean;
  render(params: Params): VNode;
}

const screens: Record<string, Screen> = {};

export function registerScreen(screen: Screen): void {
  screens[screen.name] = screen;
}
export function screenFor(name: string): Screen | null {
  return Object.prototype.hasOwnProperty.call(screens, name) ? screens[name] : null;
}

export interface Router {
  current(): Route;
  /** Top-level jump (top bar tabs): history becomes just this route. */
  go(name: string, params?: Params): void;
  push(name: string, params?: Params): void;
  /** Handles the Back key: returns false when there is nowhere up (exit the app). */
  back(): boolean;
  /** The top bar tab that is lit: the open screen's own, else that of the nearest screen under it. */
  tab(): RailItem | undefined;
  /** How many routes deep the history is (1 on a screen opened from the top bar). */
  depth(): number;
  /** Overlays: the handler returns true when it used the Back key. Returns the remover. */
  pushBack(handler: () => boolean): () => void;
  subscribe(listener: () => void): () => void;
}

export function createRouter(home: string): Router {
  let stack: Route[] = [{ name: home, params: {} }];
  const backHandlers: (() => boolean)[] = [];
  const listeners: (() => void)[] = [];
  const changed = (): void => {
    listeners.slice().forEach(function (listener) {
      listener();
    });
  };
  const router: Router = {
    current: function () {
      return stack[stack.length - 1];
    },
    go: function (name, params) {
      stack = [{ name: name, params: params ?? {} }];
      changed();
    },
    push: function (name, params) {
      stack.push({ name: name, params: params ?? {} });
      changed();
    },
    back: function () {
      for (let i = backHandlers.length - 1; i >= 0; i -= 1) {
        if (backHandlers[i]()) return true;
      }
      if (stack.length > 1) {
        stack.pop();
        changed();
        return true;
      }
      const parent = screenFor(router.current().name)?.parent;
      if (parent === undefined) return false;
      stack = [{ name: parent, params: {} }];
      changed();
      return true;
    },
    tab: function () {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        const rail = screenFor(stack[i].name)?.rail;
        if (rail) return rail;
      }
      return screenFor(screenFor(stack[0].name)?.parent ?? "")?.rail;
    },
    depth: function () {
      return stack.length;
    },
    pushBack: function (handler) {
      backHandlers.push(handler);
      return function () {
        const at = backHandlers.indexOf(handler);
        if (at >= 0) backHandlers.splice(at, 1);
      };
    },
    subscribe: function (listener) {
      listeners.push(listener);
      return function () {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      };
    }
  };
  return router;
}

/**
 * Back on a top-level screen's content goes one level up: to the open screen's tab in the top bar
 * (and the page, following the focus, to its top), never further. Back in the bar, or on a screen
 * opened from another one, goes on as before. Registered first, so overlays and the screens' own
 * Back handlers come before it. Returns the remover.
 */
export function backToBar(
  r: Router,
  engine: { current(): string | null; set(id: string): boolean }
): () => void {
  return r.pushBack(function () {
    const here = engine.current();
    if (here === null || here.startsWith("rail-") || r.depth() > 1) return false;
    const tab = r.tab();
    return tab !== undefined && engine.set("rail-" + tab);
  });
}

/** The page's one router (tests make their own with createRouter). */
export const router = createRouter("home");
