// SPDX-License-Identifier: GPL-3.0-only
// The remote: key codes to actions, and the handler that drives focus and routes.
// Back (10009 on Tizen, Escape on a laptop) goes one level up and exits on Home without asking.
// Media keys are swallowed so a stray Play never reaches the platform (Search takes Play:
// it opens the first match).

import type { Dir, Focus } from "./focus";
import type { Router } from "./router";

export type KeyAction =
  { type: "move"; dir: Dir } | { type: "select" } | { type: "back" } | { type: "ignore" };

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
    default:
      return MEDIA.includes(code) ? { type: "ignore" } : null;
  }
}

export interface KeyDeps {
  focus: Focus;
  router: Router;
  /** Leaves the app (tizen.application.getCurrentApplication().exit()). */
  exit(): void;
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

/** Search's Delete: a word goes by holding OK on it. */
const HOLDS_OK = "kb-delete";
/** A key that said nothing for so long came up elsewhere (in an app that it opened). */
const HELD_MS = 1000;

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
    api.tvinputdevice.registerKeyBatch("0123456789".split(""));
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
  // The key that is down and when it last said so. A remote that repeats a held key without
  // `repeat` is known by the key that never came up, once this page has seen that keys do.
  let down = 0;
  let downAt = 0;
  let keysComeUp = false;
  const isHeld = (event: KeyboardEvent): boolean => {
    const same = event.keyCode === down && performance.now() - downAt < HELD_MS;
    down = event.keyCode;
    downAt = performance.now();
    return event.repeat || (keysComeUp && same);
  };
  const listener = (event: KeyboardEvent): void => {
    const type = keyAction(event.keyCode)?.type;
    const held = isHeld(event);
    // One press is one answer: what a held OK opened must not get the next OK, nor Back leave the store.
    if (held && (type === "back" || (type === "select" && deps.focus.current() !== HOLDS_OK))) {
      event.preventDefault();
      return;
    }
    if (!held && type === "select") deps.pressed?.(deps.focus.current());
    if (handleKey(event.keyCode, full)) event.preventDefault();
  };
  const up = (): void => {
    keysComeUp = true;
    down = 0;
  };
  document.addEventListener("keydown", listener);
  document.addEventListener("keyup", up);
  return function () {
    document.removeEventListener("keydown", listener);
    document.removeEventListener("keyup", up);
  };
}
