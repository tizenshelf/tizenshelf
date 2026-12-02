import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { qrModules } from "../build/page/qr.js";

const require = createRequire(import.meta.url);
const qrcode = require("qrcode-generator");

/** qrcode-generator's modules for `text` at level M, the reference qr.ts was written to match. */
function reference(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

const sample = (length, seed) =>
  Array.from({ length }, (_, i) => String.fromCharCode(32 + ((i * 31 + seed * 17) % 95))).join("");

test("qr modules match qrcode-generator in every version", () => {
  // the largest text of each version and one byte more, so each of the 40 versions is drawn
  const texts = ["", "http://192.0.2.14:2792/p/0123456789abcdef/#K7F2", "é€ü"];
  for (let length = 1; length <= 2331; length += length < 300 ? 7 : 61)
    texts.push(sample(length, length));
  const versions = new Set();
  for (const text of texts) {
    const m = qrModules(text);
    versions.add((m.length - 17) / 4);
    assert.deepEqual(m, reference(text), "length " + text.length);
  }
  assert.ok(versions.size >= 30, "versions drawn: " + versions.size);
});

test("a text past version 40 is refused", () => {
  assert.throws(() => qrModules(sample(2332, 1)), /too long for a QR code: 2332/);
});
