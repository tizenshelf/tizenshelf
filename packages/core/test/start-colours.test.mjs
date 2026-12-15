import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { readPng, startColours, titleContrast } = require("../dist/index.js");

const fixture = (name) => readFileSync(new URL("fixtures/" + name, import.meta.url));
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
// the hue in degrees, as the start screen shows it
function hue(hex) {
  const [r, g, b] = rgb(hex);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60) % 360;
}

test("the start screen takes the icon's two hues, deep enough for its title", () => {
  const colours = startColours(readPng(fixture("icon-rgba.png")));
  assert.equal(colours.length, 2);
  // magenta #c0306a (336 degrees) is the larger part, teal #2aa3c0 (192 degrees) the other
  assert.ok(Math.abs(hue(colours[0]) - 336) < 8, colours[0]);
  assert.ok(Math.abs(hue(colours[1]) - 192) < 8, colours[1]);
  for (const colour of colours) assert.ok(titleContrast(rgb(colour)) >= 7, colour);
});

test("a PNG it does not read, or no hue, keeps the dark screen", () => {
  assert.equal(startColours(readPng(fixture("icon-palette.png"))), null);
  assert.equal(startColours(readPng(Buffer.from("png bytes"))), null);
});
