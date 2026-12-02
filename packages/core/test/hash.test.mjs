import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { hash } = require("../dist/index.js");

const TIZENSHELF = "d2178422d06a0f54ceb075b856cbd4f225c056ee603de27c6c71911c666d4b23";
const OTHER = TIZENSHELF.replace(/^./, "9");

test("sha256 of known strings", () => {
  assert.equal(hash.sha256Hex(Buffer.from("tizenshelf")), TIZENSHELF);
  assert.equal(
    hash.sha256Hex(Buffer.from("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
});

test("a matching hash passes, in either case", () => {
  const data = Buffer.from("tizenshelf");
  hash.verifySha256(data, TIZENSHELF);
  hash.verifySha256(data, TIZENSHELF.toUpperCase());
});

test("a mismatch is rejected with HASH_MISMATCH", () => {
  const data = Buffer.from("tizenshelf");
  for (const wrong of [OTHER, "", "abc", TIZENSHELF.slice(0, 63)]) {
    assert.throws(
      () => hash.verifySha256(data, wrong),
      (error) => error.code === "HASH_MISMATCH"
    );
  }
});
