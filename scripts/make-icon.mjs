// SPDX-License-Identifier: GPL-3.0-only
// Draws the installer's Windows icon from its mark: node scripts/make-icon.mjs
// The mark (packages/installer/assets/mark.svg) is rendered by the emulator's Chromium at each size
// Windows asks for, and the PNGs are packed into one .ico (PNG entries, read since Windows Vista).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const assets = path.join(root, "packages", "installer", "assets");
const { chromium } = createRequire(path.join(root, "packages", "tizen-emulator", "package.json"))(
  "playwright-core"
);
const SIZES = [16, 20, 24, 32, 40, 48, 64, 256];

const svg = readFileSync(path.join(assets, "mark.svg"), "utf8");
const browser = await chromium.launch();
const page = await browser.newPage();
const pngs = [];
for (const side of SIZES) {
  await page.setViewportSize({ width: side, height: side });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${side}px;height:${side}px}</style>` +
      svg
  );
  pngs.push(await page.screenshot({ omitBackground: true }));
}
await browser.close();

const header = Buffer.alloc(6);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(SIZES.length, 4);
let offset = 6 + 16 * SIZES.length;
const entries = SIZES.map((side, index) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(side % 256, 0);
  entry.writeUInt8(side % 256, 1);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngs[index].length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += pngs[index].length;
  return entry;
});
writeFileSync(path.join(assets, "installer.ico"), Buffer.concat([header, ...entries, ...pngs]));
console.log("icon written: " + path.join(assets, "installer.ico"));
