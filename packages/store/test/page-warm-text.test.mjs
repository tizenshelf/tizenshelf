// The app page's language names laid out while Home rests, so their fonts are known before it opens.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, setClock } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
// (before the page's modules load: the art listens for keys)
const laidOut = [];
const doc = fakeDocument((el) => {
  el.getBoundingClientRect = () => laidOut.push(el);
});
globalThis.document = doc;
const { WARM_AFTER_MS, WARM_GAP_MS, warmOnRest } = require("../build/page/warm-text.js");
const { languageNames } = require("../build/page/language-names.js");

test("one language name a task while Home rests, none while keys arrive", (t) => {
  // the one wait planned, run by the test: [what, after how long]
  let planned = null;
  let now = 1e6;
  const real = { setTimeout, clearTimeout };
  const realNow = performance.now;
  globalThis.setTimeout = (fn, ms) => (planned = [fn, ms]);
  globalThis.clearTimeout = () => (planned = null);
  setClock(() => now);
  t.after(() => {
    Object.assign(globalThis, real);
    setClock(realNow);
    delete globalThis.document;
  });
  const run = () => {
    const [fn, ms] = planned;
    planned = null;
    now += ms;
    fn();
  };
  // Home left before its rest is over: nothing is laid out
  warmOnRest()();
  assert.equal(planned, null);

  const cancel = warmOnRest();
  assert.equal(planned[1], WARM_AFTER_MS);
  run();
  assert.equal(laidOut.length, 1);
  assert.equal(doc.body.childNodes.length, 0);
  // in the page's own font, or the browser looks for another one
  assert.equal(laidOut[0].className, "os-frame");
  assert.match(laidOut[0].style.cssText, /visibility:hidden/);
  assert.equal(planned[1], WARM_GAP_MS);

  // a key in the gap: the next name waits until the remote has rested
  now += 50;
  doc.dispatch("keydown", { keyCode: 39 });
  run();
  assert.equal(laidOut.length, 1);
  assert.ok(planned[1] > 400, String(planned[1]));
  run();
  assert.equal(laidOut.length, 2);

  // Home left and shown again: it goes on with the names left
  cancel();
  assert.equal(planned, null);
  warmOnRest();
  while (planned) run();

  const names = laidOut.map((el) => el.textContent);
  const known = languageNames();
  assert.ok(names.every((name) => known.includes(name)));
  assert.equal(new Set(names).size, names.length, "each once");
  for (const name of ["العربية", "Ελληνικά", "日本語", "Русский", "ไทย", "Tiếng Việt", "বাংলা"])
    assert.ok(names.includes(name), name);
  assert.ok(!names.includes("English"));
  // nothing left for the next time
  assert.equal(warmOnRest(), undefined);
});
