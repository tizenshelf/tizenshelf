import assert from "node:assert/strict";
import test from "node:test";
import { notices } from "./notices.mjs";

// A crate with no licence file of its own, as dlopen2 0.8.2.
const bare = (licence) => ({
  name: "bare",
  version: "1.0.0",
  licence,
  authors: ["Jane Roe"],
  files: []
});

test("a package without a licence file gets its licence's text under its authors' names", () => {
  const text = notices("Heading.", [bare("MIT OR Apache-2.0")]);
  assert.match(text, /^bare 1\.0\.0 \(MIT OR Apache-2\.0\)$/m);
  assert.match(text, /^Copyright \(c\) Jane Roe$/m);
  assert.match(text, /Permission is hereby granted/);
});

test("a licence without a text in LICENSES/ stops the build, naming the package", () => {
  assert.throws(() => notices("Heading.", [bare("WTFPL")]), /no licence text for bare 1\.0\.0/);
});
