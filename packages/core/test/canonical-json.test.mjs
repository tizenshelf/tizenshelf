import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// fixtures/canonical-json.json holds the expected strings from python's
// securesystemslib.formats.encode_canonical (securesystemslib 1.6.0). To
// regenerate: pip install securesystemslib, then encode each "value" with
// encode_canonical.
const require = createRequire(import.meta.url);
const { canonicalJson } = require("../dist/index.js");
const fixture = JSON.parse(
  readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "canonical-json.json"),
    "utf8"
  )
);

test("matches securesystemslib's canonical form", () => {
  assert.ok(fixture.cases.length >= 8);
  for (const { value, canonical } of fixture.cases) {
    assert.equal(canonicalJson(value), canonical);
  }
});

test("keys are sorted by code point, not by UTF-16 unit", () => {
  assert.equal(canonicalJson({ "\u{1F600}": 1, "￿": 2 }), '{"￿":2,"\u{1F600}":1}');
});

test("integers beyond what both languages write alike are refused", () => {
  assert.equal(canonicalJson(9007199254740991), "9007199254740991");
  assert.equal(canonicalJson(-9007199254740991), "-9007199254740991");
  for (const big of [9007199254740992, 1e21, -(2 ** 60)]) {
    assert.throws(() => canonicalJson(big), { code: "CANONICAL_UNSUPPORTED" });
  }
});

test("a key named __proto__ is an ordinary key", () => {
  assert.equal(canonicalJson(JSON.parse('{"__proto__":1,"a":2}')), '{"__proto__":1,"a":2}');
});

test("floats and values JSON cannot hold are refused", () => {
  for (const bad of [1.5, NaN, Infinity, undefined, () => 1, { a: 0.1 }, [2.5]]) {
    assert.throws(() => canonicalJson(bad), { code: "CANONICAL_UNSUPPORTED" });
  }
});
