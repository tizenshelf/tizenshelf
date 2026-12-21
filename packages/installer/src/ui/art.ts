// SPDX-License-Identifier: GPL-3.0-only
// The TV, close, as the phone installer draws it (installer-android/android-src/Art.kt): a window
// onto its screen, laid out in the TV's own 1648 x 948 units. What is on the screen follows the
// engine's state (Home, Apps, the Developer mode dialog with its four boxes, the restart, the new
// tile, the certificate) and a camera pans the window to what matters. The markup only says what is
// shown (data-scene, data-focus, ...); the stylesheet moves it, with transform and opacity only, and
// the camera (client.ts, fit) only translates. Nothing moves by itself while the installer waits.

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
  | "there"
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
  /** A tick: the TV took this device. */
  trusted: boolean;
  /** Samsung's certificate over Home, for the TV of this model. */
  certificate: string | null;
}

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
    trusted: false,
    certificate: null,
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
    return view("black", { on: true, boxes: boxesOf(address), typed: ALL, focus: 3 });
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
  if (art === "found") return view("home");
  if (art === "trusted" || art === "stopped") return view("home", { trusted: true });
  if (art === "sign-in") return view("home", { certificate: state.tv?.model ?? "" });
  if (art === "there") return view("home", { shelf: true });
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

/** What a TV has apps for, not real apps: other apps' marks are not ours to draw (Art.kt, APPS). */
const GLYPHS = [
  "M8 5v14l11-7z",
  "M12 3v10.55a4 4 0 1 0 2 3.45V7h4V3z",
  "M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5z",
  "M7.5 6h9a4 4 0 0 1 4 3.5l1 7A2.4 2.4 0 0 1 17.5 18.3L15 16H9l-2.5 2.3A2.4 2.4 0 0 1 2.5 16.5l1-7a4 4 0 0 1 4-3.5z",
  "M19.35 10.04a7.5 7.5 0 0 0-14-2A6 6 0 0 0 6 20h13a5 5 0 0 0 .35-9.96z"
];
const CHECK = "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z";

function glyph(path: string): string {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
}

function app(place: string, index: number): string {
  const i = index % GLYPHS.length;
  return '<i class="' + place + " c" + String(i) + '">' + glyph(GLYPHS[i]) + "</i>";
}

/**
 * Five apps and TizenShelf in the second place, where the row makes room for it once it is there.
 * Places are classes (the stylesheet's): the page carries no inline style.
 */
function tiles(): string {
  return (
    GLYPHS.map((_, i) => app("tile p" + String(i), i)).join("") +
    '<div class="new"><div class="tile p1 mine"><svg viewBox="0 0 64 64" aria-hidden="true"><use href="#tsm"/></svg>' +
    '<span class="under"><i class="veil"></i></span><i class="alert"></i></div><i class="tring"></i><span class="tlabel">TizenShelf</span></div>'
  );
}

/** Samsung's certificate for this TV, a sheet of paper with its seal: what the sign-in gets. */
function certificate(model: string | null): string {
  return (
    '<div class="ly dark"></div><div class="cert"><span class="cs">Samsung</span><span class="cm">' +
    escapeHtml(model ?? "") +
    '</span><i class="cl l1"></i><i class="cl l2"></i><i class="cl l3"></i>' +
    '<svg viewBox="0 0 132 164" aria-hidden="true"><path class="rib" d="M30 90v74l20-14 14 14V100zM102 90v74l-20-14-14 14V100z"/>' +
    '<circle class="seal" cx="66" cy="62" r="60"/><circle class="edge" cx="66" cy="62" r="48"/>' +
    '<path class="ok" transform="translate(36 32) scale(2.5)" d="' +
    CHECK +
    '"/></svg></div>'
  );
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
        (k % 4 === 3 ? "" : app("", k)) +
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
    (shown.dim ? " data-dim" : "") +
    (shown.trusted ? " data-trusted" : "") +
    (shown.certificate === null ? "" : " data-cert");
  return (
    '<div class="win' +
    extra +
    '" role="img" aria-label="' +
    escapeHtml(description) +
    '"' +
    attrs +
    // The page's script sets it as a custom property (client.ts, settle).
    ' data-share="' +
    String(Math.round(shown.share * 1000) / 1000) +
    '"><div class="cam"><div class="tvb">' +
    '<div class="scr">' +
    '<div class="ly home"><span class="h1">' +
    escapeHtml(installerText("art_tonight", "computer")) +
    '</span><span class="h3">' +
    escapeHtml(installerText("art_continue", "computer")) +
    "</span>" +
    tiles() +
    '<i class="tick">' +
    glyph(CHECK) +
    "</i>" +
    certificate(shown.certificate) +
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
    '<div class="ly black"></div>' +
    '</div><i class="led"></i></div></div></div>'
  );
}

/** Once per page: the TizenShelf mark the windows draw. */
export const tvDefs = MARK;
