// Pictures scaled on a thread of their own (widget/scale.js), and on the page's where that fails.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const made = []; // what the page's own thread scaled
const asked = []; // what the other thread was asked for
let thread = null;
const bitmap = { width: 560, height: 315 };
globalThis.document = fakeDocument();
globalThis.window = {
  createImageBitmap: async (blob, how) => (made.push(how.resizeWidth), bitmap)
};
globalThis.fetch = async () => ({ ok: true, blob: async () => "blob" });
globalThis.Worker = class {
  constructor(file) {
    assert.equal(file, "scale.js");
    thread = this;
  }
  postMessage(what) {
    asked.push(what);
  }
  terminate() {
    thread = null;
  }
};
const art = require("../build/page/art.js");
const ask = (sha) => {
  const got = [];
  art.requestArt({ id: "a", name: "a" }, "shot", sha, (a) => got.push(a));
  return got;
};

test("a picture is scaled on the other thread, on the page's once that one fails", async () => {
  const first = ask("11");
  await until(() => asked.length === 1, "the other thread asked");
  assert.deepEqual(asked[0], { n: 1, blob: "blob", px: 560 });
  assert.equal(first.length, 0);
  thread.onmessage({ data: { n: 1, img: bitmap } });
  await until(() => first.length === 1, "the first picture");
  assert.deepEqual(made, []);

  // it fails with a picture still asked for: that one, and all after it, on the page's thread
  const second = ask("22");
  await until(() => asked.length === 2, "the other thread asked again");
  thread.onerror();
  await until(() => second.length === 1, "the second picture");
  assert.deepEqual(made, [560]);
  assert.equal(thread, null);
  const third = ask("33");
  await until(() => third.length === 1, "the third picture");
  assert.equal(asked.length, 2);
  assert.deepEqual(made, [560, 560]);
});
