// SPDX-License-Identifier: GPL-3.0-only
// The way from the start to a screen: which phase the frame is in, and that a key ends it.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { h, render } = require("preact");
const { isArriving, onArrived, useArrival } = require("../build/page/start-frame.js");

test("the start becomes Home in two steps, first run keeps its place, a key ends it", async () => {
  const doc = (globalThis.document = fakeDocument());
  globalThis.window = new EventTarget();
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
  globalThis.cancelAnimationFrame = clearTimeout;
  const root = doc.createElement("div");
  let now;
  const Frame = (p) => {
    now = useArrival(p.ready, p.name, false);
    return h("i");
  };
  const show = (ready, name) => {
    render(h(Frame, { ready, name }), root);
    return [now.phase, now.frame];
  };
  assert.deepEqual(show(false, "home"), ["wait", true]);
  assert.deepEqual(show(true, "home"), ["rows", true]);
  // what nobody sees yet waits until all of it is there
  let rest = 0;
  onArrived(() => (rest += 1));
  assert.equal(isArriving(), true);
  await until(() => now.phase === "hero", "the first app comes");
  assert.equal(rest, 0);
  assert.equal(now.frame, true, "the start's words leave under it");
  await until(() => now.phase === "", "it is over");
  assert.equal(now.frame, false);
  assert.deepEqual([rest, isArriving()], [1, false]);

  // the start into another screen: no words of it under the new ones; first run into Home the same
  show(false, "whats-new");
  assert.deepEqual(show(true, "whats-new"), ["", false]);
  show(false, "first-run");
  assert.deepEqual(show(true, "first-run"), ["", false]);
  assert.deepEqual(show(true, "home"), ["rows", false]);

  await new Promise((r) => setTimeout(r, 150)); // (effects run after the draw)
  globalThis.window.dispatchEvent(new Event("keydown"));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(now.phase, "", "at once");
  assert.deepEqual(show(true, "search"), ["", false]);
});
