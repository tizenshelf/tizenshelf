// SPDX-License-Identifier: GPL-3.0-only
// Draws the picture the catalog shows for the store's own entry on Home (art.hero):
//   node docs/screens/store-art.mjs
// writes site/assets/screens/store-art.jpg, 1920x1080. The mark is a thing resting in a cradle;
// here the cradle is one long shelf across the picture, its arms at the picture's ends, with
// three things on it and room for more. Every field is flat (a calm gradient shows steps on a
// TV panel) and the ground is the page's own. The emulator's Chromium draws it and encodes it.
//
// Home shows the picture over its end 60 %, dissolves it toward the words, the top and the
// bottom, and darkens whatever is bright beside the words until they read (the veil in the
// store's art.tsx). Right to left the picture is not mirrored, so either side may be the words'
// side. The things therefore stand in the middle third, which neither direction darkens, above
// the bottom dissolve; the shelf runs under the words' band, so it shows from end to end.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withoutColourProfile } from "./jpeg.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.join(root, "site", "assets", "screens", "store-art.jpg");
const { chromium } = createRequire(path.join(root, "packages", "tizen-emulator", "package.json"))(
  "playwright-core"
);

const W = 1920;
const H = 1080;
/** The page's ground (tokens.ts). */
const GROUND = "#0d0c0b";
/** The three stops of the mark's field, and its glyph's white warmed. */
const PEACH = "#ffc58a";
const ORANGE = "#ff8a4c";
const RED = "#e5532e";
const CREAM = "#fff1e2";
/** The shelf: the middle of its line, how thick it is, the turn into its arms, where they end. */
const SHELF = { y: 818, thick: 56, turn: 150, inset: 10, top: 500 };
/** The things on it: start, side, colour. All inside the middle third (587 to 1333). */
const THINGS = [
  [600, 200, ORANGE],
  [824, 350, PEACH],
  [1198, 130, CREAM]
];
/** The corner of the mark's square, as a share of its side. */
const CORNER = 4 / 15;

const { y, thick, turn, inset, top } = SHELF;
const shelf =
  `<path d="M${inset} ${top}V${y - turn}a${turn} ${turn} 0 0 0 ${turn} ${turn}H${W - inset - turn}` +
  `a${turn} ${turn} 0 0 0 ${turn}-${turn}V${top}" fill="none" stroke="${RED}" stroke-width="${thick}" stroke-linecap="round"/>`;
const things = THINGS.map(
  ([x, side, fill]) =>
    `<rect x="${x}" y="${y - thick / 2 - side}" width="${side}" height="${side}" rx="${side * CORNER}" fill="${fill}"/>`
).join("");
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
  `<rect width="${W}" height="${H}" fill="${GROUND}"/>${shelf}${things}</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.setContent(
  `<style>html,body{margin:0;background:${GROUND}}svg{display:block}</style>${svg}`
);
writeFileSync(out, withoutColourProfile(await page.screenshot({ type: "jpeg", quality: 92 })));
await browser.close();
console.log("picture written: " + out);
