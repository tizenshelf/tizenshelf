// SPDX-License-Identifier: GPL-3.0-only
// Every colour, size and font of the installer's page. A new palette changes this file and nothing else.

/**
 * The "Evening" scheme the phone installer draws with (installer-android/android-src/Theme.kt):
 * Material 3 from the terracotta seed #e5602e, light or dark with the system. Each role is named
 * as in Material, so the two installers read as one product.
 */
export interface Scheme {
  surface: string;
  onSurface: string;
  onSurfaceVariant: string;
  primary: string;
  onPrimary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  containerLow: string;
  containerHigh: string;
  containerHighest: string;
  outline: string;
  outlineVariant: string;
  error: string;
  ok: string;
  /** The drawing's light, floor shadow and paper (the sign-in letter, the computer's screen). */
  floor: string;
  paper: string;
  tvBody: string;
}

export const light: Scheme = {
  surface: "#fff8f5",
  onSurface: "#231a15",
  onSurfaceVariant: "#53443c",
  primary: "#9a4521",
  onPrimary: "#ffffff",
  secondaryContainer: "#ffdbcc",
  onSecondaryContainer: "#380d00",
  containerLow: "#fff1eb",
  containerHigh: "#f6e7e0",
  containerHighest: "#f0e0d9",
  outline: "#85736b",
  outlineVariant: "#d8c2b8",
  error: "#ba1a1a",
  ok: "#2e6a3e",
  floor: "rgba(60, 30, 10, 0.14)",
  paper: "#ffffff",
  tvBody: "#1c1b1a"
};

export const dark: Scheme = {
  surface: "#1a110d",
  onSurface: "#f1dfd7",
  onSurfaceVariant: "#d8c2b8",
  primary: "#ffb596",
  onPrimary: "#581d00",
  secondaryContainer: "#7b2f0d",
  onSecondaryContainer: "#ffdbcc",
  containerLow: "#231915",
  containerHigh: "#2f2420",
  containerHighest: "#3a2f2a",
  outline: "#a08d85",
  outlineVariant: "#53443c",
  error: "#ffb4ab",
  ok: "#98d5a3",
  floor: "rgba(0, 0, 0, 0.5)",
  paper: "#2f2420",
  tvBody: "#0b0a0a"
};

/** The TV's own colours: the same in both schemes, as a TV screen is dark in any room. */
export const tv = {
  bezel: "#4a4744",
  stand: "#2d2b29",
  foot: "#3d3a37",
  litCentre: "#3a3f4a",
  litEdge: "#14161b",
  dimTop: "#2a2f38",
  dimBottom: "#121418",
  /** The screen while the TV restarts. */
  dark: "#08090b",
  gloss: "rgba(255, 255, 255, 0.1)",
  shadow: "#000000",
  white: "#ffffff",
  panel: "#2d323b",
  panelTitle: "#f4f4f4",
  panelText: "#b9bdc5",
  panelRule: "#424852",
  switchOff: "#4a505b",
  field: "#1a1d23",
  fieldOff: "#8a909a",
  wrong: "#ff6b5e",
  wrongField: "#2a1a1a",
  wrongText: "#ff9d94",
  wrongSwitch: "#e0703a",
  alertInk: "#2a0d0b",
  passed: "#82e09f",
  passedDeep: "#3f8f57",
  device: "#1f1d1c",
  remoteLight: "#f4f1ec",
  remoteDark: "#d9d4cc",
  remoteRim: "#c4beb5",
  remotePower: "#d9483b",
  remoteKey: "#a49e95",
  appsWash: "#ff8a4c",
  appsLabel: "#e4e6ea",
  tiles: ["#3a3f49", "#454a55", "#3d424c", "#4a4f5a"],
  /** The mark's tile, top left to bottom right. */
  markLight: "#ffc58a",
  markMid: "#ff8a4c",
  markDeep: "#e5532e"
} as const;

/** Pixels. Space runs on a base of 8; type has four steps and the address its own. */
export const size = {
  space1: 8,
  space2: 16,
  space3: 24,
  space4: 32,
  space6: 48,
  space8: 64,
  space12: 96,
  small: 14,
  body: 16,
  title: 20,
  /** Most headlines fit the words' column on one line at this size; longer ones balance on two. */
  headline: 36,
  narrowHeadline: 32,
  address: 28,
  /** Buttons and fields: tall enough for a pointer and a finger. */
  control: 44,
  bar: 64,
  /** One radius for boxes; buttons are fully round, as Material's. */
  radius: 16,
  fieldRadius: 12,
  keyRadius: 6,
  stepBadge: 28,
  icon: 20,
  mark: 28,
  /** The wave: stroke, height, and the two wavelengths (known share, unknown). */
  waveStroke: 4,
  waveHeight: 10,
  waveLength: 40,
  waveLengthBusy: 20,
  waveGap: 8,
  phaseIcon: 22,
  phaseDot: 10,
  phaseRing: 16,
  focus: 2,
  hairline: 1,
  words: 520,
  /** How far the new app falls onto the TV's shelf, in drawing units. */
  dropRise: 36,
  page: 1360,
  /** Below this width the drawing goes above the words. */
  narrow: 900,
  /** From here (and this tall) the whole page is drawn larger, as a TV-sized monitor is sat back from. */
  wide: 2200,
  wideHeight: 1200
} as const;

export const font = {
  /** The system's own face, as on the phone: Segoe UI, San Francisco, Cantarell, Roboto. */
  family: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, sans-serif',
  regular: "400",
  medium: "500",
  strong: "600",
  leading: "1.5",
  leadingTight: "1.2",
  tracking: "-0.01em",
  /** The address's digits, a touch apart to read across the room. */
  trackingWide: "0.01em",
  keyWidth: "1.7em",
  lineBox: "1.5em"
} as const;

/**
 * Milliseconds and curves: a fade through between steps, the drawing's crossfade, and the
 * wave's two loops. Nothing else moves.
 */
export const motion = {
  /** A new step is a fade through: the old words fade out, then the new ones fade in. */
  fadeOut: 90,
  fadeIn: 210,
  /** How long after a step change a redraw still belongs to its entrance. */
  enterWindow: 210,
  art: 300,
  state: 150,
  waveCycle: 1000,
  glide: 2000,
  /** Half a breath of the busy wave under reduced motion (opacity only; a full cycle is twice this). */
  breath: 1000,
  share: 500,
  pulse: 1200,
  draw: 700,
  decelerate: "cubic-bezier(0.05, 0.7, 0.1, 1)",
  glideCurve: "cubic-bezier(0.4, 0, 0.2, 1)",
  /** A soft spring, for the app that lands on the TV's shelf. */
  spring: "cubic-bezier(0.34, 1.4, 0.64, 1)"
} as const;
