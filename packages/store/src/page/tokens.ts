// Design tokens of the store page: colours, radii, shadows, type scale and the 12-column grid.
// Source of truth: docs/openshelf/design/direction.md, direction A "Night line".
// The page runs on Chromium 47 (no CSS custom properties): these values are substituted into
// page.css at build time (see css.ts) and read directly by components for inline styles.
// Written for TizenShelf (GPL-3.0).

export const colors = {
  ground: "#0a1530",
  raised: "#1d2d51",
  overlay: "#2c406d",
  text: "#f2f5fb",
  text2: "#cdd7ea",
  muted: "#a3b3d0",
  faint: "#7487a8",
  focus: "#ffc72c",
  ok: "#5fdc9f",
  warn: "#ff9a3c",
  err: "#ff6b79",
  warnPlate: "#3a2a1a",
  errPlate: "#43222f",
  onPlate: "#0a1530",
  markShelf: "#0a1830"
};

/** The category lines: filled roundel colour per category id (letter in `onPlate`). */
export const lines: Record<string, { letter: string; color: string }> = {
  video: { letter: "V", color: "#3faff3" },
  audio: { letter: "A", color: "#da83be" },
  photos: { letter: "P", color: "#649029" },
  tools: { letter: "T", color: "#497cfd" },
  games: { letter: "G", color: "#a569bf" },
  developers: { letter: "D", color: "#dfe5ec" }
};

export const radius = { s: 12, m: 20, l: 28, strip: 24, icon: "22%", pill: "50%" };

const SH = "rgba(0,4,16,.55)";
const RIM = "rgba(190,210,255,.10)";
/** Elevation steps. `focusRing` is the ring drawn as box-shadows (outlines ignore border-radius on Chromium 47). */
export const shadows = {
  sh: SH,
  rim: RIM,
  control: "inset 0 1px 0 " + RIM + ",0 6px 16px " + SH,
  panel: "inset 0 1px 0 " + RIM + ",0 2px 6px " + SH + ",0 18px 44px " + SH,
  icon: "inset 0 1px 0 rgba(255,255,255,.22),0 8px 22px " + SH,
  media: "inset 0 0 0 1px " + RIM + ",0 4px 10px " + SH + ",0 26px 60px " + SH,
  focusRing: "0 0 0 6px " + colors.ground + ",0 0 0 11px " + colors.focus,
  focusLift: "0 22px 48px " + SH + ",0 6px 14px " + SH,
  focusTileLift: "0 26px 50px " + SH,
  /** Full-width rows: ring inset by 5 px (no gap, no lift) so it stays inside the safe area. */
  focusRingInset: "inset 0 0 0 5px " + colors.focus
};

export const type = {
  // Overpass is Latin only; the TV's own fonts cover the other scripts (Arabic, Hebrew, CJK, ...).
  family: '"Overpass", "SamsungOne", "Tizen Sans", "Noto Sans", sans-serif',
  caps: 20,
  secondary: 24,
  body: 28,
  head: 34,
  title: 68,
  appName: 104,
  hero: 128
};

export const FRAME = { w: 1920, h: 1080, safeY: 54, rail: 136 };

// ---- 12-column grid: x from 184 to 1824, column 114.67, gutter 24 ----
export const GRID = { left: 184, right: 1824, columns: 12, col: 114.6667, gutter: 24 };
const PITCH = GRID.col + GRID.gutter; // 138.6667

/** Left edge of column `n` (0-based; `colX(12)` is 1850.67, one gutter past the last column's right edge). */
export function colX(n: number): number {
  return GRID.left + n * PITCH;
}

/** Width of a block spanning `k` columns, including the gutters between them. `spanW(12)` is 1640. */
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
