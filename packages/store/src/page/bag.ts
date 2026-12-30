// SPDX-License-Identifier: GPL-3.0-only
// The mark's drawing: an ink bag on an ivory tile, its handle open at one end. The page's icon
// (icons.tsx) and the update screen (updater/screen.ts) draw the same one.

export const IVORY = "#ece4d6";
const INK = "#1d1a17";

const bag = (handle: string, stroke: string, hole: string): string =>
  `<g fill="${IVORY}" stroke="none" stroke-width="${stroke}">` +
  '<rect width="64" height="64" rx="15"/>' +
  `<path d="${handle}" fill="none" stroke="${INK}" stroke-linecap="round"/>` +
  `<path d="M19.52 24.2H44.48Q46.04 24.2 46.23 25.76L47.99 49.16Q48.19 51.89 45.45 51.89H18.55Q15.81 51.89 16.01 49.16L17.77 25.76Q17.96 24.2 19.52 24.2Z" fill="${INK}"/>` +
  `<circle cx="25.37" cy="30.25" r="${hole}"/><circle cx="38.63" cy="30.25" r="${hole}"/>` +
  `<path d="M38.63 24.2V30.25" stroke="${IVORY}" stroke-linecap="butt"/></g>`;

/** On a view box of 64 units. */
export const BAG = bag("M38.63 26.54V19.52A6.63 6.63 0 0 0 25.37 19.52V20.11", "2.54", "2.05");
/** For 64 px and less: a thicker handle and larger holes. */
export const SMALL_BAG = bag("M38.63 26.54V19.52A6.63 6.63 0 0 0 25.37 19.52", "3.31", "2.54");
