import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

test("version", () => {
  assert.equal(require("../dist/index.js").VERSION, "0.0.0");
});
