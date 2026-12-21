// SPDX-License-Identifier: GPL-3.0-only
// Every colour, size and font of the installer's page. A new palette changes this file and nothing else.

/**
 * The store's "Evening" scheme, as the site and the phone installer draw it
 * (installer-android/android-src/Theme.kt): light or dark with the system. One plate is the one
 * main action; the accent marks only what is under way.
 */
export interface Scheme {
  ground: string;
  raised: string;
  overlay: string;
  text: string;
  text2: string;
  muted: string;
  hair: string;
  accent: string;
  link: string;
  plate: string;
  onPlate: string;
  ok: string;
  bad: string;
}

export const light: Scheme = {
  ground: "#faf8f6",
  raised: "#f1ede9",
  overlay: "#e4dfda",
  text: "#151413",
  text2: "#3a3633",
  muted: "#6a645f",
  hair: "rgba(21, 20, 19, 0.12)",
  accent: "#b2491f",
  link: "#a3401a",
  plate: "#151413",
  onPlate: "#faf8f6",
  ok: "#2e6a3e",
  bad: "#b3261e"
};

export const dark: Scheme = {
  ground: "#0d0c0b",
  raised: "#1a1817",
  overlay: "#2b2826",
  text: "#f5f5f7",
  text2: "#d6d5d8",
  muted: "#9d9c9f",
  hair: "rgba(255, 255, 255, 0.12)",
  accent: "#ff8a4c",
  link: "#ffb08a",
  plate: "#f5f5f7",
  onPlate: "#151413",
  ok: "#82e09f",
  bad: "#ff9b8f"
};

/** The TV's own colours: the same in both schemes, as a TV screen is dark in any room. */
export const tv = {
  bezel: "#1d1b1a",
  stand: "#2b2826",
  glassTop: "#262a31",
  glassBottom: "#121316",
  /** The screen while the TV restarts. */
  dark: "#08090b",
  white: "#ffffff",
  tile: "#3a3633",
  tileBack: "#2b2826",
  focusRing: "#f5f5f7",
  panel: "#2f3238",
  panelTitle: "#f5f5f7",
  panelText: "#d6d5d8",
  panelRule: "rgba(255, 255, 255, 0.1)",
  switchOff: "#4a4d55",
  field: "#1a1c20",
  /** The TV's own focus, and Developer mode on. */
  focus: "#ff8a4c",
  dim: "#9d9c9f",
  bar: "#5b5f69",
  passed: "#82e09f",
  /** The panel's shadow on the page. */
  shadow: "rgba(0, 0, 0, 0.35)",
  bad: "#ff9b8f",
  /** The mark's tile, top left to bottom right. */
  markLight: "#ffc58a",
  markMid: "#ff8a4c",
  markDeep: "#e5532e"
} as const;

/** Pixels. Space runs on a base of 8. */
export const size = {
  space1: 8,
  space2: 16,
  space3: 24,
  space4: 32,
  space6: 48,
  space8: 64,
  space9: 72,
  space11: 88,
  small: 16,
  body: 18,
  /** Two lines of a long headline still fit beside the drawing. */
  headline: 38,
  narrowHeadline: 32,
  address: 17,
  /** The address to check on the TV, read across the room. */
  addressLarge: 32,
  /** The main button: tall enough for a pointer and a finger, and wide enough to be the main one. */
  control: 56,
  controlWidth: 240,
  bar: 64,
  /** The 2 px line of the steps done, and the 4 px bar inside the button. */
  stepLine: 2,
  progress: 4,
  radius: 14,
  keyRadius: 5,
  stepBadge: 24,
  icon: 20,
  /** The marks beside a line of text, and the smallest thing a pointer or a finger can hit. */
  mark: 18,
  touch: 44,
  /** A press beside the main one. */
  quiet: 48,
  /** The drawing's shadow on the ground: offset and blur. */
  shadowY: 24,
  shadowBlur: 30,
  underline: 4,
  focus: 2,
  hairline: 1,
  /** The words' column; a line of text stays under 36 characters at the body size. */
  words: 520,
  line: 420,
  page: 1360,
  /** Below this width the drawing goes above the words. */
  narrow: 900,
  /** From here (and this tall) the whole page is drawn larger, as a TV-sized monitor is sat back from. */
  wide: 2200,
  wideHeight: 1200
} as const;

export const font = {
  /** The store's own face; the system's fills the letters it lacks. */
  family: 'Overpass, system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, sans-serif',
  regular: "400",
  strong: "700",
  heavy: "800",
  leading: "1.45",
  leadingTight: "1.14",
  tracking: "-0.01em",
  keyWidth: "1.7em"
} as const;

/**
 * Milliseconds and curves. A step change is 300 ms: the old words leave in 90 ms, 6 px up, the new
 * ones come from 10 px below in 210 ms. Nothing loops.
 */
export const motion = {
  fadeOut: 90,
  fadeIn: 210,
  leaveRise: 6,
  enterRise: 10,
  /** How long after a step change a redraw still belongs to its entrance. */
  enterWindow: 210,
  art: 300,
  state: 150,
  share: 500,
  decelerate: "cubic-bezier(0.2, 0.9, 0.25, 1)",
  accelerate: "cubic-bezier(0.4, 0, 1, 1)"
} as const;
