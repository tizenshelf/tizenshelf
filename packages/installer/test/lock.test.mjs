// SPDX-License-Identifier: GPL-3.0-only
// The last step: Developer Mode back to 127.0.0.1 and a restart, seen from this device.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { save } = require("../build/engine/store.js");
const { UNSEEN_NOTICE } = require("../build/engine/lock.js");

const HERE = "192.0.2.18";
const refused = (code) => () => Promise.reject(Object.assign(new Error(code), { code }));

// An engine opened again after the handoff: the step it left at was the last one.
function atLock(tv, overrides = {}) {
  const deps = fakeDeps({ probeTv: () => Promise.resolve(tv.live), ...overrides });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  return createEngine(deps);
}

test("an installer closed before the last step opens at it again", () => {
  const engine = atLock({ live: TV });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().tv.ip, TV.ip);
});

test("a TV that still has this device's address is the step not yet done", async () => {
  const engine = atLock({ live: { ...TV, developerIp: HERE } });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().problem.code, "LOCK_NOT_SET");
  assert.match(engine.state().problem.message, /still 192\.0\.2\.18\. Set it to 127\.0\.0\.1/);
});

test("127.0.0.1 while this device still gets in means the restart is left", async () => {
  const engine = atLock({ live: { ...TV, developerIp: "127.0.0.1" } });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().problem.code, "LOCK_NOT_RESTARTED");
  // The store's words for the restart: no Samsung logo, which not every model shows.
  assert.match(
    engine.state().problem.message,
    /until the TV turns off and on again, about 5 seconds\.$/
  );
});

test("127.0.0.1, either way round, and this device refused is done, with nothing more to say", async () => {
  for (const [address, code] of [
    ["127.0.0.1", "SDB_CLOSED"],
    ["1.0.0.127", "SDB_UNREACHABLE"]
  ]) {
    const engine = atLock({ live: { ...TV, developerIp: address } }, { sdbShell: refused(code) });
    await engine.act({ type: "check" });
    assert.equal(engine.state().step, "done", address);
    assert.deepEqual(engine.state().notices, []);
  }
});

test("a TV that does not answer, or answers too slowly, is not taken as done", async () => {
  const silent = atLock({ live: null });
  await silent.act({ type: "check" });
  assert.equal(silent.state().problem.code, "LOCK_SILENT");
  const slow = atLock(
    { live: { ...TV, developerIp: "127.0.0.1" } },
    { sdbShell: refused("SDB_TIMEOUT") }
  );
  await slow.act({ type: "check" });
  assert.equal(slow.state().step, "lock");
  assert.equal(slow.state().problem.code, "LOCK_SILENT");
});

test("Developer Mode turned off is named: the store needs it on", async () => {
  const engine = atLock({ live: { ...TV, developerMode: false, developerIp: "" } });
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "LOCK_OFF");
});

test("the check repeats by itself and moves on when the TV restarted", async () => {
  const tv = { live: { ...TV, developerIp: HERE } };
  const engine = atLock(tv, { pollMs: 5, sdbShell: refused("SDB_CLOSED") });
  tv.live = { ...TV, developerIp: "127.0.0.1" };
  for (let tries = 0; engine.state().step !== "done"; tries += 1) {
    assert.ok(tries < 400, "the repeat never moved on");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  engine.stop();
});

test("moving on by hand says the TV was not seen to take the address", async () => {
  const engine = atLock({ live: null });
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.deepEqual(engine.state().notices, [UNSEEN_NOTICE]);
});

test("a TV that went away during the step is restarting until it has been back a while", async () => {
  // Coming back, the TV answers on its REST port before it reports the new Host PC IP and before
  // its sdbd refuses this device: those first answers are the restart, not the step left undone.
  let live = null;
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const engine = atLock(
    { live: null },
    { probeTv: () => Promise.resolve(live), now: () => new Date(clock) }
  );
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "LOCK_SILENT");
  const silent = engine.state().problem.message;

  live = { ...TV, developerIp: HERE };
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "LOCK_SILENT");
  assert.equal(engine.state().problem.message, silent);
  clock += 20_000;
  live = { ...TV, developerIp: "127.0.0.1" };
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "LOCK_SILENT", "still starting: this device gets in");

  // Back for longer than a start takes: what the TV says now is what it is.
  clock += 30_000;
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "LOCK_NOT_RESTARTED");
});

test("late in the step is the same answer for three minutes, and only silence offers Done on the TV", async () => {
  let live = { ...TV, developerIp: HERE };
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const engine = atLock(
    { live },
    { probeTv: () => Promise.resolve(live), now: () => new Date(clock) }
  );
  const check = async (minutes) => {
    clock += minutes * 60_000;
    await engine.act({ type: "check" });
    return engine.state().lockLate;
  };
  // The person is still entering the address: the TV says so, and no time makes it "unseen".
  assert.equal(await check(0), null);
  assert.equal(await check(2), null);
  assert.equal(await check(1.5), "not-set");
  // A new answer starts the count again.
  live = null;
  assert.equal(await check(0), null);
  assert.equal(await check(2.5), null);
  assert.equal(await check(1), "unseen");
  assert.equal(engine.state().problem.code, "LOCK_SILENT");
  await engine.act({ type: "locked" });
  assert.equal(engine.state().lockLate, null);
});
