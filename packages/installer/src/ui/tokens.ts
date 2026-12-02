// Every colour, size and font of the installer's page. A new palette changes this file and nothing else.
// Written for TizenShelf (GPL-3.0).

// Direction A, "Night line" (docs/openshelf/design/direction.md): a blue-black ground with two raised navy
// steps, signage white text, yellow only for focus and "now", green for passed checks, red for errors.
export const color = {
  page: "#0a1530",
  window: "#0a1530",
  titleBar: "#0a1530",
  side: "#1d2d51",
  panel: "#1d2d51",
  chip: "#2c406d",
  line: "#2c406d",
  text: "#f2f5fb",
  textSoft: "#cdd7ea",
  textMuted: "#a3b3d0",
  accent: "#ffc72c",
  ok: "#5fdc9f",
  danger: "#ff6b79",
  onLight: "#0a1530",
  surface: "#f2f5fb",
  shadow: "rgba(0, 0, 0, 0.35)"
} as const;

/** Pixels, unless the name says otherwise. */
export const size = {
  windowMaxWidth: 1040,
  windowRadius: 20,
  titleBarHeight: 40,
  titleDot: 12,
  sideWidth: 260,
  sidePadding: 28,
  sideInset: 24,
  stopGap: 30,
  stopDot: 20,
  stopRing: 4,
  stopRail: 4,
  mainPadding: 36,
  mainInset: 40,
  windowMinHeight: 600,
  headingFont: 30,
  bodyFont: 15,
  smallFont: 12,
  logoFont: 18,
  logoIcon: 30,
  paragraphWidthCh: 60,
  cardRadius: 12,
  cardPadding: 14,
  stepBadge: 30,
  stepGap: 14,
  ipFont: 22,
  chipRadius: 6,
  buttonHeight: 44,
  buttonRadius: 28,
  progressHeight: 8,
  fieldHeight: 120,
  gap: 14,
  pagePadding: 24,
  shadowY: 20,
  shadowBlur: 50,
  titleFont: 13,
  titleGap: 8,
  titleLabelGap: 10,
  logoGap: 10,
  logoBottom: 34,
  railInset: 10,
  railLeft: 8,
  railRadius: 2,
  stepColumn: 34,
  cardPadX: 16,
  iconBox: 24,
  noteFont: 14,
  ipPadY: 8,
  ipPadX: 12,
  ipRadius: 10,
  ipGap: 10,
  waitTop: 26,
  waitDot: 10,
  outline: 2,
  outlineOffset: 2,
  paragraphTop: 10,
  blockBottom: 22,
  kbdPadX: 7,
  kbdPadY: 1,
  chipPadX: 8,
  chipPadY: 4,
  stopNudge: 1,
  mobileBreak: 760,
  buttonPadX: 20
} as const;

export const font = {
  family: '"Overpass", system-ui, -apple-system, "Segoe UI", sans-serif',
  weightBold: "800",
  weightBlack: "900",
  weightStrong: "700",
  weightRange: "100 900",
  trackingTight: "-0.02em",
  trackingWide: "0.02em",
  leading: "1.5"
} as const;

/** Where a stop of the metro line sits between its colours (percent of the rail). */
export const rail = { done: 24, now: 40 } as const;
