// SPDX-License-Identifier: GPL-3.0-only
// The icon carried between Home and the app page, against a stub document: which box is measured,
// where the arriving one starts, and when nothing moves.
import assert from "node:assert/strict";
import test from "node:test";
import { flipArrive, flipBack, flipLeave } from "../build/page/flip.js";

const box = (left, top, width, height, parentClass = "") => ({
  getBoundingClientRect: () => ({ left, top, width, height }),
  parentElement: { classList: { contains: (c) => parentClass === c } },
  style: {},
  animated: null,
  animate(frames) {
    this.animated = frames;
  },
  closest: () => box.item
});
let found = null;
let reduced = false;
globalThis.document = { querySelector: () => found };
globalThis.window = { matchMedia: () => ({ matches: reduced }) };
globalThis.requestAnimationFrame = (fn) => fn();

test("the arriving icon starts where the left one was, scaled to its size", () => {
  found = box(100, 600, 120, 120, "hm-tile"); // an All apps tile: the art is the icon
  flipLeave("a");
  const header = box(96, 160, 264, 264);
  flipArrive("a", header);
  assert.equal(header.style.transformOrigin, "0 0");
  assert.match(header.animated[0].transform, /^translate\(4px,440px\) scale\(0\.4545/);
  // a shelf card: the icon is drawn in the art's middle, half its height
  found = box(0, 0, 400, 200, "hm-card");
  flipLeave("a");
  const again = box(0, 0, 100, 100);
  flipArrive("a", again);
  assert.equal(again.animated[0].transform, "translate(150px,50px) scale(1)");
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
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 50 }),
    parentElement: null
  };
  flipArrive("a", plain); // a browser without Web Animations
  flipLeave("a");
  const loose = { ...box(0, 0, 100, 100), parentElement: null }; // not in a card or a tile
  flipArrive("a", loose);
  assert.notEqual(loose.animated, null);
});

test("Back lands the icon on the card focus returned to, only when it is that app's", () => {
  flipBack(); // no note: nothing
  found = box(96, 160, 264, 264);
  flipLeave("a");
  const card = box(0, 0, 400, 200, "hm-card");
  found = card;
  box.item = { id: "f-home-card-a" };
  flipBack();
  assert.notEqual(card.animated, null);
  found = box(96, 160, 264, 264);
  flipLeave("a");
  const wrong = box(0, 0, 400, 200, "hm-card");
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
