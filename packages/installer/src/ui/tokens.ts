// SPDX-License-Identifier: GPL-3.0-only
// Every colour, size and font of the installer's page. A new palette changes this file and nothing else.

/**
 * The store's "Evening" scheme, as the site and the phone installer draw it
 * (installer-android/android-src/Theme.kt): light or dark with the system. One plate is the one
 * main action; the accent marks only the part of the address being typed.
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

/** The TizenShelf mark's tile, top left to bottom right, and what is on it. */
export const mark = {
  tile: "#ece4d6",
  ink: "#1d1a17",
  bag: "M19.52 24.2H37.36V28.641A2.05 2.05 0 1 0 39.9 28.641V24.2H44.48Q46.04 24.2 46.23 25.76L47.99 49.16Q48.19 51.89 45.45 51.89H18.55Q15.81 51.89 16.01 49.16L17.77 25.76Q17.96 24.2 19.52 24.2ZM27.42 30.25A2.05 2.05 0 1 0 23.32 30.25A2.05 2.05 0 1 0 27.42 30.25Z",
  /** A line of 2.54 units, from the bag's top edge to its open end. */
  handle: "M38.63 24.2V19.52A6.63 6.63 0 0 0 25.37 19.52V20.11"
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
  /** Two lines of a long headline still fit beside the window. */
  headline: 44,
  narrowHeadline: 32,
  address: 17,
  /** The address to check on the TV, read across the room: the largest text on its screen. */
  addressLarge: 60,
  narrowAddress: 48,
  /** An address of more than 12 characters, which would not fit on one line. */
  addressLong: 50,
  narrowAddressLong: 38,
  /** The main button: tall enough for a pointer and a finger, and wide enough to be the main one. */
  control: 56,
  controlWidth: 240,
  bar: 64,
  radius: 14,
  /** Presses are pills, as the store's. */
  pill: 28,
  keyRadius: 5,
  stepBadge: 24,
  icon: 20,
  /** The marks beside a line of text, and the smallest thing a pointer or a finger can hit. */
  mark: 18,
  touch: 44,
  /** A press beside the main one. */
  quiet: 48,
  underline: 4,
  focus: 2,
  hairline: 1,
  /** The words' column; a line of text stays under 36 characters at the body size. */
  words: 520,
  line: 420,
  page: 1360,
  /** Below this width the drawing goes above the words. */
  narrow: 900,
  /** A narrow window less tall than this has no room for the drawing: the words come first. */
  short: 480,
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
  /** The headline and the address: large type set a little tighter. */
  trackingTight: "-0.02em",
  /** The step's place in the bar. */
  trackingLabel: "0.01em",
  keyWidth: "1.7em"
} as const;

/**
 * Milliseconds and curves. A step change: the old words leave 8 px up in 120 ms, the new ones come
 * from 12 px below in 320 ms, one part 40 ms after the other. The line over them has its own motion
 * (line.ts). Reduced motion: opacity only, at most 180 ms.
 */
export const motion = {
  fadeOut: 120,
  fadeIn: 320,
  leaveRise: 8,
  enterRise: 12,
  stagger: 40,
  /** How long after a step change a redraw still belongs to its entrance. */
  enterWindow: 520,
  state: 150,
  reduced: 180,
  decelerate: "cubic-bezier(0.16, 1, 0.3, 1)",
  accelerate: "cubic-bezier(0.4, 0, 1, 1)"
} as const;
