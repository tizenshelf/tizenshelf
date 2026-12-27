// SPDX-License-Identifier: GPL-3.0-only
// The store page's entry: styles are in page.css, this mounts the Shell and the remote.

import { h, render } from "preact";
import "./screens";
import { focus } from "./focus";
import { detectTvLocale, onStrings } from "./i18n";
import { installKeys } from "./keys";
import { linkPhones } from "./phone-link";
import { backToBar, router } from "./router";
import { followFocus, scrollFirst } from "./scroll";
import { Shell } from "./shell";
import { barDown, followBar, trackContent } from "./rail";
import { hostWindow } from "./updater-host";
import { sharedStore } from "./state";
import { ev, FRAME } from "./tokens";
import { askForFullRate } from "./display-rate";
import { afterLoad } from "./next-part";
import { watchTvSettings } from "./tv-settings";

/** Pushes the item down for a moment (class "p", css.ts): the key was heard, whatever comes of it. */
function press(id: string | null): void {
  const item = id === null ? null : document.getElementById("f-" + id);
  if (!item) return;
  item.classList.add("p");
  setTimeout(() => {
    item.classList.remove("p");
  }, 2 * ev.ms.press);
}

function start(root: HTMLElement): void {
  installKeys({
    focus: focus,
    router: router,
    pressed: press,
    scroll: (dir) => barDown(focus, dir) || scrollFirst(focus, dir)
  });
  backToBar(router, focus);
  followFocus(focus);
  trackContent(focus);
  followBar(focus);
  linkPhones();
  // A window other than 1920x1080 (1280x720 on some TVs) shows the whole frame, scaled to fit.
  // (the TV's own keyboard takes the lower half of the window, and gives it back in steps once the
  // field is left: a new height alone is the keyboard's, and the frame stays as large as it is)
  let width = 0;
  const fit = (): void => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    const k = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    FRAME.k = k > 0 ? k : 1;
    // the frame's own box, at the top left in either direction, scaled from that corner
    root.style.position = "absolute";
    root.style.left = "0";
    root.style.top = "0";
    root.style.width = "1920px";
    root.style.height = "1080px";
    root.style.transformOrigin = "0 0";
    root.style.transform = k > 0 && k !== 1 ? "scale(" + String(k) + ")" : "";
  };
  fit();
  window.addEventListener("resize", fit);
  render(<Shell />, root);
  watchTvSettings();
  afterLoad(askForFullRate);
  const shown = (): void => {
    if (document.hidden) return;
    afterLoad(askForFullRate);
    sharedStore()
      .view()
      .api?.look()
      .catch(() => undefined);
  };
  // Tizen 5.5 and 6.0 show Home over the store, which stays visible: only the focus tells
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("focus", shown);
  // The update screen (boot.ts loads it) follows this store.
  hostWindow().__osHost?.attach(sharedStore(), router);
  // The TV's language arrives asynchronously: draw again if it is another.
  detectTvLocale(() => {
    render(<Shell />, root);
  });
  // So do a language's strings (lang-<file>.js).
  onStrings(() => {
    render(<Shell />, root);
  });
}

const root = document.getElementById("root");
if (root) start(root);
