// SPDX-License-Identifier: GPL-3.0-only
// The name carried between Home and the app page, against a stub document: from where it starts,
// and when it does not move.
import assert from "node:assert/strict";
import test from "node:test";
import { flipArrive, flipLeave } from "../build/page/flip.js";

const box = (rect) => ({
  offsetWidth: rect.width,
  getBoundingClientRect: () => ({ left: 96, bottom: rect.top + 100, ...rect }),
  animated: null,
  animate(frames) {
    this.animated = frames;
  }
});
/** The words of an app's screen, its name at `top`. */
const words = (app, top, more = {}) => ({
  ...box({ top: 0, width: 1100 }),
  firstElementChild: box({ top, width: 600, ...more }),
  children: [box({ top: 0, width: 600 })],
  getAttribute: () => app
});
let shown = null;
let reduced = false;
globalThis.document = { querySelector: () => shown };
globalThis.window = { matchMedia: () => ({ matches: reduced }) };
const go = (from, to, fresh = true) => {
  shown = from;
  flipLeave();
  shown = to;
  flipArrive(fresh);
  return [to.firstElementChild.animated?.[0].transform ?? null, to.children[0].animated !== null];
};

test("the same app's name starts where it stood on the screen before", () => {
  assert.deepEqual(go(words("a", 248), words("a", 196)), ["translateY(52px)", false]);
  // a frame drawn at two thirds
  const small = words("a", 130, { width: 400 });
  small.firstElementChild.offsetWidth = 600;
  assert.deepEqual(go(words("a", 164), small), ["translateY(51px)", false]);
});

test("another app's words, or words that were out of sight, fade in and nothing moves", () => {
  assert.deepEqual(go(words("b", 248), words("a", 196)), [null, true]);
  assert.deepEqual(go(words("a", 248, { left: -1800 }), words("a", 196)), [null, true]);
  assert.deepEqual(go(words("a", 248, { bottom: -20 }), words("a", 196)), [null, true]);
  assert.deepEqual(go(null, words("a", 196)), [null, true]);
  assert.deepEqual(go(words("b", 248), words("a", 196), false), [null, false]);
});

test("reduced motion moves nothing", () => {
  reduced = true;
  assert.deepEqual(go(words("a", 248), words("a", 196)), [null, false]);
  reduced = false;
});
