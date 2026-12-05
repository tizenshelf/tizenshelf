// SPDX-License-Identifier: GPL-3.0-only
// The app's icon carries over between Home and the app page: the screen being left notes where the
// icon was, the screen arriving moves its own icon from there into place (transform only, one
// small layer, so it fits the frame budget next to the screen's own rise). A note older than a
// second, or for another app, is dropped.

import { ev } from "./tokens";

interface Rect {
  left: number;
  top: number;
  width: number;
}
let note: { id: string; rect: Rect; at: number } | null = null;

/** The icon in a box: the box itself (an app icon, an All apps tile's art), or a shelf card's art
 * (the icon drawn in its middle, half its height). */
function iconIn(box: Element): Rect {
  const r = box.getBoundingClientRect();
  if (!box.parentElement?.classList.contains("hm-card")) return r;
  const side = r.height * 0.5;
  return { left: r.left + (r.width - side) / 2, top: r.top + (r.height - side) / 2, width: side };
}

/** The box that shows the icon: in the focused item, else the app page's. */
function iconBox(): Element | null {
  return document.querySelector(
    ".f .os-appicon, .hm-tile.f .art, .hm-card.f .art, .ap-hd .os-appicon"
  );
}

/** Notes where `id`'s icon is now, for the screen about to arrive. */
export function flipLeave(id: string): void {
  const box = iconBox();
  note = box ? { id: id, rect: iconIn(box), at: Date.now() } : null;
}

/** Moves the arriving screen's icon box (`id`'s) from where the noted icon was: its icon lands
 * on the noted one, then everything settles into place. */
export function flipArrive(id: string, box: Element | null): void {
  const from = note;
  note = null;
  if (from?.id !== id || Date.now() - from.at > 1000 || !box) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = box as HTMLElement;
  if (!("animate" in el)) return;
  const at = el.getBoundingClientRect();
  const icon = iconIn(el);
  if (!icon.width) return;
  // transform-origin 0 0: a point p of the box goes to at + (p - at) * s + d
  const s = from.rect.width / icon.width;
  const dx = from.rect.left - at.left - (icon.left - at.left) * s;
  const dy = from.rect.top - at.top - (icon.top - at.top) * s;
  el.style.transformOrigin = "0 0";
  el.animate(
    [
      {
        transform: "translate(" + String(dx) + "px," + String(dy) + "px) scale(" + String(s) + ")"
      },
      { transform: "none" }
    ],
    { duration: ev.ms.enter, easing: ev.ease }
  );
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
