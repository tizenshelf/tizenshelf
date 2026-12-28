import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { readPng, zip } = require("../dist/index.js");
const { letterGradient, letters } = require("../dist/letter-tile.js");
const { plainTile } = require("../dist/plain-tile.js");

test("two letters of a name", () => {
  assert.deepEqual(["Nhà Mình", "NovaRadio", "kite", "", "😀 x"].map(letters), [
    "NM",
    "NR",
    "Ki",
    "?",
    "😀X"
  ]);
});

test("the plain tile is a PNG in the two colours of the app's letter tile", () => {
  const file = plainTile("tv-arcade");
  const png = readPng(file);
  assert.deepEqual([png.width, png.height, png.depth], [256, 256, 3]);
  const at = (x, y) => "#" + png.data.toString("hex", (y * 256 + x) * 3, (y * 256 + x) * 3 + 3);
  assert.deepEqual([at(0, 0), at(255, 255)], letterGradient("tv-arcade"));
  // (readPng reads no checksum; a TV does)
  for (let i = 8; i < file.length;) {
    const length = file.readUInt32BE(i);
    const end = i + 8 + length;
    assert.equal(file.readUInt32BE(end), zip.crc32(file.subarray(i + 4, end)));
    i = end + 4;
  }
});
