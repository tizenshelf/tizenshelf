// SPDX-License-Identifier: GPL-3.0-only
// The TV, close, as the phone installer draws it (installer-android/android-src/Art.kt): a window
// onto its screen, laid out in the TV's own 1648 x 948 units. What is on the screen follows the
// engine's state (Home, Apps, the Developer mode dialog with its four boxes, the restart, the new
// tile) and a camera pans the window to what matters. The markup only says what is shown
// (data-scene, data-focus, ...); the stylesheet moves it, with transform and opacity only, and the
// camera only translates. Nothing moves by itself while the installer waits.

import { installerText } from "@tizenshelf/core/dist/installer-strings";
import type { InstallerState } from "../engine/types";
import { tv } from "./tokens";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, function (character) {
    return (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<
        string,
        string
      >
    )[character];
  });
}

/** What the page says the TV shows; tvView reads it with the state. */
export type Art =
  | "search"
  | "found"
  | "no-tv"
  | "wifi"
  | "developer"
  | "developer-on"
  | "set"
  | "restart-now"
  | "restarting"
  | "address-wrong"
  | "trusted"
  | "sign-in"
  | "installing"
  | "install-failed"
  | "stopped"
  | "done";

type Scene = "home" | "apps" | "dialog" | "black";

/** The TV as the person should see it (Art.kt, TvView). focus: -1 the switch, 0-3 a box, null none. */
interface TvView {
  scene: Scene;
  on: boolean;
  boxes: string[];
  typed: boolean[];
  focus: number | null;
  shelf: boolean;
  share: number;
  failed: boolean;
  focused: boolean;
  dim: boolean;
}

const BOX = [64, 278, 492, 706];
const NONE = [false, false, false, false];
const ALL = [true, true, true, true];

function boxesOf(address: string | null | undefined): string[] {
  const parts = (address ?? "").split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))
    ? parts
    : ["0", "0", "0", "0"];
}

function view(scene: Scene, more: Partial<TvView> = {}): TvView {
  return {
    scene,
    on: false,
    boxes: ["0", "0", "0", "0"],
    typed: NONE,
    focus: null,
    shelf: false,
    share: 1,
    failed: false,
    focused: false,
    dim: false,
    ...more
  };
}

/**
 * The dialog on the Developer Mode and last steps, from what the engine knows: before any key, the
 * Apps screen the person opens; once the open keys went, the dialog, the focus on the switch; while
 * the address is typed, each key's box and digits (state.typed); typed, the address in the boxes and
 * the focus on the last box; the TV silent after it, the restart.
 */
function dialogView(state: InstallerState, art: Art, address: string): TvView {
  const code = state.problem?.code;
  const typed = state.typed;
  if (art === "restarting" || code === "TV_SILENT" || code === "LOCK_SILENT") {
    return view("black", { on: true, boxes: boxesOf(address), focus: 3 });
  }
  if (art === "address-wrong") return view("dialog", { on: true, boxes: boxesOf(address) });
  if (art === "set" || art === "restart-now" || state.remote === "sent") {
    return view("dialog", { on: true, boxes: boxesOf(address), typed: ALL, focus: 3 });
  }
  if (state.remoteFor === "type" && typed) {
    const before = boxesOf(state.tv?.developerIp);
    return view("dialog", {
      on: true,
      boxes: before.map((had, i) => typed.parts[i] || had),
      typed: typed.parts.map((part) => part !== ""),
      focus: typed.focus
    });
  }
  if (state.remote === "on" || state.remote === "no-dialog" || state.remoteFor === "type") {
    // The open keys end with Enter on most TVs, which chooses On.
    return view("dialog", { on: true, boxes: boxesOf(state.tv?.developerIp), focus: -1 });
  }
  return view("apps");
}

function tvView(state: InstallerState, art: Art, address: string): TvView {
  if (art === "search" || art === "no-tv" || art === "wifi") return view("home", { dim: true });
  if (art === "found" || art === "trusted" || art === "sign-in" || art === "stopped") {
    return view("home");
  }
  if (art === "installing" || art === "install-failed") {
    const progress = state.progress;
    const share =
      state.step === "handoff" || state.busy?.key === "install_phase_install"
        ? 1
        : progress && progress.total > 0
          ? progress.sent / progress.total
          : 0;
    return view("home", { shelf: true, share, failed: art === "install-failed" });
  }
  if (art === "done") return view("home", { shelf: true, focused: true });
  return dialogView(state, art, address);
}

/**
 * Where the camera looks (TV units). In the dialog it leans towards the focused box, always to the
 * right as the typing goes, and never so far that the dialog leaves the window.
 */
function camera(shown: TvView): [number, number] {
  // Home: the row of tiles and the TV's lower edge kept out; Apps: its title and the first tiles.
  if (shown.scene === "home") return shown.shelf ? [754, 500] : [724, 500];
  if (shown.scene === "apps") return [615, 440];
  // The restart: the dark screen and, under it, the TV's standby light.
  if (shown.scene === "black") return [824, 660];
  if (shown.focus === null || shown.focus < 0) return [824, 474];
  // The window is 1047 units wide on a computer: 45 units of room on each side of the dialog.
  return [824 + Math.min(45, Math.max(0, BOX[shown.focus] + 85 - 470) * 0.35), 494];
}

function box(i: number, value: string, typed: boolean): string {
  return (
    '<div class="tb x' +
    String(i) +
    '"><span class="v' +
    (typed || value !== "0" ? "" : " z") +
    '">' +
    escapeHtml(value) +
    "</span></div>" +
    (i < 3 ? '<i class="bd x' + String(i) + '"></i>' : "")
  );
}

/**
 * Six app tiles without names or logos (other apps' marks are not ours to draw), TizenShelf fourth.
 * Places are classes (the stylesheet's): the page carries no inline style.
 */
function tiles(shelf: boolean): string {
  let out = "";
  let other = 0;
  for (let i = 0; i < (shelf ? 7 : 6); i++) {
    if (shelf && i === 3) {
      out +=
        '<div class="tile p3 mine"><svg viewBox="0 0 64 64" aria-hidden="true"><use href="#tsm"/></svg>' +
        '<i class="veil"></i><i class="alert"></i></div><i class="tring"></i><span class="tlabel">TizenShelf</span>';
    } else {
      out += '<div class="tile p' + String(i) + " c" + String(other++ % 6) + '"></div>';
    }
  }
  return out;
}

function apps(): string {
  let grid = "";
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 6; c++) {
      const k = r * 6 + c;
      grid +=
        '<div class="at r' +
        String(r) +
        " k" +
        String(c) +
        '">' +
        (k % 4 === 3 ? "" : '<i class="c' + String(k % 6) + '"></i>') +
        "</div>";
    }
  }
  return grid;
}

const MARK =
  '<svg width="0" height="0" class="defs" aria-hidden="true"><defs>' +
  '<linearGradient id="tsg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' +
  tv.markLight +
  '"/><stop offset=".55" stop-color="' +
  tv.markMid +
  '"/><stop offset="1" stop-color="' +
  tv.markDeep +
  '"/></linearGradient>' +
  '<symbol id="tsm" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="url(#tsg)"/>' +
  '<path d="M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30" fill="none" stroke="' +
  tv.white +
  '" stroke-width="5.5" stroke-linecap="round"/>' +
  '<rect x="24.5" y="15" width="15" height="15" rx="4" fill="' +
  tv.white +
  '"/></symbol></defs></svg>';

const GEAR =
  '<svg viewBox="0 0 30 30" aria-hidden="true"><path d="M15 4.5l2 .4.6 2.4 1.9.8 2.1-1.3 1.6 1.6-1.3 2.1.8 1.9 2.4.6.4 2-.4 2-2.4.6-.8 1.9 1.3 2.1-1.6 1.6-2.1-1.3-1.9.8-.6 2.4-2 .4-2-.4-.6-2.4-1.9-.8-2.1 1.3-1.6-1.6 1.3-2.1-.8-1.9-2.4-.6-.4-2 .4-2 2.4-.6.8-1.9-1.3-2.1 1.6-1.6 2.1 1.3 1.9-.8.6-2.4zM15 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill-rule="evenodd"/></svg>';

/**
 * The window onto the TV for a page: `art` and `address` as the page gives them, `description` what
 * a screen reader says for it, `extra` a class (the split of a page that waits for Continue).
 */
export function tvWindow(
  state: InstallerState,
  art: Art,
  address: string,
  description: string,
  extra = ""
): string {
  const shown = tvView(state, art, address);
  const [cx, cy] = camera(shown);
  const developerMode = escapeHtml(installerText("art_developer_mode", "computer"));
  const attrs =
    ' data-art="' +
    art +
    '" data-scene="' +
    shown.scene +
    '" data-focus="' +
    (shown.focus === null ? "" : shown.focus < 0 ? "sw" : "b" + String(shown.focus)) +
    '"' +
    (shown.on ? " data-on" : "") +
    (shown.shelf ? " data-shelf" : "") +
    (shown.focused ? " data-focused" : "") +
    (shown.failed ? " data-failed" : "") +
    (shown.dim ? " data-dim" : "");
  return (
    '<div class="win' +
    extra +
    '" role="img" aria-label="' +
    escapeHtml(description) +
    '"' +
    attrs +
    // The page's script sets these as custom properties (client.ts, settle).
    ' data-cx="' +
    String(cx) +
    '" data-cy="' +
    String(cy) +
    '" data-share="' +
    String(Math.round(shown.share * 1000) / 1000) +
    '"><div class="cam"><div class="tvb">' +
    '<div class="scr">' +
    '<div class="ly home"><span class="clock">20:14</span>' +
    tiles(shown.shelf) +
    "</div>" +
    '<div class="ly apps"><span class="h2">' +
    escapeHtml(installerText("art_apps", "computer")) +
    '</span><span class="chip">' +
    GEAR +
    "</span>" +
    apps() +
    "</div>" +
    '<div class="ly scrim"></div>' +
    '<div class="dlg"><span class="dt">' +
    developerMode +
    '</span><span class="dr">' +
    developerMode +
    '</span><div class="sw"><i class="ind"></i><span class="on">On</span><span class="off">Off</span></div>' +
    '<i class="ln l1"></i><i class="ln l2"></i><span class="ipl">' +
    escapeHtml(installerText("art_host_pc_ip", "computer")) +
    "</span>" +
    shown.boxes.map((value, i) => box(i, value, shown.typed[i])).join("") +
    '<span class="key ok">OK</span><span class="key cancel">Cancel</span>' +
    '<i class="ring rsw"></i><i class="ring rbox"></i></div>' +
    '<div class="ly black"></div><div class="ly gloss"></div>' +
    '</div><i class="led"></i></div></div></div>'
  );
}

/** Once per page: the TizenShelf mark the windows draw. */
export const tvDefs = MARK;
