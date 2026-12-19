import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeStorage } from "./fake-dom.mjs";

const require = createRequire(import.meta.url);
const { keepUpdate, takeUpdate } = require("../build/page/update.js");

test("an update kept in the site's storage is taken once, and only for another version", () => {
  const storage = fakeStorage();
  keepUpdate(storage, { version: "1.9.0", language: "de" });
  assert.deepEqual(takeUpdate(storage, "1.8.0"), { version: "1.9.0", language: "de" });
  assert.equal(takeUpdate(storage, "1.8.0"), null);
  keepUpdate(storage, { version: "1.9.0", language: "de" });
  assert.equal(takeUpdate(storage, "1.9.0"), null, "the app has it by now");
});

test("what the site itself wrote in place of an update is not offered", () => {
  for (const text of ["", "1.9.0", "<b> x y", "9".repeat(65) + " de", "1.9.0 " + "e".repeat(17)])
    assert.equal(takeUpdate(fakeStorage({ "tizenshelf.offer": text }), "1.8.0"), null, text);
});
