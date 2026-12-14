// SPDX-License-Identifier: GPL-3.0-only
// The frame clock against a stub browser: a move advances by frames shown, not by time passed.
import assert from "node:assert/strict";
import test from "node:test";
import { curve, run } from "../build/page/clock.js";

let now = 0;
let reduced = false;
const due = [];
globalThis.window = { matchMedia: () => ({ matches: reduced }) };
globalThis.requestAnimationFrame = (fn) => due.push(fn);
Object.defineProperty(globalThis, "performance", { value: { now: () => now } });
/** The browser calls for a frame, `gap` ms after the one before. */
const call = (gap) => {
  now += gap;
  due.shift()(now);
};
// a display at 50 Hz whose calls come 12 and 28 ms apart in turn, as a TV's do
let calls = 0;
const uneven = () => ((calls += 1) % 2 ? 12 : 28);

test("a move takes one even step per frame shown, however uneven the calls", () => {
  // (the clock first learns how long a frame is)
  run(2000, () => undefined);
  call(20);
  while (due.length > 0) call(uneven());

  const seen = [];
  run(400, (done) => seen.push(done));
  call(20);
  while (due.length > 0) call(uneven());
  assert.equal(seen.length, 20);
  seen.forEach((done, i) => {
    assert.ok(Math.abs(done - (i + 1) / 20) < 1e-9, "step " + i + " at " + done);
  });
});

test("frames the page did not get are left out, and a stopped move stays where it is", () => {
  const seen = [];
  const stop = run(400, (done) => seen.push(done));
  call(20);
  call(200);
  assert.ok(seen[1] > 0.5 && seen[1] < 0.6, String(seen[1]));
  stop();
  call(20);
  assert.equal(seen.length, 2);
  assert.equal(due.length, 0);
});

test("with motion reduced a move is at its end at once", () => {
  reduced = true;
  const seen = [];
  run(400, (done) => seen.push(done));
  assert.deepEqual(seen, [1]);
  assert.equal(due.length, 0);
});

test("a curve is the CSS one", () => {
  const linear = curve("cubic-bezier(.25,.25,.75,.75)");
  assert.ok(Math.abs(linear(0.3) - 0.3) < 1e-6);
  const evening = curve("cubic-bezier(.2,.9,.25,1)");
  assert.ok(Math.abs(evening(0.25) - 0.784) < 1e-3, String(evening(0.25)));
  assert.equal(evening(1), 1);
});
