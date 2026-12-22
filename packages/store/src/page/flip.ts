// SPDX-License-Identifier: GPL-3.0-only
// The app's name carries over between Home and the app's page: as a screen is left, where its name
// stands is noted, and the screen arriving moves the same app's name from there into place
// (transform only, on a layer that is there already). Turned back on the way, it starts from where
// it stands. The words of an app the screen before did not show fade in instead.

import { ev } from "./tokens";

let note: { app: string; top: number } | null = null;
const FLIP_MS = 300;

/** The words on the screen that shows (Home, held under an app's page, has some too). */
const wordsBox = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('.os-scr:not([data-held="1"]) .hm-tx');
const nameOf = (words: HTMLElement): HTMLElement => words.firstElementChild as HTMLElement;

/** Notes the name on the screen being left, if it can be seen. */
export function flipLeave(): void {
  const words = wordsBox();
  note = null;
  if (!words) return;
  const at = nameOf(words).getBoundingClientRect();
  // (off the frame with Home's hero, or scrolled away with the page)
  if (at.left >= 0 && at.bottom > 0)
    note = { app: words.getAttribute("data-app") ?? "", top: at.top };
}

/** The screen has arrived: its name comes from the one noted; `fresh`: other words fade in. */
export function flipArrive(fresh: boolean): void {
  const from = note;
  note = null;
  const words = wordsBox();
  if (!words || typeof words.animate !== "function") return;
  if (from?.app !== words.getAttribute("data-app")) {
    if (fresh)
      for (let i = 0; i < words.children.length; i += 1)
        words.children[i].animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: ev.ms.text,
          easing: ev.fadeEase
        });
    return;
  }
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const name = nameOf(words);
  const at = name.getBoundingClientRect();
  // (the frame is drawn smaller on some TVs)
  const k = at.width / (name.offsetWidth || at.width || 1);
  const dy = (from.top - at.top) / k;
  if (dy !== 0)
    name.animate([{ transform: "translateY(" + String(dy) + "px)" }, { transform: "none" }], {
      duration: FLIP_MS,
      easing: ev.ease
    });
}
