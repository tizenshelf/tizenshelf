// SPDX-License-Identifier: GPL-3.0-only
// The icon carried between Home and the app page, against a stub document: which box is measured,
// where the arriving one starts, and when nothing moves.
import assert from "node:assert/strict";
import test from "node:test";
import { flipArrive, flipBack, flipLeave } from "../build/page/flip.js";

// `lift`: the scale the page gives the box, about `origin` (as the browser gives it, in px)
const box = (left, top, width, height, lift = 1, origin = [width / 2, height / 2]) => ({
  offsetWidth: width,
  getBoundingClientRect: () => ({
    left: left + origin[0] * (1 - lift),
    top: top + origin[1] * (1 - lift),
    width: width * lift,
    height: height * lift
  }),
  computed: {
    transform: lift === 1 ? "none" : "matrix(" + lift + ", 0, 0, " + lift + ", 0, 0)",
    transformOrigin: origin.map((n) => n + "px").join(" ")
  },
  origin,
  at: [left, top],
  style: {},
  animated: null,
  animate(frames) {
    this.animated = frames;
  },
  closest: () => box.item
});
/** Where the first frame of a box's move shows it: left, top, width. */
const starts = (el) => {
  const [dx, dy, s] = el.animated[0].transform.match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
  return [
    el.at[0] + el.origin[0] * (1 - s) + dx,
    el.at[1] + el.origin[1] * (1 - s) + dy,
    el.offsetWidth * s
  ].map((n) => Math.round(n * 1000) / 1000);
};
let found = null;
let reduced = false;
globalThis.document = { querySelector: () => found };
globalThis.window = { matchMedia: () => ({ matches: reduced }) };
globalThis.getComputedStyle = (el) => el.computed;
globalThis.requestAnimationFrame = (fn) => fn();

test("the arriving icon starts where the left one was, scaled to its size", () => {
  found = box(100, 600, 248, 248, 1.12); // a focused card: lifted
  const left = found.getBoundingClientRect();
  flipLeave("a");
  const header = box(96, 160, 160, 160);
  flipArrive("a", header);
  assert.deepEqual(
    starts(header),
    [left.left, left.top, left.width].map((n) => Math.round(n * 1000) / 1000)
  );
  assert.equal(header.animated[1].transform, "none");
});

test("Back on a lifted card or row: from the page's icon to its own lift, about its own point", () => {
  for (const origin of [
    [124, 124],
    [0, 124]
  ]) {
    found = box(96, 160, 160, 160);
    flipLeave("a");
    const card = box(96, 700, 248, 248, 1.12, origin);
    flipArrive("a", card);
    assert.deepEqual(starts(card), [96, 160, 160]);
    assert.equal(card.animated[1].transform, "matrix(1.12, 0, 0, 1.12, 0, 0)");
    // nothing is left on the box: the next lift is the page's own
    assert.deepEqual(card.style, { transition: "" });
  }
});

test("another app, no note, reduced motion or no box: nothing moves", () => {
  found = box(0, 0, 100, 100);
  flipLeave("a");
  const other = box(0, 0, 100, 100);
  flipArrive("b", other);
  assert.equal(other.animated, null);
  flipArrive("a", other); // the note was used up
  assert.equal(other.animated, null);
  reduced = true;
  flipLeave("a");
  flipArrive("a", other);
  assert.equal(other.animated, null);
  reduced = false;
  found = null;
  flipLeave("a");
  flipArrive("a", other);
  assert.equal(other.animated, null);
  found = box(0, 0, 100, 100);
  flipLeave("a");
  flipArrive("a", null);
  flipLeave("a");
  const old = { ...box(0, 0, 0, 0) };
  flipArrive("a", old); // a box with no size yet
  assert.equal(old.animated, null);
  flipLeave("a");
  const plain = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 50 })
  };
  flipArrive("a", plain); // a browser without Web Animations
});

test("Back lands the icon on the card focus returned to, only when it is that app's", () => {
  flipBack(); // no note: nothing
  found = box(96, 160, 264, 264);
  flipLeave("a");
  const card = box(0, 0, 400, 200);
  found = card;
  box.item = { id: "f-home-card-a" };
  flipBack();
  assert.notEqual(card.animated, null);
  found = box(96, 160, 264, 264);
  flipLeave("a");
  const wrong = box(0, 0, 400, 200);
  found = wrong;
  box.item = { id: "f-home-card-b" };
  flipBack();
  assert.equal(wrong.animated, null);
  flipArrive("a", wrong); // the note is gone
  assert.equal(wrong.animated, null);
  found = box(96, 160, 264, 264);
  flipLeave("a");
  found = null; // focus came back to nothing with an icon
  flipBack();
  flipLeave("a");
});
