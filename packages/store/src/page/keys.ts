// SPDX-License-Identifier: GPL-3.0-only
// The remote: key codes to actions, and the handler that drives focus and routes.
// Back (10009 on Tizen, Escape on a laptop) goes one level up and exits on Home without asking.
// Colour keys (red 403, green 404, yellow 405, blue 406) are reported to `onColor` for Settings
// shortcuts; media keys are swallowed so a stray Play never reaches the platform (Search takes Play:
// it opens the first match).

import type { Dir, Focus } from "./focus";
import type { Router } from "./router";

export type KeyAction =
  | { type: "move"; dir: Dir }
  | { type: "select" }
  | { type: "back" }
  | { type: "color"; color: "red" | "green" | "yellow" | "blue" }
  | { type: "ignore" };

const MEDIA = [19, 412, 413, 415, 417, 10252];
/** Play, and the one key for Play and pause of newer remotes. */
export const PLAY = [415, 10252];

export function keyAction(code: number): KeyAction | null {
  switch (code) {
    case 37:
      return { type: "move", dir: "left" };
    case 38:
      return { type: "move", dir: "up" };
    case 39:
      return { type: "move", dir: "right" };
    case 40:
      return { type: "move", dir: "down" };
    case 13:
      return { type: "select" };
    case 10009:
    case 27:
      return { type: "back" };
    case 403:
      return { type: "color", color: "red" };
    case 404:
      return { type: "color", color: "green" };
    case 405:
      return { type: "color", color: "yellow" };
    case 406:
      return { type: "color", color: "blue" };
    default:
      return MEDIA.includes(code) ? { type: "ignore" } : null;
  }
}

export interface KeyDeps {
  focus: Focus;
  router: Router;
  /** Leaves the app (tizen.application.getCurrentApplication().exit()). */
  exit(): void;
  onColor?(color: "red" | "green" | "yellow" | "blue"): void;
  /** Runs as OK goes down on the focused item, before what it does. */
  pressed?(id: string | null): void;
  /** Runs before a move; true when it used the key (a scroll region scrolled instead). */
  scroll?(dir: Dir): boolean;
}

/** Handles one key; returns true when the key was used (the caller then calls preventDefault). */
export function handleKey(code: number, deps: KeyDeps): boolean {
  const action = keyAction(code);
  if (!action) return false;
  switch (action.type) {
    case "move":
      if (!deps.scroll?.(action.dir)) deps.focus.move(action.dir);
      break;
    case "select":
      deps.focus.select();
      break;
    case "back":
      if (!deps.router.back()) deps.exit();
      break;
    case "color":
      if (deps.onColor) deps.onColor(action.color);
      break;
    default:
      break;
  }
  return true;
}

interface TizenKeys {
  tvinputdevice?: { registerKey(key: string): void; registerKeyBatch(keys: string[]): void };
  application?: { getCurrentApplication(): { exit(): void } };
}
function tizenApi(): TizenKeys | undefined {
  return (window as unknown as { tizen?: TizenKeys }).tizen;
}

let play = false;
/** The TV gives the page its Play key: only then does a screen speak of it. */
export function hasPlay(): boolean {
  return play;
}

/** Attaches the keydown listener and asks Tizen for the keys the page needs. Returns the remover. */
export function installKeys(deps: Omit<KeyDeps, "exit">): () => void {
  const api = tizenApi();
  const full: KeyDeps = {
    ...deps,
    exit: function () {
      if (api?.application) api.application.getCurrentApplication().exit();
    }
  };
  if (api?.tvinputdevice) {
    // (the number keys are for Search)
    api.tvinputdevice.registerKeyBatch(
      ["ColorF0Red", "ColorF1Green", "ColorF2Yellow", "ColorF3Blue"].concat("0123456789".split(""))
    );
    // Play and pause on one key, or Play alone on older remotes (each asked for alone: a TV that
    // lacks one key of a batch refuses all of it)
    for (const key of ["MediaPlayPause", "MediaPlay"])
      try {
        api.tvinputdevice.registerKey(key);
        play = true;
      } catch {
        // a TV without that key
      }
  }
  const listener = (event: KeyboardEvent): void => {
    if (!event.repeat && keyAction(event.keyCode)?.type === "select")
      deps.pressed?.(deps.focus.current());
    if (handleKey(event.keyCode, full)) event.preventDefault();
  };
  document.addEventListener("keydown", listener);
  return function () {
    document.removeEventListener("keydown", listener);
  };
}
