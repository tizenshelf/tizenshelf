// SPDX-License-Identifier: GPL-3.0-only
// The <Icon> set, each drawn inline. Drawn line icons, one stroke weight (2.2 on a
// 24 grid); colour comes from `currentColor`.
//   <Icon name="shield" size={28} />

import { h, type VNode } from "preact";

const P: Record<string, string> = {
  home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/>',
  search: '<circle cx="10.5" cy="10.5" r="9.5"/><path d="m23 23-5.78-5.78"/>',
  apps: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.3 3 7.7 7 9.5 4-1.8 7-5.2 7-9.5V6z"/>',
  shieldok:
    '<path d="M12 3 5 6v5.5c0 4.3 3 7.7 7 9.5 4-1.8 7-5.2 7-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  down: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5 7.5 7.5 0 1 0 19 14.5z"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.8 2.6 15.2 0 18M12 3c-2.6 2.8-2.6 15.2 0 18"/>',
  computer: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19.5h20"/>',
  remote:
    '<rect x="8" y="2.5" width="8" height="19" rx="3"/><circle cx="12" cy="8" r="1.8"/><path d="M11 13h2M11 16h2"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 7.3a8 8 0 1 0 11.4 0"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  warn: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v5M12 17.6v.4"/>',
  undo: '<path d="M9 7 4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4v4.5H15"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  play: '<path d="m8 5 11 7-11 7z"/>',
  // the remote's Play and pause key
  playpause: '<path d="m3.5 6 8 6-8 6z" fill="currentColor"/><path d="M16 6v12M20.5 6v12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  more: '<path d="m5 9 7 7 7-7"/>',
  // more actions, as tvOS's round "…" button
  dots: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.4v.4"/>',
  // the warm mark: a tile from apricot to terracotta, the white shelf and the square on it
  mark: '<defs><linearGradient id="os-mk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffc58a"/><stop offset=".55" stop-color="#ff8a4c"/><stop offset="1" stop-color="#e5532e"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#os-mk)" stroke="none"/><path d="M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/><rect x="24.5" y="15" width="15" height="15" rx="4" fill="#fff" stroke="none"/>'
};
export type IconName =
  | "home"
  | "search"
  | "apps"
  | "gear"
  | "phone"
  | "computer"
  | "shield"
  | "shieldok"
  | "down"
  | "moon"
  | "globe"
  | "remote"
  | "power"
  | "check"
  | "cross"
  | "warn"
  | "undo"
  | "playpause"
  | "lock"
  | "refresh"
  | "trash"
  | "play"
  | "clock"
  | "chevron"
  | "more"
  | "dots"
  | "key"
  | "info";

const VIEWBOX: Record<string, string> = { mark: "0 0 64 64" };

/** Drawn inline: `<use href>` is ignored before Chrome 50, and Preact turns xlinkHref into href. */
export function Icon(props: { name: IconName | "mark"; size?: number; class?: string }): VNode {
  const size = props.size ?? 28;
  return h("svg", {
    class: "os-ic" + (props.class ? " " + props.class : ""),
    width: size,
    height: size,
    viewBox: VIEWBOX[props.name] ?? "0 0 24 24",
    // (marks of two sizes have a gradient each: when the first one with an id leaves the page, a
    // TV of 2019 draws the others without their ground)
    dangerouslySetInnerHTML: { __html: P[props.name].replace(/os-mk/g, "os-mk" + String(size)) }
  } as object);
}
