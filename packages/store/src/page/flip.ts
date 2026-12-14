// SPDX-License-Identifier: GPL-3.0-only
// The app's icon carries over between Home and the app page: the screen being left notes where the
// icon was, the screen arriving moves its own icon from there into place (transform only, one
// small layer, so it fits the frame budget next to the screen's own rise). A note older than a
// second, or for another app, is dropped.

import { wake } from "./clock";
import { ev } from "./tokens";

interface Rect {
  left: number;
  top: number;
  width: number;
}
let note: { id: string; rect: Rect; at: number } | null = null;

/** The box that shows the icon: in the focused item, else the app page's. */
function iconBox(): Element | null {
  return document.querySelector(".f .os-appicon, .hm-card.f .art, .ap-hd .os-appicon");
}

/** Notes where `id`'s icon is now, for the screen about to arrive. */
export function flipLeave(id: string): void {
  const box = iconBox();
  note = box ? { id: id, rect: box.getBoundingClientRect(), at: Date.now() } : null;
}

/** Moves the arriving screen's icon box (`id`'s) from where the noted icon was into place. */
export function flipArrive(id: string, box: Element | null): void {
  const from = note;
  note = null;
  if (from?.id !== id || Date.now() - from.at > 1000 || !box) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = box as HTMLElement;
  if (!("animate" in el) || !el.offsetWidth) return;
  // as the page leaves the box when all has settled: a focused card or row's icon is lifted, about
  // a point of its own. The move ends there (anything else would jump when it is over), so a lift
  // on its way goes there at once, under the move.
  el.style.transition = "none";
  const style = getComputedStyle(el);
  const end = style.transform;
  const origin = style.transformOrigin.split(" ").map(parseFloat);
  const at = el.getBoundingClientRect();
  el.style.transition = "";
  const s = from.rect.width / el.offsetWidth;
  const grown = s - at.width / el.offsetWidth;
  const dx = from.rect.left - at.left + origin[0] * grown;
  const dy = from.rect.top - at.top + origin[1] * grown;
  el.animate(
    [
      {
        transform: "translate(" + String(dx) + "px," + String(dy) + "px) scale(" + String(s) + ")"
      },
      { transform: end }
    ],
    { duration: ev.ms.enter, easing: ev.ease }
  );
  wake();
}

/** Back on Home: the item focus came back to takes the icon from the page that was left. */
export function flipBack(): void {
  const id = note?.id;
  if (id === undefined) return;
  requestAnimationFrame(() => {
    const box = iconBox();
    const item = box?.closest(".f");
    if (item?.id.endsWith("-" + id)) flipArrive(id, box);
    else note = null;
  });
}
