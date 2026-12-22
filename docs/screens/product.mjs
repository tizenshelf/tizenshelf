// SPDX-License-Identifier: GPL-3.0-only
// The website's product pictures (site/assets/product/): the layers of the store's Home that the
// opening moves, two close-ups of the store, and the installer beside the TV.
//
//   node docs/screens/product.mjs <folder>   write them from <folder>/<name>.png, all in one run
//   node docs/screens/product.mjs --check    exit 1 while the site still shows stand-ins
//
// Each PNG is a cut of a real render, at the size in the table or larger, in the same shape. A
// layer of the TV's screen is transparent where the store shows what is behind it; its place on
// the screen is in site-docs/src/lib/film.mjs. When a file is missing or has another shape, nothing
// is written and the message names it. pages.yml runs --check, so stand-ins are never published.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.join(repo, "site/assets/product");
const provenance = path.join(repo, "site/assets/screens/PROVENANCE.md");
const STAND_INS = "**Stand-ins: the product pictures are sketches, not renders.**";

// name: [width, height, quality]. The TV's screen is 1920x1080, drawn here at 1600x900.
const PICTURES = {
  base: [1600, 900, 84], // Home without what moves: no words, tile, buttons or focus
  "words-nuvio": [850, 197, 86], // the name and the line of the app that has the focus
  "words-tizentube": [850, 197, 86],
  "words-jellyfin": [850, 197, 86],
  "st-nuvio": [583, 40, 86], // the status line under the buttons
  "st-tizentube": [583, 40, 86],
  "st-jellyfin": [583, 40, 86],
  "st-down": [583, 40, 86], // the same line while the app downloads
  "btn-install": [433, 97, 86], // Install with the focus, Details beside it
  "btn-rest": [433, 97, 86], // both without the focus
  "btn-well": [433, 97, 86], // the download's bar in their place, with the focus
  "btn-down": [433, 97, 86], // and without it
  "sub-video": [217, 37, 86], // the line under the first card: its category
  "sub-down": [217, 37, 86], // Downloading
  "sub-in": [217, 37, 86], // Installed
  "tile-nuvio": [400, 400, 84], // the app's card
  "tile-nuvio-dark": [400, 400, 80], // the same card before it is filled
  "tile-tizentube": [400, 400, 84],
  "tile-jellyfin": [400, 400, 84],
  "close-app": [1180, 540, 82], // Nuvio's page in the store
  "close-updates": [960, 456, 82], // My apps: an update of last night
  "pc-check": [1480, 925, 84], // the installer on a computer, at the Developer mode step
  "tv-before": [1396, 1132, 84], // the TV that the installer draws: its Home screen
  "tv-check": [1396, 1132, 84], // Developer mode open
  "tv-dialog": [1312, 920, 86], // the Developer mode dialog alone
  "tv-installing": [1396, 1132, 84], // Home with the empty place for TizenShelf
  "tv-tile": [344, 412, 86], // TizenShelf's tile alone
  "tv-after": [1396, 1132, 84], // Home with TizenShelf in the row
  "ph-find": [540, 1095, 80], // the installer on a phone, dark and light
  "ph-find-light": [540, 1095, 80],
  "ph-check": [540, 1095, 80],
  "ph-check-light": [540, 1095, 80],
  "ph-install": [540, 1095, 80],
  "ph-install-light": [540, 1095, 80],
  "ph-done": [540, 1095, 80],
  "ph-done-light": [540, 1095, 80]
};

const text = readFileSync(provenance, "utf8");
const folder = process.argv[2];
if (folder === "--check") {
  if (text.includes(STAND_INS)) {
    console.error(
      "The site still shows stand-ins for the store and the installer (site/assets/product/).\n" +
        "Replace them with renders: node docs/screens/product.mjs <folder>"
    );
    process.exitCode = 1;
  }
} else if (folder) {
  await write(folder);
} else {
  console.error("Usage: node docs/screens/product.mjs <folder> | --check");
  process.exitCode = 1;
}

async function write(from) {
  // the site's own copy: Astro brings it, so the picture tool is not a second one
  const sharp = createRequire(path.join(repo, "site-docs/package.json"))("sharp");
  const problems = [];
  const files = [];
  for (const [name, [width, height, quality]] of Object.entries(PICTURES)) {
    const file = path.join(from, name + ".png");
    if (!existsSync(file)) {
      problems.push(`${name}.png is missing`);
      continue;
    }
    const real = await sharp(file).metadata();
    const shape = Math.abs((real.width * height) / width - real.height);
    if (real.width < width || shape > 3) {
      problems.push(
        `${name}.png is ${String(real.width)}x${String(real.height)}, not ${String(width)}x${String(height)} or larger in that shape`
      );
      continue;
    }
    const webp = await sharp(file)
      .resize(width, height, { fit: "fill" })
      .webp({ quality, alphaQuality: 90, effort: 6 })
      .toBuffer();
    files.push([name, webp]);
  }
  if (problems.length) {
    console.error(problems.join("\n") + "\nNothing was written.");
    process.exitCode = 1;
    return;
  }
  mkdirSync(out, { recursive: true });
  for (const [name, webp] of files) writeFileSync(path.join(out, name + ".webp"), webp);
  writeFileSync(provenance, text.replace(STAND_INS + "\n\n", ""));
  console.log(`${String(files.length)} pictures written; the site shows no stand-ins`);
}
