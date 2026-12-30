// SPDX-License-Identifier: GPL-3.0-only
// What follows the focus: at once after a single press, once the keys stop while one is held.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, setClock } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
// (before the page's modules load: the art listens for keys)
const doc = fakeDocument();
globalThis.document = doc;
const { afterMove } = require("../build/page/art.js");
const { ev } = require("../build/page/tokens.js");

test("a single press shows its app in the next frame, a held key only the last one", (t) => {
  let now = 1e6;
  const realNow = performance.now;
  // the timers run by the test: [what, when]
  let timers = [];
  const real = { setTimeout, clearTimeout };
  globalThis.setTimeout = (run, ms) => {
    const timer = [run, now + ms];
    timers.push(timer);
    return timer;
  };
  globalThis.clearTimeout = (timer) => {
    timers = timers.filter((one) => one !== timer);
  };
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 16);
  globalThis.cancelAnimationFrame = (timer) => {
    clearTimeout(timer);
  };
  setClock(() => now);
  const pass = (ms) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((timer) => timer[1] <= end).sort((x, y) => x[1] - y[1])[0];
      if (!next) break;
      clearTimeout(next);
      now = next[1];
      next[0]();
    }
    now = end;
  };
  t.after(() => {
    Object.assign(globalThis, real);
    setClock(realNow);
    delete globalThis.document;
  });
  const shown = [];
  let cancel;
  const press = (app, after) => {
    pass(after);
    doc.dispatch("keydown", { keyCode: 39 });
    cancel?.();
    cancel = afterMove(() => shown.push(app));
  };
  press("a", 1000);
  assert.deepEqual(shown, []); // the focus has this frame for itself
  pass(17);
  assert.deepEqual(shown, ["a"]);

  press("b", 100);
  press("c", 100);
  press("d", 100);
  pass(ev.ms.rest - 1);
  assert.deepEqual(shown, ["a"]);
  pass(1);
  assert.deepEqual(shown, ["a", "d"]);
});
