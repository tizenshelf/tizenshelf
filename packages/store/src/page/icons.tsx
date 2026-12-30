// SPDX-License-Identifier: GPL-3.0-only
// The <Icon> set, each drawn inline. Drawn line icons, one stroke weight (2.2 on a
// 24 grid); colour comes from `currentColor`.
//   <Icon name="shield" size={28} />

import { h, type VNode } from "preact";
import { BAG, SMALL_BAG } from "./bag";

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
  bluetooth: '<path d="m7 7.5 10 9-5 4.5V3l5 4.5-10 9"/>',
  camera:
    '<rect x="2.5" y="6.5" width="12.5" height="11" rx="2.5"/><path d="m15 13 6 3.5v-9L15 11"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  photo:
    '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m3.5 17 5-4.5 3.5 3 3.5-3.5 5 4.5"/><circle cx="8.5" cy="9" r=".9"/>',
  list: '<path d="M9 6h11.5M9 12h11.5M9 18h11.5M4 6h.1M4 12h.1M4 18h.1"/>',
  edit: '<path d="m4 20 1-4.6L16.2 4.2l3.6 3.6L8.6 19z"/>',
  usb: '<rect x="6" y="9.5" width="12" height="11.5" rx="2.5"/><path d="M8.5 9.5V3h7v6.5"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/>',
  folder:
    '<path d="M3 17V7a2 2 0 0 1 2-2h4.2l2.3 2.8H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v1.7M12 19.5v1.7M2.8 12h1.7M19.5 12h1.7M5.5 5.5l1.2 1.2M17.3 17.3l1.2 1.2M18.5 5.5l-1.2 1.2M6.7 17.3l-1.2 1.2"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  sound:
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9.2a4 4 0 0 1 0 5.6M18.3 6.5a7.8 7.8 0 0 1 0 11"/>',
  bell: '<path d="M6 16.5V10.5a6 6 0 0 1 12 0v6l1.5 1.5h-15z"/><path d="M10.5 21h3"/>'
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
  | "info"
  | "bluetooth"
  | "camera"
  | "mic"
  | "photo"
  | "list"
  | "edit"
  | "usb"
  | "card"
  | "folder"
  | "sun"
  | "expand"
  | "sound"
  | "bell";

/** Drawn inline: `<use href>` is ignored before Chrome 50, and Preact turns xlinkHref into href. */
export function Icon(props: { name: IconName | "mark"; size?: number; class?: string }): VNode {
  const size = props.size ?? 28;
  const mark = props.name === "mark";
  return h("svg", {
    class: "os-ic" + (props.class ? " " + props.class : ""),
    width: size,
    height: size,
    viewBox: mark ? "0 0 64 64" : "0 0 24 24",
    dangerouslySetInnerHTML: { __html: mark ? (size > 64 ? BAG : SMALL_BAG) : P[props.name] }
  } as object);
}
