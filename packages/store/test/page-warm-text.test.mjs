// The app page's text styles laid out once while Home rests.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { WARM_AFTER_MS, warmOnRest } = require("../build/page/warm-text.js");

test("one hidden block of the app page's text 2.5 s into Home's rest, gone a frame later", (t) => {
  // the waits planned, run by the test: [what, after how long]; a cancelled one is taken out
  const planned = [];
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = (fn, ms) => planned.push([fn, ms]);
  globalThis.clearTimeout = (id) => planned.splice(id - 1, 1);
  const doc = fakeDocument();
  const frames = [];
  globalThis.document = doc;
  globalThis.requestAnimationFrame = (f) => frames.push(f);
  t.after(() => {
    Object.assign(globalThis, real);
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
  });
  // Home left before its rest is over: the wait is cancelled
  warmOnRest()();
  assert.equal(planned.length, 0);
  // nothing before Home has rested
  warmOnRest();
  assert.equal(planned.length, 1);
  assert.equal(planned[0][1], WARM_AFTER_MS);
  assert.equal(doc.body.childNodes.length, 0);
  planned[0][0]();
  const [box] = doc.body.childNodes;
  assert.match(box.style.cssText, /width:0;height:0;overflow:hidden;visibility:hidden/);
  // (the fake document's selectors know one class: the headings are found by their place)
  for (const cls of ["ap", "ap-tx", "dev", "tag", "ap-pri", "ap-sec", "ap-desc"])
    assert.ok(box.querySelector("." + cls), cls);
  const kids = (cls) => box.querySelector("." + cls).childNodes.map((c) => c.localName);
  assert.deepEqual(kids("ap-tx"), ["h2", "div", "p"]);
  assert.deepEqual(kids("ap-sec"), ["h3", "p"]);
  assert.notEqual(box.querySelector(".ap-desc").textContent, "");
  frames.shift()();
  assert.equal(doc.body.childNodes.length, 0);
  // Home shown again in the same document: the text is warm, nothing more is planned or laid out
  assert.equal(warmOnRest(), undefined);
  assert.equal(planned.length, 1);
});
