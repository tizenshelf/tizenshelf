// SPDX-License-Identifier: GPL-3.0-only
// The frame clock against a stub browser: the page's moves advance by frames shown, not by time.
import assert from "node:assert/strict";
import test from "node:test";
import { followMoves, wake } from "../build/page/clock.js";

let now = 0;
let moves = [];
const due = [];
const heard = {};
globalThis.document = {
  getAnimations: () => moves,
  addEventListener: (name, fn) => {
    heard[name] = fn;
  }
};
globalThis.requestAnimationFrame = (fn) => due.push(fn);
Object.defineProperty(globalThis, "performance", { value: { now: () => now } });
/** A transition as the browser lists it, `ms` long. */
const move = (ms) => ({
  playState: "running",
  currentTime: 0,
  effect: { target: { style: {} }, getComputedTiming: () => ({ endTime: ms }) },
  pause() {
    this.playState = "paused";
  },
  finish() {
    this.playState = "finished";
    this.currentTime = ms;
  }
});
/** The browser calls for a frame, `gap` ms after the one before. */
const call = (gap) => {
  now += gap;
  due.shift()();
};
// a display at 50 Hz whose calls come 12 and 28 ms apart in turn, as a TV's do
let calls = 0;
const uneven = () => ((calls += 1) % 2 ? 12 : 28);

test("a move takes one even step per frame shown, however uneven the calls", () => {
  followMoves();
  // (the clock first learns how long a frame is)
  moves = [move(2000)];
  heard.transitionrun();
  call(20);
  while (due.length > 0) call(uneven());

  const lift = move(400);
  moves = [lift];
  heard.animationstart();
  const seen = [];
  call(20);
  seen.push(lift.currentTime);
  // (its element has a layer of its own while it moves)
  assert.equal(lift.effect.target.style.willChange, "transform,opacity");
  while (due.length > 0) {
    call(uneven());
    seen.push(lift.currentTime);
  }
  assert.equal(seen.length, 20);
  seen.forEach((at, i) => {
    assert.ok(Math.abs(at - (i + 1) * 20) < 1e-9, "step " + i + " at " + at);
  });
  assert.equal(lift.playState, "finished");
  assert.equal(lift.effect.target.style.willChange, "");
});

test("frames the page did not get are left out; a move with no end stays the browser's", () => {
  const slide = move(400);
  const line = move(Infinity);
  moves = [slide, line];
  wake();
  call(20);
  call(200);
  assert.ok(Math.abs(slide.currentTime - 220) < 1e-9, String(slide.currentTime));
  assert.equal(slide.playState, "paused");
  assert.equal(line.playState, "running");
  assert.equal(line.currentTime, 0);
});

test("a browser that cannot list its animations keeps them", () => {
  moves = [];
  while (due.length > 0) call(20);
  delete globalThis.document.getAnimations;
  wake();
  assert.equal(due.length, 0);
});
