// SPDX-License-Identifier: GPL-3.0-only
// The one drawing of each step: the TV in the state the person should see on it, as the phone
// installer draws it (installer-android/android-src/Art.kt). Drawn in 360 x 220 units: a 16:9
// panel and its stand, which stay put while the screen changes. Nothing in it moves by itself.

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
  | "search"
  | "found"
  | "no-tv"
  | "wifi"
  | "developer"
  | "switch"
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

/** The screen inside the bezel, and its middle. */
const SCREEN = { x: 18, y: 8, w: 324, h: 182 };
const MID = { x: SCREEN.x + SCREEN.w / 2, y: SCREEN.y + SCREEN.h / 2 };

/** The TizenShelf mark: a warm tile, a shelf and a box, `side` units wide, at (x, y). */
function mark(x: number, y: number, side: number): string {
  return el(
    "g",
    {
      transform: "translate(" + String(x) + " " + String(y) + ") scale(" + String(side / 64) + ")"
    },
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
    "linearGradient",
    { id: "glass", x1: 0, y1: 0, x2: 1, y2: 1 },
    el("stop", { offset: 0, "stop-color": tv.glassTop }) +
      el("stop", { offset: 1, "stop-color": tv.glassBottom })
  ) +
    el(
      "linearGradient",
      { id: "mark", x1: 0, y1: 0, x2: 64, y2: 64, gradientUnits: "userSpaceOnUse" },
      el("stop", { offset: 0, "stop-color": tv.markLight }) +
        el("stop", { offset: 0.55, "stop-color": tv.markMid }) +
        el("stop", { offset: 1, "stop-color": tv.markDeep })
    )
);

/** The TV itself, the same in every step: the panel with its bezel, and the stand under it. */
export function tvBody(): string {
  return el(
    "svg",
    { class: "tv", viewBox: "0 0 360 220", "aria-hidden": "true" },
    DEFS +
      rect(10, 0, 340, 198, 12, { fill: tv.bezel }) +
      rect(SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, 5, { fill: "url(#glass)" }) +
      rect(129, 210, 102, 6, 3, { fill: tv.stand })
  );
}

/** Five app tiles across 70 % of the screen; `mine` is TizenShelf, focused, `failed` with an alert. */
function shelf(width: number, y: number, mine = -1, failed = false, dim = false): string {
  // The gap is 6 % of the row, as the store's shelf; five tiles share the rest.
  const gap = width * 0.06;
  const tile = (width - 4 * gap) / 5;
  const left = MID.x - width / 2;
  let out = "";
  for (let i = 0; i < 5; i++) {
    const x = left + i * (tile + gap);
    if (i !== mine) {
      out += rect(x, y, tile, tile, tile * 0.16, { fill: tv.tile });
      continue;
    }
    // Focused: a little larger, with a ring in the TV's focus white.
    const big = tile * 1.12;
    const bx = x - (big - tile) / 2;
    const by = y - (big - tile) / 2;
    out +=
      rect(bx - 1.5, by - 1.5, big + 3, big + 3, big * 0.16 + 1.5, {
        fill: tv.tileBack,
        stroke: tv.focusRing,
        "stroke-width": 3
      }) +
      mark(bx + big * 0.15, by + big * 0.15, big * 0.7) +
      (failed
        ? el("circle", {
            cx: bx + big,
            cy: by,
            r: big * 0.14,
            fill: tv.bad,
            stroke: tv.field,
            "stroke-width": 3
          })
        : "");
  }
  return dim ? el("g", { opacity: 0.55 }, out) : out;
}

/** An outline icon drawn in a 48 x 48 box, a fifth as wide as the screen, in the middle. */
function glyph(inner: string): string {
  const side = SCREEN.w * 0.22;
  return el(
    "g",
    {
      transform:
        "translate(" +
        String(MID.x - side / 2) +
        " " +
        String(MID.y - side / 2) +
        ") scale(" +
        String(side / 48) +
        ")",
      fill: "none",
      stroke: tv.dim,
      "stroke-width": 3.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    },
    inner
  );
}

interface Labels {
  developerMode: string;
  hostPcIp: string;
  apps: string;
}

/** What the TV's own screens say, in the page's language. */
function labels(): Labels {
  return {
    developerMode: installerText("art_developer_mode", "computer"),
    hostPcIp: installerText("art_host_pc_ip", "computer"),
    apps: installerText("art_apps", "computer")
  };
}

/** The TV's Developer mode box: the switch, and the Host PC IP with `address`; `focus` is the TV's focus. */
function developer(on: boolean, address: string, focus: "switch" | "address" | null): string {
  const words = labels();
  const w = SCREEN.w * 0.62;
  const x = MID.x - w / 2;
  const y = MID.y - 60;
  const inset = w * 0.07;
  const size = 11.6;
  const right = x + w - inset;
  const ring = { fill: "none", stroke: tv.focus, "stroke-width": 2 };
  const field = Math.max(52, address.length * 6.6 + 16);
  return (
    rect(x, y, w, 120, 14, { fill: tv.panel }) +
    text(words.developerMode, x + inset, y + 26, size * 1.15, tv.panelTitle, {
      "font-weight": 700
    }) +
    rect(x + inset, y + 38, w - 2 * inset, 1, 0, { fill: tv.panelRule }) +
    text(words.developerMode, x + inset, y + 60, size, tv.panelText) +
    rect(right - 30, y + 48, 30, 16, 8, { fill: on ? tv.focus : tv.switchOff }) +
    el("circle", { cx: on ? right - 8 : right - 22, cy: y + 56, r: 6, fill: tv.white }) +
    (focus === "switch" ? rect(right - 31, y + 47, 32, 18, 9, ring) : "") +
    rect(x + inset, y + 74, w - 2 * inset, 1, 0, { fill: tv.panelRule }) +
    text(words.hostPcIp, x + inset, y + 96, size, tv.panelText) +
    rect(right - field, y + 82, field, 20, 4.5, { fill: tv.field }) +
    (focus === "address" ? rect(right - field, y + 82, field, 20, 4.5, ring) : "") +
    text(address, right - 8, y + 96, size, tv.panelTitle, {
      "text-anchor": "end",
      "font-variant-numeric": "tabular-nums"
    })
  );
}

function screenOf(art: Art, address: string): string {
  const shelfWidth = SCREEN.w * 0.7;
  const shelfTop = MID.y - (shelfWidth * 0.76) / 5 / 2;
  if (art === "search" || art === "stopped") return shelf(shelfWidth, shelfTop, -1, false, true);
  if (art === "found") return shelf(shelfWidth, shelfTop);
  if (art === "installing") return shelf(shelfWidth, shelfTop, 2);
  if (art === "install-failed") return shelf(shelfWidth, shelfTop, 2, true);
  if (art === "no-tv") {
    return glyph(
      el("path", {
        d: "M9 10h30a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3zM17 41h14"
      })
    );
  }
  if (art === "wifi") {
    return glyph(
      el("path", { d: "M6 19a26 26 0 0 1 36 0M12 26a17 17 0 0 1 24 0M18.5 33a8 8 0 0 1 11 0" }) +
        el("circle", { cx: 24, cy: 39.5, r: 1.5, fill: tv.dim })
    );
  }
  if (art === "developer") return developer(false, address, null);
  if (art === "switch") return developer(false, address, "switch");
  if (art === "set" || art === "restart-now" || art === "address-wrong") {
    return developer(true, address, "address");
  }
  // Dark while it restarts.
  if (art === "restarting")
    return rect(SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, 5, { fill: tv.dark });
  if (art === "trusted") {
    const r = SCREEN.w * 0.11;
    return (
      el("circle", { cx: MID.x, cy: MID.y, r, fill: tv.passed, "fill-opacity": 0.14 }) +
      el(
        "g",
        {
          transform:
            "translate(" +
            String(MID.x - r * 0.46) +
            " " +
            String(MID.y - r * 0.46) +
            ") scale(" +
            String((r * 0.92) / 24) +
            ")"
        },
        el("path", {
          d: "M5 12.5l4.5 4.5L19 7.5",
          fill: "none",
          stroke: tv.passed,
          "stroke-width": 2.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
      )
    );
  }
  if (art === "sign-in") {
    const w = SCREEN.w * 0.34;
    const h = w / 1.55;
    const pad = w * 0.07;
    return el(
      "g",
      { transform: "rotate(-3 " + String(MID.x) + " " + String(MID.y) + ")" },
      rect(MID.x - w / 2, MID.y - h / 2, w, h, 12, { fill: tv.panel }) +
        [1, 0.7, 0.45]
          .map((share, i) =>
            rect(MID.x - w / 2 + pad, MID.y - h / 2 + pad + i * 11, (w - 2 * pad) * share, 6, 3, {
              fill: tv.bar
            })
          )
          .join("") +
        el("circle", {
          cx: MID.x + w / 2 - pad - 13,
          cy: MID.y + h / 2 - pad - 13,
          r: 10,
          fill: "none",
          stroke: tv.passed,
          "stroke-width": 2.4
        }) +
        el("path", {
          d:
            "M" +
            String(MID.x + w / 2 - pad - 17.5) +
            " " +
            String(MID.y + h / 2 - pad - 12.5) +
            "l3.3 3.3 5.5-6.6",
          fill: "none",
          stroke: tv.passed,
          "stroke-width": 2.4,
          "stroke-linecap": "round",
          "stroke-linejoin": "round"
        })
    );
  }
  // Done: TizenShelf among the TV's apps, focused.
  const width = SCREEN.w * 0.76;
  const top = MID.y - (width * 0.76) / 5 / 2 + 8;
  return text(labels().apps, MID.x - width / 2, top - 12, 12, tv.dim) + shelf(width, top, 2);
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
    '" viewBox="0 0 360 220" role="img" aria-label="' +
    escapeHtml(description) +
    '">' +
    screenOf(art, address) +
    "</svg>"
  );
}
