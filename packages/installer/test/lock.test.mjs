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
 * The last step on a clock the test moves. `tv.live` is the TV's REST answer: the Developer Mode it
 * started with. `tv.trusts` is the address its sdbd lets in now, which a Tizen 9 TV changes at OK,
 * before any restart; by default the one in its REST answer.
 */
function atClock(live, overrides = {}) {
  const tv = { live, trusts: undefined };
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const engine = atLock(tv, {
    now: () => new Date(clock),
    sdbShell: () =>
      (tv.trusts ?? tv.live?.developerIp) === HERE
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
    trust: (address) => (tv.trusts = address)
  };
}

test("an installer closed before the last step opens at it again", () => {
  const engine = atLock({ live: TV });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().tv.ip, TV.ip);
});

test("a TV that started with 127.0.0.1 is not right before it restarts", async () => {
  // The owner's TV: Tizen 9 let this device in without a restart, so its REST answer still gives
  // the 127.0.0.1 it started with, while its dialog holds this device's address.
  const { say, trust } = atClock(OWN);
  trust(HERE);
  const state = await say(OWN);
  assert.equal(state.step, "lock");
  assert.equal(state.problem, null);
});

test("before a restart nothing the TV reports is said, whatever it gives", async () => {
  for (const live of [{ ...TV, developerIp: HERE }, OWN, { ...TV, developerMode: false }]) {
    const { say } = atClock(live);
    const state = await say(live);
    assert.equal(state.step, "lock");
    assert.equal(state.problem, null, JSON.stringify(live));
  }
});

test("silent, then back with 127.0.0.1 and this device refused: done", async () => {
  for (const address of ["127.0.0.1", "1.0.0.127"]) {
    const own = { ...TV, developerIp: address };
    const { say, trust } = atClock({ ...TV, developerIp: HERE });
    await say({ ...TV, developerIp: HERE });
    // At OK a Tizen 9 TV refuses this device at once: that is not the restart.
    trust("127.0.0.1");
    assert.equal((await say({ ...TV, developerIp: HERE })).step, "lock");
    assert.equal((await say(null)).problem.code, "LOCK_SILENT");
    const state = await say(own);
    assert.equal(state.step, "done", address);
    assert.equal(state.restartSeen, true);
  }
});

test("a restart this device did not see is known from the REST answer that changed", async () => {
  const { say } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  assert.equal((await say(OWN)).step, "done");
});

test("a silence while this device is off the network is no restart", async () => {
  let online = true;
  const { say, pass } = atClock(OWN, { hostIpFor: () => (online ? HERE : null) });
  await say(OWN);
  online = false;
  await say(null);
  online = true;
  assert.equal((await pass(3)).step, "lock");
});

test("after a restart the TV's own address is said, and the steps stay", async () => {
  const cases = [
    [{ ...TV, developerIp: HERE }, "LOCK_NOT_SET", { key: "lock_hint_still_here" }],
    [
      { ...TV, developerIp: "192.0.2.77" },
      "LOCK_NOT_SET",
      { key: "lock_hint_not_set", values: ["192.0.2.77"] }
    ],
    [{ ...TV, developerMode: false, developerIp: null }, "LOCK_OFF", { key: "lock_hint_off" }]
  ];
  for (const [after, code, said] of cases) {
    const { say } = atClock({ ...TV, developerIp: HERE });
    await say({ ...TV, developerIp: HERE });
    await say(null);
    const state = await say(after);
    assert.equal(state.step, "lock");
    assert.equal(state.problem.code, code);
    assert.deepEqual(state.problem.words.values ?? [], said.values ?? []);
    assert.equal(state.problem.words.key, said.key);
  }
});

test("after a restart, 127.0.0.1 is not done while this device still gets in", async () => {
  const { say, trust } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  await say(null);
  trust(HERE);
  const state = await say(OWN);
  assert.equal(state.step, "lock");
  assert.equal(state.problem.code, "LOCK_NOT_SET");
});

test("a TV too slow to refuse this device is not taken as done", async () => {
  const { say } = atClock({ ...TV, developerIp: HERE }, { sdbShell: refused("SDB_TIMEOUT") });
  await say({ ...TV, developerIp: HERE });
  await say(null);
  const state = await say(OWN);
  assert.equal(state.step, "lock");
  assert.equal(state.problem, null);
});

test("no restart seen for half a minute is the person's to say; done then says it was not seen", async () => {
  // Closed while the TV restarted, and opened again: the TV has the address and refuses this device.
  const { engine, pass } = atClock(OWN);
  assert.equal((await pass(27)).lockLate, null);
  assert.equal((await pass(9)).lockLate, "restart");
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().restartSeen, false);
  // Back from that end leads to the step, and a restart seen leads to the real end.
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().lockLate, null);
});

test("a TV silent for three minutes is the person's to say", async () => {
  const { say, pass } = atClock(null);
  assert.equal((await say(null)).problem.code, "LOCK_SILENT");
  assert.equal((await pass(170)).lockLate, null);
  assert.equal((await pass(12)).lockLate, "unseen");
});

test("a TV that still lets this device in, with no restart, is never late", async () => {
  const { pass } = atClock(OWN, { sdbShell: () => Promise.resolve("TESTDUID123\n") });
  const state = await pass(300);
  assert.equal(state.step, "lock");
  assert.equal(state.lockLate, null);
});

test("a silence just after keys is not a restart, and is not said", async () => {
  // A real TV's REST goes silent for seconds after keys reach it, also without a restart.
  const { engine, pass, say } = atClock(
    { ...TV, developerIp: HERE },
    { sendKeys: () => Promise.resolve("11223344") }
  );
  await engine.act({ type: "tv-type-address" });
  // The TV took 127.0.0.1 at OK and refuses this device already; its REST still gives what it started with.
  await say(null);
  assert.equal(engine.state().problem, null);
  const after = await say({ ...TV, developerIp: HERE });
  assert.equal(after.step, "lock", "no restart was seen");
  await pass(3);
  assert.equal(engine.state().step, "lock");
  engine.stop();
});
