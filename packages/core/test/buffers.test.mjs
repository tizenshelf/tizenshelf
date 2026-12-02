import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const file = require.resolve("../dist/buffers.js");

// Loads the helpers as a runtime without Buffer.alloc (Node 4.4.3, the TV's service) sees them.
function legacyBuffers() {
  const alloc = Buffer.alloc;
  delete require.cache[file];
  Buffer.alloc = undefined;
  try {
    return require(file);
  } finally {
    Buffer.alloc = alloc;
    delete require.cache[file];
  }
}

for (const [runtime, load] of [
  ["a current Node", () => require(file)],
  ["Node 4 (no Buffer.alloc)", legacyBuffers]
]) {
  test(`buffers on ${runtime}: zero-filled, text in any encoding, bytes`, () => {
    const buffers = load();
    assert.deepEqual([...buffers.alloc(4)], [0, 0, 0, 0]);
    assert.equal(buffers.fromString("héllo").toString("utf8"), "héllo");
    assert.deepEqual([...buffers.fromString("6869", "hex")], [0x68, 0x69]);
    assert.deepEqual([...buffers.fromBytes([1, 2, 255])], [1, 2, 255]);
  });
}
