// SPDX-License-Identifier: GPL-3.0-only
// The last step: Developer Mode back to 127.0.0.1 and a restart, seen from this device.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { save } = require("../build/engine/store.js");

const HERE = "192.0.2.18";
const refused = (code) => () => Promise.reject(Object.assign(new Error(code), { code }));

// An engine opened again after the handoff: the step it left at was the last one.
function atLock(tv, overrides = {}) {
  const deps = fakeDeps({ probeTv: () => Promise.resolve(tv.live), ...overrides });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  return createEngine(deps);
}

const OWN = { ...TV, developerIp: "127.0.0.1" };

/**
 * The last step on a clock the test moves, with a TV that takes a new address at once, as Tizen 9
 * does: from then on it refuses this device, before any restart. `tv.live` is its REST answer.
 */
function atClock(live, overrides = {}) {
  const tv = { live };
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const engine = atLock(tv, {
    now: () => new Date(clock),
    sdbShell: () =>
      tv.live?.developerIp === HERE
        ? Promise.resolve("TESTDUID123\n")
        : refused("SDB_UNREACHABLE")(),
    ...overrides
  });
  /** Checks every 3 s for `seconds`, as the background check does on a silent TV. */
  const pass = async (seconds) => {
    for (let spent = 0; spent < seconds; spent += 3) {
      clock += 3000;
      await engine.act({ type: "check" });
    }
    return engine.state();
  };
  return {
    engine,
    pass,
    say: async (answer) => {
      tv.live = answer;
      await engine.act({ type: "check" });
      return engine.state();
    },
    sleep: (seconds) => (clock += seconds * 1000)
  };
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
  assert.deepEqual(engine.state().problem.words, {
    key: "lock_hint_not_set",
    values: ["192.0.2.18"]
  });
});

test("127.0.0.1 while this device still gets in means the restart is left", async () => {
  const engine = atLock({ live: { ...TV, developerIp: "127.0.0.1" } });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().problem.code, "LOCK_NOT_RESTARTED");
});

test("a TV that takes 127.0.0.1 at once is not done until it has restarted", async () => {
  for (const address of ["127.0.0.1", "1.0.0.127"]) {
    const own = { ...TV, developerIp: address };
    const { say, pass } = atClock({ ...TV, developerIp: HERE });
    assert.equal((await say(own)).problem.code, "LOCK_NOT_RESTARTED", address);
    assert.equal((await pass(600)).step, "lock");
    await say(null);
    await pass(30);
    const state = await say(own);
    assert.equal(state.step, "done", address);
    assert.equal(state.restartSeen, true);
  }
});

test("an answer lost on the network is not a restart", async () => {
  const { say, pass } = atClock(OWN);
  await pass(3);
  await say(null);
  await pass(6);
  const state = await say(OWN);
  assert.equal(state.step, "lock");
  assert.equal(state.problem.code, "LOCK_NOT_RESTARTED");
});

test("a device that slept, or is off the network, did not see a restart", async () => {
  const slept = atClock(OWN);
  await slept.say(null);
  slept.sleep(90);
  await slept.say(null);
  assert.equal((await slept.say(OWN)).step, "lock");

  let online = true;
  const away = atClock(OWN, { hostIpFor: () => (online ? HERE : null) });
  online = false;
  await away.say(null);
  await away.pass(60);
  online = true;
  assert.equal((await away.say(OWN)).step, "lock");
});

test("a restart before the address was right does not count", async () => {
  const { say, pass } = atClock({ ...TV, developerIp: HERE });
  await pass(3);
  await say(null);
  await pass(30);
  await say({ ...TV, developerIp: HERE });
  assert.equal((await say(OWN)).problem.code, "LOCK_NOT_RESTARTED");
  assert.equal((await pass(60)).step, "lock");
});

test("the first answers after a restart may still hold the old address", async () => {
  const { say, pass } = atClock(OWN);
  await pass(3);
  await say(null);
  await pass(30);
  assert.equal((await say({ ...TV, developerIp: HERE })).problem.code, "LOCK_RESTARTING");
  assert.equal((await say(OWN)).step, "done");
});

test("the restart is said as it happens, and not for one lost answer", async () => {
  const { say, pass } = atClock(OWN);
  await pass(3);
  assert.equal((await say(null)).problem.code, "LOCK_NOT_RESTARTED");
  assert.equal((await pass(3)).problem.code, "LOCK_RESTARTING");
  // Gone for minutes: the person may say that it restarted.
  assert.equal((await pass(190)).lockLate, "unseen");
});

test("from an end that did not see the restart, back leads to it and to the real end", async () => {
  const { engine, pass, say } = atClock(OWN);
  await pass(36);
  await engine.act({ type: "locked" });
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().problem.code, "LOCK_NOT_RESTARTED");
  assert.equal(engine.state().lockLate, null);
  await say(null);
  await pass(30);
  await say(OWN);
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().restartSeen, true);
  // Nothing is left to do: no way back from here.
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "done");
});

test("a restart nobody saw is the person's to say, after half a minute", async () => {
  // Closed while the TV restarted, and opened again: the TV has the address and refuses this device.
  const { engine, pass } = atClock(OWN);
  assert.equal((await pass(27)).lockLate, null);
  const state = await pass(9);
  assert.equal(state.step, "lock");
  assert.equal(state.lockLate, "restart");
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().restartSeen, false);
});

test("a TV that still lets this device in has not restarted, whatever the person says", async () => {
  const { pass } = atClock(OWN, { sdbShell: () => Promise.resolve("TESTDUID123\n") });
  const state = await pass(300);
  assert.equal(state.problem.code, "LOCK_NOT_RESTARTED");
  assert.equal(state.lockLate, null);
});

test("a TV that does not answer, or is too slow to refuse this device, is not taken as done", async () => {
  const silent = atLock({ live: null });
  await silent.act({ type: "check" });
  assert.equal(silent.state().problem.code, "LOCK_SILENT");
  const slow = atLock(
    { live: { ...TV, developerIp: "127.0.0.1" } },
    { sdbShell: refused("SDB_TIMEOUT") }
  );
  await slow.act({ type: "check" });
  assert.equal(slow.state().step, "lock");
  assert.equal(slow.state().problem.code, "LOCK_NOT_RESTARTED");
});

test("Developer Mode turned off is named: the store needs it on", async () => {
  const engine = atLock({ live: { ...TV, developerMode: false, developerIp: "" } });
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "LOCK_OFF");
});

test("moving on by hand never says that the restart was seen", async () => {
  const engine = atLock({ live: null });
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().restartSeen, false);
});

test("a TV back from a restart is starting until it has been back a while", async () => {
  // Its sdbd may still let this device in: that is the TV starting, not the step left undone.
  const { say, pass } = atClock(OWN, { sdbShell: () => Promise.resolve("TESTDUID123\n") });
  await pass(3);
  await say(null);
  await pass(30);
  assert.equal((await say({ ...TV, developerIp: HERE })).problem.code, "LOCK_RESTARTING");
  await say(OWN);
  assert.equal((await pass(18)).problem.code, "LOCK_RESTARTING");
  // Back for longer than a start takes: what the TV says now is what it is.
  assert.equal((await pass(30)).problem.code, "LOCK_NOT_RESTARTED");
});

test("late in the step is the same answer for three minutes, and only silence lets the person go on", async () => {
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
