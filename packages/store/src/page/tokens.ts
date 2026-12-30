// SPDX-License-Identifier: GPL-3.0-only
// Design tokens of the store page: colours, radii, shadows, type scale and the 12-column grid.
// `ev` is the "Evening" look: a warm dark room, art that supplies the colour, focus that
// lifts. `colors` and the grid serve the screens not moved to it yet; their ground and text are
// already the Evening ones, so every screen sits in the same room.
// The page runs on Chromium 47 (no CSS custom properties): these values are substituted into
// page.css at build time (see css.ts) and read directly by components for inline styles.

export const colors = {
  ground: "#0d0c0b",
  raised: "#1f1d1b",
  overlay: "#2f2c29",
  text: "#f5f5f7",
  text2: "#dddce0",
  muted: "#a3a2a5",
  faint: "#7c7a79",
  /** The mark's terracotta: the mark only. */
  focus: "#ff8a4c",
  // Success is white text with a tick; the one alert hue (amber) carries warnings and failures.
  ok: "#f5f5f7",
  warn: "#dfb88a",
  err: "#dfb88a",
  warnPlate: "#3a2a1a",
  onPlate: "#151413",
  markShelf: "#0a1830"
};

/** The Evening look. Chromium 47 has no custom properties: css.ts and components read these. */
export const ev = {
  ground: "#0d0c0b",
  /** Focus on a picture of any colour: a gap of the ground, then the white ring (4 px each). */
  ring: "0 0 0 4px #0d0c0b,0 0 0 8px #fff",
  text: "#f5f5f7",
  /** Body text over art. */
  text2: "rgba(245,245,247,.92)",
  /** Secondary text: the same white at 62 %; 80 % in a focused row. */
  muted: "rgba(245,245,247,.62)",
  mutedLit: "rgba(245,245,247,.8)",
  passed: "#f5f5f7",
  attention: "#dfb88a",
  /** Text on the focused plate, the one white fill on screen. */
  ink: "#151413",
  /** Light fills over art: panels, buttons at rest, the selected tab, focused rows. */
  panel: "rgba(255,255,255,.075)",
  fill: "rgba(255,255,255,.17)",
  sel: "rgba(255,255,255,.16)",
  row: "rgba(255,255,255,.13)",
  /** A focused row: a plate, never a white slab (only buttons and keys turn white). */
  plate: "rgba(255,255,255,.12)",
  hair: "rgba(255,255,255,.12)",
  /** The hairline between facts set side by side. */
  sep: "rgba(255,255,255,.16)",
  /** The top bar's track: dark enough that it reads over any picture behind it, light enough (with
   * its hairline) that a TV's black does not swallow it. */
  bar: "rgba(30,28,26,.9)",
  /** `iconRow`: a row whose icon takes the ring; its corner follows the ring's, 12 px out. */
  radius: { button: 16, card: 22, row: 26, iconRow: 44, panel: 30, icon: 0.225 },
  /** Focus scale per kind of item. */
  // (a card's: 278 px from its 248, a whole number. The browser keeps a lifted card's drawing once it is
  // down; made for a part of a pixel, its thin rim is smeared for as long as it shows)
  lift: { card: 278 / 248, button: 1.06, row: 1.025, icon: 1.12, tab: 1.06, panel: 1.015 },
  /** Focus shadows: drawn once on a layer whose opacity changes, never animated themselves. */
  shadow: {
    card: "0 22px 36px rgba(0,0,0,.65)",
    button: "0 18px 40px rgba(0,0,0,.5)",
    row: "0 24px 50px rgba(0,0,0,.45)"
  },
  /** Curves and durations; nothing else moves. */
  ease: "cubic-bezier(.2,.9,.25,1)",
  fadeEase: "cubic-bezier(.4,0,.2,1)",
  /** (`rest`: the focus has stopped on a card, and the screen may be about its app) */
  ms: {
    press: 70,
    rest: 160,
    focus: 240,
    card: 260,
    scroll: 340,
    fade: 520,
    text: 200,
    enter: 360
  },
  safe: { x: 96, top: 48, bottom: 1026 },
  /** A square card: six across the safe area (6 x 248 + 5 x 48 = 1728). */
  card: { w: 248, h: 248, gap: 48 },
  /** An app's icon as the one large picture of a screen, square; its corners as a card's, in scale. */
  tile: 400,
  family: '"Overpass Vietnamese", "Overpass", "SamsungOne", "Tizen Sans", "Noto Sans", sans-serif'
};

/**
 * High contrast, the TV's accessibility setting (class os-hc on html, tv-settings.ts): each value on
 * the left is drawn as the one on the right (css.ts). Words are white; fills are opaque, so no
 * picture shows through them; the focus ring is solid white, with no gap of the ground in it.
 */
export const contrast: Record<string, string> = {
  [ev.text2]: "#fff",
  [ev.muted]: "#fff",
  [ev.mutedLit]: "#fff",
  [colors.text2]: "#fff",
  [colors.muted]: "#fff",
  [ev.panel]: "#1f1e1d",
  [ev.fill]: "#3a3937",
  [ev.sel]: "#373634",
  [ev.row]: "#302f2d",
  [ev.plate]: "#2e2d2b",
  [ev.bar]: "#1e1c1a",
  [ev.ring]: "0 0 0 8px #fff"
};

/** "transform 240ms cubic-bezier(...)": a transition of `prop` on one of the Evening timings. */
export function move(prop: string, ms: number, ease?: string): string {
  return prop + " " + String(ms) + "ms " + (ease ?? ev.ease);
}

/** A colour per category: the ambient field behind an app's own icon (art.tsx, via artColor). */
export const lines: Record<string, { color: string }> = {
  video: { color: "#3faff3" },
  audio: { color: "#da83be" },
  photos: { color: "#649029" },
  tools: { color: "#497cfd" },
  games: { color: "#a569bf" },
  developers: { color: "#dfe5ec" }
};

export const radius = { s: 12, m: 20, l: 28, strip: 24, icon: "22%", pill: "50%" };

const SH = "rgba(0,0,0,.5)";
const RIM = "rgba(255,255,255,.07)";
/** Elevation steps of the screens' surfaces. */
export const shadows = {
  sh: SH,
  rim: RIM,
  control: "inset 0 1px 0 " + RIM + ",0 6px 16px " + SH,
  panel: "inset 0 1px 0 " + RIM + ",0 2px 6px " + SH + ",0 18px 44px " + SH,
  icon: "inset 0 1px 0 rgba(255,255,255,.22),0 8px 22px " + SH,
  edge: "inset 0 0 0 1px rgba(255,255,255,.08)",
  media: "inset 0 0 0 1px " + RIM + ",0 4px 10px " + SH + ",0 26px 60px " + SH
};

// Four steps a screen; `hero` is Home's alone. Steps closer than 8 px do not read as levels at 3 m.
export const type = {
  // Overpass is Latin only; the TV's own fonts cover the other scripts (Arabic, Hebrew, CJK, ...).
  family: '"Overpass Vietnamese", "Overpass", "SamsungOne", "Tizen Sans", "Noto Sans", sans-serif',
  secondary: 24,
  body: 32,
  head: 44,
  title: 68,
  appName: 104,
  hero: 128
};

/** `k`: how large the frame is drawn in its window (index.tsx), under 1 at 1280x720. */
export const FRAME = { w: 1920, h: 1080, safeY: 54, k: 1 };

/** The first row of a screen under the top bar (the bar's pill ends at 120). */
export const TOP = 156;

// ---- 12-column grid between the 96 px margins: x from 96 to 1824, column 122, gutter 24 ----
export const GRID = { left: 96, right: 1824, columns: 12, col: 122, gutter: 24 };
const PITCH = GRID.col + GRID.gutter; // 146

/** Left edge of column `n` (0-based; `colX(12)` is 1848, one gutter past the last column's right edge). */
export function colX(n: number): number {
  return GRID.left + n * PITCH;
}

/** Width of a block spanning `k` columns, including the gutters between them. `spanW(12)` is 1728. */
export function spanW(k: number): number {
  return k * GRID.col + (k - 1) * GRID.gutter;
}

/**
 * Filled panels hang outside the grid by their inner padding so the text inside stays on a grid line:
 * a panel whose content starts at `x` with `width` and padding `p` is `{ x: x - p, w: width + 2 * p }`.
 */
export function hang(x: number, width: number, padding: number): { x: number; w: number } {
  return { x: x - padding, w: width + 2 * padding };
}

/** Mirror a left edge for right-to-left layouts: x' = 1920 - x - width. */
export function mirrorX(x: number, width: number): number {
  return FRAME.w - x - width;
}
