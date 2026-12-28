import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inflateSync } from "node:zlib";
import {
  blackCorners,
  contrast,
  FIELD_CONTRAST,
  FIELD_FLOOR,
  fieldOf,
  fromHsl,
  hueOf,
  isEmpty,
  lightOf,
  luminance,
  toHsl
} from "../build/page/field.js";

// The catalog's icons, each drawn at 48 px in its rounded shape by Chromium (RGBA, deflated).
const samples = JSON.parse(readFileSync(new URL("fixtures/icon-samples.json", import.meta.url)));
const N = 48;
const pixelsOf = (b64) => new Uint8Array(inflateSync(Buffer.from(b64, "base64")));
const CATEGORY = [224, 54, 44];

/** An n x n icon: `edge` for the outer `ring` pixels, `inner` inside; corners transparent. */
function icon({ edge, inner, ring = 6, clear = false }) {
  const px = [];
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1) {
      const outer = x < ring || y < ring || x >= N - ring || y >= N - ring;
      const corner = (x < 4 || x >= N - 4) && (y < 4 || y >= N - 4);
      if (corner || (outer && clear)) px.push(0, 0, 0, 0);
      else px.push(...(outer ? edge : inner), 255);
    }
  return px;
}

test("every catalog icon gets a field its outline stands out from by 3:1 or more", () => {
  assert.equal(Object.keys(samples).length, 9);
  for (const [id, b64] of Object.entries(samples)) {
    const f = fieldOf(pixelsOf(b64), N, CATEGORY);
    assert.ok(f.ratio >= FIELD_CONTRAST, id + " " + f.ratio.toFixed(2));
    assert.equal(f.rgb.length, 3);
    for (const v of f.rgb) assert.ok(v >= 0 && v <= 255, id);
  }
});

test("a plain edge is carried to the tile's edge, moved only as far as the contrast needs", () => {
  // a dark blue edge around a light glyph: the field is that blue, lifted until the edge stands out
  const f = fieldOf(icon({ edge: [20, 30, 120], inner: [240, 240, 240] }), N, CATEGORY);
  assert.ok(f.ratio >= FIELD_CONTRAST && f.ratio < FIELD_CONTRAST + 0.4, String(f.ratio));
  assert.ok(Math.abs(toHsl(...f.rgb)[0] - toHsl(20, 30, 120)[0]) < 3, "the edge's own hue");
});

test("an icon the colour of its edge, a white one and a black one all converge", () => {
  for (const [name, px] of [
    ["one colour", icon({ edge: [200, 40, 40], inner: [200, 40, 40] })],
    ["white", icon({ edge: [255, 255, 255], inner: [255, 255, 255] })],
    ["black", icon({ edge: [0, 0, 0], inner: [0, 0, 0] })],
    ["mid grey", icon({ edge: [119, 119, 119], inner: [119, 119, 119] })]
  ]) {
    const f = fieldOf(px, N, CATEGORY);
    assert.ok(f.ratio >= FIELD_CONTRAST, name + " " + f.ratio.toFixed(2));
  }
  // white is set on a dark field, black on a light one
  assert.ok(
    luminance(fieldOf(icon({ edge: [255, 255, 255], inner: [255, 255, 255] }), N, CATEGORY).rgb) <
      0.3
  );
  assert.ok(luminance(fieldOf(icon({ edge: [0, 0, 0], inner: [0, 0, 0] }), N, CATEGORY).rgb) > 0.1);
});

test("a transparent or mixed edge takes the icon's strongest colour; its outline is the glyph's", () => {
  // a green glyph on nothing: the outline is the glyph's own edge
  const clear = fieldOf(icon({ edge: [0, 0, 0], inner: [30, 200, 60], clear: true }), N, CATEGORY);
  assert.ok(clear.ratio >= FIELD_CONTRAST);
  assert.ok(Math.abs(toHsl(...clear.rgb)[0] - toHsl(30, 200, 60)[0]) < 3, "the glyph's hue");
  // stripes along the edge: no one colour to carry
  const px = icon({ edge: [250, 250, 0], inner: [0, 0, 255] });
  for (let i = 0; i < px.length; i += 8) if (px[i + 3]) px.splice(i, 3, 0, 0, 255);
  assert.ok(fieldOf(px, N, CATEGORY).ratio >= FIELD_CONTRAST);
});

test("an icon that cannot be read, or shows nothing, takes the category colour, unmeasured", () => {
  const whole = [0, 0, 1, 1];
  assert.deepEqual(fieldOf(null, N, CATEGORY), { rgb: CATEGORY, ratio: 0, box: whole });
  const empty = new Array(N * N * 4).fill(0);
  assert.deepEqual(fieldOf(empty, N, CATEGORY), { rgb: CATEGORY, ratio: 0, box: whole });
});

test("the field measures the box of the icon's opaque pixels, so a margin in the art is left out", () => {
  // a red square from a quarter to three quarters across and from a quarter to a half down
  const px = [];
  for (let y = 0; y < N; y += 1)
    for (let x = 0; x < N; x += 1) {
      const on = x >= N / 4 && x < (3 * N) / 4 && y >= N / 4 && y < N / 2;
      px.push(200, 40, 40, on ? 255 : 0);
    }
  assert.deepEqual(fieldOf(px, N, CATEGORY).box, [0.25, 0.25, 0.75, 0.5]);
});

test("colour helpers: WCAG luminance and contrast, and HSL there and back", () => {
  assert.equal(luminance([0, 0, 0]), 0);
  assert.ok(Math.abs(luminance([255, 255, 255]) - 1) < 1e-9);
  assert.ok(Math.abs(contrast(1, 0) - 21) < 1e-9);
  assert.equal(contrast(0.2, 0.2), 1);
  for (const rgb of [
    [200, 40, 40],
    [20, 30, 120],
    [30, 200, 60],
    [128, 128, 128]
  ]) {
    const back = fromHsl(...toHsl(...rgb));
    rgb.forEach((v, i) => assert.ok(Math.abs(back[i] - v) <= 1, rgb + " -> " + back));
  }
});

test("a mid-dark tile (a green letter tile) gets a light field, never one near black", () => {
  const f = fieldOf(icon({ edge: [40, 130, 80], inner: [30, 110, 70] }), N, CATEGORY);
  assert.ok(f.ratio >= FIELD_CONTRAST, String(f.ratio));
  assert.ok(toHsl(f.rgb[0], f.rgb[1], f.rgb[2])[2] >= FIELD_FLOOR, f.rgb.join(","));
});

test("the light has its icon's hue at one brightness; a grey icon's stays grey", () => {
  const flat = (rgb) =>
    Array.from({ length: N * N * 4 }, (_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]));
  const dark = toHsl(...lightOf(flat([30, 40, 90]), N, CATEGORY));
  assert.ok(Math.abs(dark[0] - toHsl(30, 40, 90)[0]) < 2);
  assert.ok(Math.abs(dark[2] - 0.57) < 0.01);
  assert.ok(toHsl(...lightOf(flat([128, 128, 128]), N, CATEGORY))[1] < 0.02);
});

test("a plate has the strongest of a picture's hues, not their mix; an empty picture is known", () => {
  const few = (count) =>
    Array.from({ length: N * N }, (_, i) => (i < count ? [230, 40, 30, 255] : [20, 60, 120, 255]));
  const [r, , b] = hueOf(few((N * N) / 2).flat());
  assert.ok(r > 200 && b < 60, "red, not purple");
  assert.equal(
    hueOf(
      few(0)
        .map(() => [90, 90, 90, 255])
        .flat()
    ),
    null
  );
  assert.equal(isEmpty(few((N * N) / 2).flat()), false);
  assert.equal(isEmpty(few(20).flat()), true);
});

test("a rounded picture saved on black is told from a black one and from a square one", () => {
  const painted = (edge, corner) =>
    icon({ edge, inner: [90, 40, 160] }).map((v, i, all) =>
      all[i - (i % 4) + 3] === 0 ? [...corner, 255][i % 4] : v
    );
  assert.equal(blackCorners(painted([16, 8, 39], [0, 0, 0]), N), true);
  assert.equal(blackCorners(painted([0, 0, 0], [0, 0, 0]), N), false, "a black icon");
  assert.equal(blackCorners(painted([16, 8, 39], [16, 8, 39]), N), false, "square");
  assert.equal(
    blackCorners(icon({ edge: [16, 8, 39], inner: [0, 0, 0] }), N),
    false,
    "see-through"
  );
});
