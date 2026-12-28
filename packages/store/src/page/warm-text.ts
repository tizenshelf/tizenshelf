// SPDX-License-Identifier: GPL-3.0-only
// An app's page lists the app's languages by their own names. The page's font is Latin only, so
// for each other script the browser looks for a font of the TV's, once for as long as it runs: up
// to 80 ms a script on a TV, 250 ms for the first app page opened. The names are laid out while Home
// rests instead, one to a task, and none while the remote is in use.

import { keysRest } from "./art";
import { languageNames } from "./language-names";

/** How long Home has rested before the first name is laid out. */
export const WARM_AFTER_MS = 2500;
/** Between two names: the page's other work, and any key, gets its turn. */
export const WARM_GAP_MS = 100;

/** The names the page's font cannot draw (Latin-1 and little more). */
const names = languageNames().filter((name) => /[^\u0000-ÿ]/.test(name));

/** Lays `name` out once, in the weight of the app page's facts; it is never painted. */
function layOut(name: string): void {
  const el = document.createElement("div");
  // (the class has the page's font)
  el.className = "os-frame";
  el.setAttribute("aria-hidden", "true");
  el.style.cssText =
    "position:absolute;left:0;top:0;width:0;height:0;visibility:hidden;font-weight:600;white-space:nowrap";
  el.appendChild(document.createTextNode(name));
  document.body.appendChild(el);
  // (read: the layout happens now, not in the next frame)
  el.getBoundingClientRect();
  document.body.removeChild(el);
}

/** For Home's effect: lays out the names left, once Home has rested; returns its cancel. */
export function warmOnRest(): (() => void) | undefined {
  if (names.length === 0) return undefined;
  const step = (): void => {
    const wait = keysRest();
    if (wait <= 0) {
      const name = names.shift();
      if (name) layOut(name);
      if (names.length === 0) return;
    }
    timer = setTimeout(step, wait > 0 ? wait : WARM_GAP_MS);
  };
  let timer = setTimeout(step, WARM_AFTER_MS);
  return () => {
    clearTimeout(timer);
  };
}
