// The pictures the TV shows (the store's own entry: its hero and its screenshots, made by
// docs/screens) carry no ICC profile: the browser of Tizen 4.0 misreads the sRGB v4 profile
// Chromium writes, and shows them in wrong colours.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("the store's pictures have no colour profile", () => {
  const dir = new URL("../site/assets/screens/", import.meta.url);
  const jpegs = readdirSync(dir).filter((name) => name.endsWith(".jpg"));
  assert.ok(jpegs.includes("store-art.jpg"));
  for (const name of jpegs) {
    assert.equal(readFileSync(new URL(name, dir)).includes("ICC_PROFILE"), false, name);
  }
});
