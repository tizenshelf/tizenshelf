// SPDX-License-Identifier: GPL-3.0-only
// Draws the picture that the catalog has for the store's own entry (art.hero):
//   node docs/screens/store-art.mjs
// writes site/assets/screens/store-art.jpg, 1920x1080: the mark on the page's own ground.
//
// Stores up to 0.10 show it over the end 60 % of Home, dissolve it toward the words, the top and the
// bottom, and darken what is bright beside the words. Right to left the picture is not mirrored, so
// either side may be the words' side: the mark stands in the middle third, which stays clear in both.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withoutColourProfile } from "./jpeg.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.join(root, "site", "assets", "screens", "store-art.jpg");
const mark = readFileSync(path.join(root, "packages", "runtime", "assets", "mark.svg"), "base64");
const { chromium } = createRequire(path.join(root, "packages", "tizen-emulator", "package.json"))(
  "playwright-core"
);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.setContent(
  `<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0d0c0b">` +
    `<img src="data:image/svg+xml;base64,${mark}" width="480" height="480" alt="">`
);
await page.locator("img").evaluate((img) => img.decode());
writeFileSync(out, withoutColourProfile(await page.screenshot({ type: "jpeg", quality: 92 })));
await browser.close();
console.log("picture written: " + out);
