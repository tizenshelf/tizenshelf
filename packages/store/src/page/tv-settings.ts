// SPDX-License-Identifier: GPL-3.0-only
// The TV's own accessibility settings, read through webapis.tvinfo, and what the page does for them.
//
// Voice Guide reads only the element with DOM focus. The store's focus is a class (focusable.tsx),
// so while Voice Guide is on, the focused item also takes DOM focus. While it is off nothing
// changes: focus() costs a style pass and scrolls the parents that clip the item.
//
// High contrast puts the class os-hc on html: the stylesheet has a high-contrast twin of each
// colour (css.ts, tokens.ts `contrast`).
//
// webapis.js is loaded after the page has drawn, so it costs the start nothing. A TV without it, or
// a key the TV does not know, leaves the page as it is.

import { focus } from "./focus";
import { afterLoad } from "./next-part";

const VOICE = "VOICE_GUIDE_KEY";
const CONTRAST = "ACCESSIBILITY_HIGH_CONTRAST";

interface TvInfo {
  TvInfoMenuKey?: Record<string, string>;
  getMenuValue(key: string): number;
  /** The listener is told the key that changed (Samsung's TvInfoCaptionChangeCallback). */
  addCaptionChangeListener(key: string, listener: () => void): number;
}

let voiceOn = false;

/** Tizen 2.4 and 3.0 read aria-live and role=alert badly (Samsung: "do not use"); 4.0 reads them. */
// (the page is also drawn in Node, where there is no navigator before Node 21)
export const liveRegions =
  typeof navigator === "undefined" || !/Tizen [23]\./.test(navigator.userAgent);

/**
 * Gives `el` DOM focus while Voice Guide is on, so it reads it. focus() scrolls every parent that
 * clips `el` to bring it in; the page places by transforms, so each scroll is put back.
 */
export function speak(el: HTMLElement | null): void {
  if (!voiceOn || !el) return;
  const kept: [Element, number, number][] = [];
  for (let n = el.parentElement; n; n = n.parentElement) kept.push([n, n.scrollLeft, n.scrollTop]);
  el.tabIndex = -1;
  el.focus();
  kept.forEach(([n, left, top]) => {
    if (n.scrollLeft !== left) n.scrollLeft = left;
    if (n.scrollTop !== top) n.scrollTop = top;
  });
}

/** How long an item hidden as it takes the focus is waited for: the top bar shows again once the
 * page under it has glided back to its top. */
const SHOWS_MS = 5000;

/** Gives item `id` DOM focus; one still hidden takes it once it shows, while it keeps the focus. */
function speakItem(id: string | null, since = Date.now()): void {
  const el = id === null ? null : document.getElementById("f-" + id);
  speak(el);
  if (voiceOn && el && document.activeElement !== el && Date.now() - since < SHOWS_MS)
    requestAnimationFrame(() => {
      if (focus.current() === id) speakItem(id, since);
    });
}

function apply(key: string, value: number): void {
  if (key === VOICE) {
    voiceOn = value === 1;
    speakItem(focus.current());
  } else {
    const html = document.documentElement;
    html.className = html.className.replace(/ ?os-hc\b/g, "") + (value === 1 ? " os-hc" : "");
  }
}

function watch(info: TvInfo): void {
  [VOICE, CONTRAST].forEach((name) => {
    const key = info.TvInfoMenuKey?.[name] ?? name;
    try {
      apply(name, info.getMenuValue(key));
      info.addCaptionChangeListener(key, () => {
        apply(name, info.getMenuValue(key));
      });
    } catch {
      // a key this TV does not have
    }
  });
}

/** Loads webapis.js and follows the settings. */
export function watchTvSettings(): void {
  focus.onChange((id) => {
    speakItem(id);
  });
  const api = (window as unknown as { webapis?: { tvinfo?: TvInfo } }).webapis;
  if (api?.tvinfo) {
    watch(api.tvinfo);
    return;
  }
  // (Tizen 9 gives the page window.webapis itself. That a TV without it loads this script, under the
  // page's script-src 'self', is not proven on a TV yet)
  const script = document.createElement("script");
  script.src = "$WEBAPIS/webapis/webapis.js";
  script.onload = (): void => {
    const info = (window as unknown as { webapis?: { tvinfo?: TvInfo } }).webapis?.tvinfo;
    if (info) watch(info);
  };
  afterLoad(() => {
    document.head.appendChild(script);
  });
}
