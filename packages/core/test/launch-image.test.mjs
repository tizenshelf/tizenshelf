import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { inflateSync } from "node:zlib";

const require = createRequire(import.meta.url);
const { launchImage, readPng } = require("../dist/index.js");

const fixture = (name) => readFileSync(new URL("fixtures/" + name, import.meta.url));

// The pixel at (x, y) of an RGB PNG launchImage wrote, as "#rrggbb".
function pixel(png, x, y) {
  const width = png.readUInt32BE(16);
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const at = y * (width * 3 + 1) + 1 + x * 3;
  return "#" + [0, 1, 2].map((i) => raw[at + i].toString(16).padStart(2, "0")).join("");
}

test("the launch picture is the start screen without words: its background, the icon in its place", () => {
  const icon = fixture("icon-rgba.png");
  const png = launchImage(["#1a424d", "#30172a"], readPng(icon));
  assert.deepEqual(
    [png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]],
    [1920, 1080, 8, 2]
  );
  // linear-gradient(135deg) from the top left corner to the bottom right one
  assert.equal(pixel(png, 0, 0), "#1a424d");
  assert.equal(pixel(png, 1919, 1079), "#30172a");
  // start.css: the icon is 176 px, its top at 360 px, centred, with round corners of 39 px
  assert.notEqual(pixel(png, 960, 448), pixel(png, 960, 300));
  const bare = launchImage(["#1a424d", "#30172a"], null);
  assert.equal(pixel(png, 873, 361), pixel(bare, 873, 361), "outside the round corner");
  // No colours, an icon it cannot read: the dark of start.css, no icon.
  const dark = launchImage(null, readPng(fixture("icon-palette.png")));
  assert.equal(pixel(dark, 960, 448), "#0d0c0b");
  assert.equal(pixel(launchImage(null, null), 0, 0), "#0d0c0b");
});
