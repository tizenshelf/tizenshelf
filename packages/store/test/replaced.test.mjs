// The store's service after its own package was updated under it (Tizen 6.0 keeps it loaded).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { endWhenReplaced } = require("../build/service/replaced.js");

test("the service ends once config.xml names a new version, not before", () => {
  const installed = ["0.9.0", "", "0.9.0", "0.9.1"];
  const timers = [];
  let ended = null;
  endWhenReplaced({
    own: "0.9.0",
    installed: () => installed.shift(),
    end: (version) => (ended = version),
    gaveUp: () => assert.fail("it gave up"),
    later: (fn) => timers.push(fn)
  });
  // the same version, then a package being written: it stays
  for (let i = 0; i < 3; i++) timers.shift()();
  assert.equal(ended, null);
  timers.shift()();
  assert.equal(ended, "0.9.1");
  assert.equal(timers.length, 0);
});

test("after ten minutes with the same version it stops looking", () => {
  const timers = [];
  let gaveUp = false;
  endWhenReplaced({
    own: "0.9.0",
    installed: () => "0.9.0",
    end: () => assert.fail("it ended"),
    gaveUp: () => (gaveUp = true),
    later: (fn, ms) => timers.push(ms) && fn()
  });
  assert.equal(gaveUp, true);
  assert.equal(
    timers.reduce((a, b) => a + b, 0),
    600000
  );
});
