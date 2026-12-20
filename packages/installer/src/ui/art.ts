// SPDX-License-Identifier: GPL-3.0-only
// The one large drawing of each step: the TV in the state the person should see on it, as the
// phone installer draws it (installer-android/android-src/Art.kt), with this computer in place
// of the phone. Drawn in 380 x 240 units; the TV body stays put while its screen changes.

import { installerText } from "@tizenshelf/core/dist/installer-strings";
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

/** What the TV shows. */
export type Art =
  | "found"
  | "no-tv"
  | "developer"
  | "set"
  | "restart"
  | "restart-now"
  | "restarting"
  | "address-wrong"
  | "trusted"
  | "sign-in"
  | "installing"
  | "install-failed"
  | "done";

type Attrs = Record<string, string | number>;

function el(name: string, attrs: Attrs, inner = ""): string {
  let out = "<" + name;
  for (const key of Object.keys(attrs)) out += " " + key + '="' + String(attrs[key]) + '"';
  return out + (inner ? ">" + inner + "</" + name + ">" : "/>");
}

function rect(x: number, y: number, w: number, h: number, r: number, extra: Attrs): string {
  return el("rect", { x, y, width: w, height: h, rx: r, ...extra });
}

function text(
  value: string,
  x: number,
  y: number,
  fontSize: number,
  fill: string,
  extra: Attrs = {}
): string {
  return el("text", { x, y, "font-size": fontSize, fill, ...extra }, escapeHtml(value));
}

/** A soft shadow under a rounded shape, the light from the top left like the screen's gloss. */
function shadow(w: number, h: number, r: number, extra: Attrs = {}): string {
  return (
    rect(1.5, 3, w, h, r, { fill: tv.shadow, "fill-opacity": 0.16, ...extra }) +
    rect(3, 6, w, h, r, { fill: tv.shadow, "fill-opacity": 0.12, ...extra })
  );
}

function at(x: number, y: number, inner: string, extra: Attrs = {}, turn = 0): string {
  return el(
    "g",
    {
      transform:
        "translate(" +
        String(x) +
        " " +
        String(y) +
        ")" +
        (turn ? " rotate(" + String(turn) + ")" : ""),
      ...extra
    },
    inner
  );
}

/** The TizenShelf mark: a warm tile, a shelf and a box, `side` units wide. */
function mark(side: number): string {
  return el(
    "g",
    { transform: "scale(" + String(side / 64) + ")" },
    rect(0, 0, 64, 64, 15, { fill: "url(#mark)" }) +
      el("path", {
        d: "M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30",
        fill: "none",
        stroke: tv.white,
        "stroke-width": 5.5,
        "stroke-linecap": "round"
      }) +
      rect(24.5, 15, 15, 15, 4, { fill: tv.white })
  );
}

const DEFS = el(
  "defs",
  {},
  el(
    "radialGradient",
    { id: "lit", cx: 190, cy: 95, r: 160, gradientUnits: "userSpaceOnUse" },
    el("stop", { offset: 0, "stop-color": tv.litCentre }) +
      el("stop", { offset: 1, "stop-color": tv.litEdge })
  ) +
    el(
      "linearGradient",
      { id: "dim", x1: 0, y1: 22, x2: 0, y2: 184, gradientUnits: "userSpaceOnUse" },
      el("stop", { offset: 0, "stop-color": tv.dimTop }) +
        el("stop", { offset: 1, "stop-color": tv.dimBottom })
    ) +
    el(
      "linearGradient",
      { id: "gloss", x1: 44, y1: 22, x2: 336, y2: 184, gradientUnits: "userSpaceOnUse" },
      el("stop", { offset: 0, "stop-color": tv.gloss }) +
        el("stop", { offset: 0.4, "stop-color": tv.gloss, "stop-opacity": 0 })
    ) +
    el(
      "linearGradient",
      { id: "mark", x1: 0, y1: 0, x2: 64, y2: 64, gradientUnits: "userSpaceOnUse" },
      el("stop", { offset: 0, "stop-color": tv.markLight }) +
        el("stop", { offset: 0.55, "stop-color": tv.markMid }) +
        el("stop", { offset: 1, "stop-color": tv.markDeep })
    ) +
    el(
      "linearGradient",
      { id: "shell", x1: 0, y1: 0, x2: 32, y2: 0, gradientUnits: "userSpaceOnUse" },
      el("stop", { offset: 0, "stop-color": tv.remoteLight }) +
        el("stop", { offset: 1, "stop-color": tv.remoteDark })
    )
);

/** The TV itself, the same in every step: floor shadow, stand, body. */
export function tvBody(): string {
  return el(
    "svg",
    { class: "tv", viewBox: "0 0 380 240", "aria-hidden": "true" },
    DEFS +
      el("ellipse", { class: "fl", cx: 190, cy: 207, rx: 134, ry: 7 }) +
      rect(172, 186, 36, 16, 3, { fill: tv.stand }) +
      rect(128, 200, 124, 7, 3.5, { fill: tv.foot }) +
      rect(38, 16, 304, 174, 12, { class: "tb", stroke: tv.bezel, "stroke-width": 1 })
  );
}

function screen(lit: boolean): string {
  return rect(44, 22, 292, 162, 7, { fill: lit ? "url(#lit)" : "url(#dim)" });
}

/** The TV's home: a row of app tiles, on and doing nothing yet. */
function home(): string {
  let out = "";
  for (let i = 0; i < 5; i++) {
    out += rect(104 + i * 36, 146, 28, 28, 7, {
      fill: tv.white,
      "fill-opacity": 0.1 + 0.03 * (i % 2)
    });
  }
  return out;
}

/** An arc around (cx, 0) from `from` to `to` degrees, clockwise from three o'clock. */
function arc(cx: number, radius: number, from: number, to: number): string {
  const point = (angle: number): string => {
    const rad = (angle * Math.PI) / 180;
    return (cx + radius * Math.cos(rad)).toFixed(2) + " " + (radius * Math.sin(rad)).toFixed(2);
  };
  return "M" + point(from) + "A" + String(radius) + " " + String(radius) + " 0 0 1 " + point(to);
}

/**
 * This computer, a laptop in front of the TV's lower left corner; its signal leaves the middle of
 * its lid as three arcs, aimed up into the screen.
 */
function computer(searching: boolean): string {
  let arcs = "";
  for (let index = 0; index < 3; index++) {
    const base = [0.9, 0.6, 0.35][index];
    arcs += el("path", {
      class: "pk",
      d: arc(37, 14 + 10 * index, -66, -16),
      fill: "none",
      "stroke-width": 4,
      "stroke-linecap": "round",
      "stroke-opacity": searching ? base : base * 0.35
    });
  }
  const lid =
    shadow(74, 48, 6) +
    rect(0, 0, 74, 48, 6, { fill: tv.device }) +
    rect(3.5, 3.5, 67, 39, 3.5, { class: "pa" }) +
    rect(10, 11, 30, 5, 2.5, { class: "p", "fill-opacity": 0.8 }) +
    rect(10, 21, 22, 4, 2, { class: "ov" }) +
    rect(46, 30, 18, 7, 3.5, { class: "p" });
  const base = el("path", { d: "M-7 48h88l-5 7H-2z", fill: tv.stand });
  return at(18, 136, arcs + lid + base);
}

/**
 * The remote, the power button or keys 1 to 5 being the ones left to press; `near` where the power
 * button is all that the page is about.
 */
function remote(power: boolean, near = false): string {
  let keys = "";
  let n = 0;
  for (const y of [30, 38, 46, 54]) {
    for (const x of [9, 16, 23]) {
      keys += el(
        "circle",
        !power && n < 5
          ? { class: "p", cx: x, cy: y, r: 2.6 }
          : { fill: tv.remoteKey, cx: x, cy: y, r: 2.6 }
      );
      n++;
    }
  }
  const drawn =
    shadow(32, 100, 16) +
    rect(0, 0, 32, 100, 16, { fill: "url(#shell)", stroke: tv.remoteRim, "stroke-width": 1 }) +
    el("circle", { cx: 16, cy: 15, r: 4, fill: tv.remotePower }) +
    (power
      ? el("circle", { class: "pk pulse", cx: 16, cy: 15, r: 8, fill: "none", "stroke-width": 2 })
      : "") +
    keys +
    el("circle", {
      cx: 16,
      cy: 78,
      r: 8,
      fill: "none",
      stroke: tv.remoteKey,
      "stroke-width": 1.6
    }) +
    el("circle", { cx: 16, cy: 78, r: 3, fill: tv.remoteKey });
  return near
    ? at(296, 34, el("g", { transform: "scale(1.62)" }, drawn), {}, 10)
    : at(306, 118, drawn, {}, 12);
}

/** The TV's Developer mode screen: off, set, set and waiting for the restart, or set wrong. */
function developer(art: Art, address: string, labels: Labels): string {
  const wrong = art === "address-wrong";
  const off = art === "developer";
  let out =
    screen(false) +
    rect(44, 22, 292, 162, 7, { fill: "url(#gloss)" }) +
    rect(88, 44, 204, 118, 12, { fill: tv.panel }) +
    text(labels.developerMode, 106, 70, 13, tv.panelTitle, { "font-weight": 600 }) +
    text(labels.developerMode, 106, 97, 10.5, tv.panelText);
  if (off) {
    out +=
      rect(246, 87, 30, 16, 8, { fill: tv.switchOff }) +
      el("circle", { cx: 254, cy: 95, r: 6, fill: tv.panelText }) +
      rect(241, 82, 40, 26, 13, { class: "pk pulse", fill: "none", "stroke-width": 2 });
  } else {
    out +=
      rect(246, 87, 30, 16, 8, wrong ? { fill: tv.wrongSwitch } : { class: "p" }) +
      el("circle", { cx: 268, cy: 95, r: 6, fill: tv.white });
  }
  const field: Attrs = wrong
    ? { stroke: tv.wrong, "stroke-width": 2 }
    : off
      ? { stroke: tv.switchOff, "stroke-width": 1 }
      : { class: "pk", "stroke-width": 2 };
  out +=
    el("path", { d: "M106 113.5h170", stroke: tv.panelRule, "stroke-width": 1 }) +
    text(labels.hostPcIp, 106, 139, 10.5, tv.panelText) +
    rect(168, 122, 108, 26, 6, { fill: wrong ? tv.wrongField : tv.field, ...field }) +
    // A long address (192.168.100.200) still fits beside the alert.
    text(
      address,
      177,
      140,
      address.length > 12 ? 9 : 12,
      wrong ? tv.wrongText : off ? tv.fieldOff : tv.white,
      {
        "font-weight": 600
      }
    );
  if (wrong) {
    out +=
      el("circle", { cx: 265, cy: 135, r: 7, fill: tv.wrong }) +
      rect(264, 130.5, 2, 5, 0, { fill: tv.alertInk }) +
      rect(264, 137, 2, 2, 0, { fill: tv.alertInk });
  } else if (art !== "set") {
    out += remote(!off, art === "restart-now");
  }
  return out;
}

interface Labels {
  developerMode: string;
  hostPcIp: string;
  apps: string;
  appName: string;
}

/** What the TV's own screens say, in the page's language. */
function labels(): Labels {
  return {
    developerMode: installerText("art_developer_mode", "computer"),
    hostPcIp: installerText("art_host_pc_ip", "computer"),
    apps: installerText("art_apps", "computer"),
    appName: installerText("app_short_name", "computer")
  };
}

function screenOf(art: Art, address: string): string {
  if (art === "found" || art === "no-tv") {
    const found = art === "found";
    return screen(found) + (found ? home() : "") + computer(found);
  }
  if (
    art === "developer" ||
    art === "set" ||
    art === "restart" ||
    art === "restart-now" ||
    art === "address-wrong"
  ) {
    return developer(art, address, labels());
  }
  if (art === "restarting") {
    const ring = { cx: 190, cy: 103, r: 20, fill: "none", "stroke-width": 4 };
    return (
      rect(44, 22, 292, 162, 7, { fill: tv.dark }) +
      el("circle", { ...ring, stroke: tv.litCentre }) +
      el("path", {
        class: "pk",
        d: "M190 83a20 20 0 0 1 17.3 30",
        fill: "none",
        "stroke-width": 4,
        "stroke-linecap": "round"
      })
    );
  }
  if (art === "trusted") {
    return (
      screen(false) +
      el("circle", {
        class: "grow",
        cx: 190,
        cy: 103,
        r: 64,
        fill: tv.passed,
        "fill-opacity": 0.1
      }) +
      el("circle", {
        class: "grow",
        cx: 190,
        cy: 103,
        r: 46,
        fill: tv.passed,
        "fill-opacity": 0.14
      }) +
      el("circle", { cx: 190, cy: 103, r: 32, fill: tv.passedDeep }) +
      el("path", {
        class: "draw",
        d: "m174 104 11 11 22-23",
        pathLength: 1,
        fill: "none",
        stroke: tv.white,
        "stroke-width": 6,
        "stroke-linecap": "round",
        "stroke-linejoin": "round"
      })
    );
  }
  if (art === "sign-in") {
    return (
      screen(true) +
      at(
        116,
        70,
        shadow(150, 98, 12) +
          rect(0, 0, 150, 98, 12, { class: "pa ovs", "stroke-width": 1 }) +
          rect(16, 18, 70, 7, 3.5, { class: "os", "fill-opacity": 0.75 }) +
          rect(16, 33, 96, 5, 2.5, { class: "ov" }) +
          rect(16, 44, 84, 5, 2.5, { class: "ov" }) +
          rect(16, 55, 60, 5, 2.5, { class: "ov" }) +
          el("path", { class: "p", d: "M114 66l-6 22 9-5 7 7 2-22z", "fill-opacity": 0.75 }) +
          el("circle", { class: "p", cx: 120, cy: 64, r: 16 }) +
          el("path", {
            class: "ops",
            d: "m113 64 5 5 9-9",
            fill: "none",
            "stroke-width": 3,
            "stroke-linecap": "round",
            "stroke-linejoin": "round"
          }),
        {},
        -5
      )
    );
  }
  if (art === "installing" || art === "install-failed") {
    return (
      screen(true) +
      at(166, 79, shadow(48, 48, 11) + mark(48)) +
      (art === "install-failed"
        ? el("circle", { cx: 213, cy: 80, r: 11, fill: tv.wrong }) +
          rect(211.6, 74, 2.8, 7.5, 0, { fill: tv.alertInk }) +
          rect(211.6, 83, 2.8, 2.8, 0, { fill: tv.alertInk })
        : "")
    );
  }
  // Done: the new app has landed in the middle of the TV's apps, focused.
  let tiles = "";
  [64, 112, 208, 256].forEach(function (x, index) {
    tiles += rect(x, 120, 40, 40, 9, { fill: tv.tiles[index] });
  });
  return (
    screen(true) +
    rect(44, 22, 292, 92, 7, { fill: tv.appsWash, "fill-opacity": 0.1 }) +
    text(labels().apps, 64, 58, 15, tv.panelTitle, { "font-weight": 600 }) +
    tiles +
    at(156, 116, el("g", { class: "drop" }, shadow(48, 48, 11) + mark(48))) +
    text(labels().appName, 180, 177, 10, tv.appsLabel, { "text-anchor": "middle" })
  );
}

/**
 * What the TV's screen shows, over tvBody(); `description` is what a screen reader says for the
 * drawing, `address` what the Host PC IP field holds.
 */
export function tvScreen(art: Art, address: string, description: string, extra = ""): string {
  return (
    '<svg class="scr' +
    extra +
    '" data-art="' +
    art +
    '" viewBox="0 0 380 240" role="img" aria-label="' +
    escapeHtml(description) +
    '">' +
    screenOf(art, address) +
    "</svg>"
  );
}
