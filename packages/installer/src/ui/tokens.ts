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

/** The TV's own colours (installer-android/android-src/Art.kt): the same in both schemes, as a TV screen is dark in any room. */
export const tv = {
  glass: "#050506",
  body: "#0a0a0b",
  rim: "#2c2c2e",
  edge: "rgba(255, 255, 255, 0.08)",
  ink: "#f4f4f4",
  ink2: "#e4e6ea",
  ink3: "#b9bdc5",
  zero: "#6b717c",
  dialog: "#2b2f36",
  well: "#1a1d23",
  key: "#3b4049",
  line: "#4a505b",
  boxDot: "#8a909a",
  appTile: "#262a31",
  scrim: "rgba(0, 0, 0, 0.72)",
  black: "#040405",
  led: "#ff3b30",
  ledGlow: "rgba(255, 59, 48, 0.4)",
  /** The TV's own focus. */
  focus: "#ff8a4c",
  bad: "#ff9b8f",
  /** Words on a white plate on the TV (the switch's chosen side). */
  onWhite: "#151413",
  /** Home's light: warm from the featured picture, cool from the top left, on a dark ground. */
  homeWarm: "rgba(255, 138, 76, 0.2)",
  homeCool: "rgba(90, 120, 190, 0.3)",
  homeTop: "#1d2430",
  homeBottom: "#0c0e12",
  appsTop: "#1a1f27",
  appsBottom: "#0b0d11",
  /** Over the new tile, lifting as the install goes. */
  veil: "rgba(10, 12, 16, 0.74)",
  white: "#ffffff",
  /** The TizenShelf mark's tile, top left to bottom right. */
  markLight: "#ffc58a",
  markMid: "#ff8a4c",
  markDeep: "#e5532e",
  /** App tiles, top left to bottom right: quiet, so the new tile is the bright one. */
  tiles: [
    ["#3e5f9e", "#22386a"],
    ["#8e3a44", "#551f28"],
    ["#2f7a63", "#184638"],
    ["#65509e", "#3a2c68"],
    ["#2d7284", "#17414d"]
  ],
  /** The tick of a TV that trusts this device, and Samsung's certificate with its seal. */
  trust: "#82e09f",
  paper: "#f4f1ec",
  paperLine: "#cfc9c1",
  seal: "#3e5f9e",
  sealDeep: "#22386a",
  sealEdge: "rgba(255, 255, 255, 0.5)",
  dark: "rgba(0, 0, 0, 0.6)"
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
  /** The 2 px line of the steps done, and the 4 px bar inside the button. */
  stepLine: 2,
  progress: 4,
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
 * from 12 px below in 320 ms, one part 40 ms after the other. The camera over the TV pans in 760 ms.
 * Nothing loops. Reduced motion: opacity only, at most 180 ms.
 */
export const motion = {
  fadeOut: 120,
  fadeIn: 320,
  leaveRise: 8,
  enterRise: 12,
  stagger: 40,
  /** How long after a step change a redraw still belongs to its entrance. */
  enterWindow: 520,
  camera: 760,
  state: 150,
  share: 260,
  reduced: 180,
  /** A typed digit drops into its box from this far above. */
  drop: 14,
  decelerate: "cubic-bezier(0.16, 1, 0.3, 1)",
  accelerate: "cubic-bezier(0.4, 0, 1, 1)"
} as const;
