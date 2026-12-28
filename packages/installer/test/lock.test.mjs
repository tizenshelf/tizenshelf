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

const YES = '{"v":1,"tv":true}';
const NO = '{"v":1,"tv":false}';
const OWN = { ...TV, developerIp: "127.0.0.1" };

/**
 * The last step on a clock the test moves. `tv.live` is the TV's REST answer: the Developer Mode it
 * started with. `tv.trusts` is the address its sdbd lets in now, which a Tizen 9 TV changes at OK,
 * before any restart; by default the one in its REST answer.
 * `tv.ready` is what TizenShelf on the TV answers when asked whether the TV lets it in; `tv.opened`
 * counts how often it was opened.
 */
function atClock(live, overrides = {}) {
  const tv = { live, trusts: undefined, ready: null, opened: 0 };
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const engine = atLock(tv, {
    now: () => new Date(clock),
    sdbShell: () =>
      (tv.trusts ?? tv.live?.developerIp) === HERE
        ? Promise.resolve("TESTDUID123\n")
        : refused("SDB_UNREACHABLE")(),
    askReady: () => Promise.resolve(tv.ready),
    askForStore: (_ip, open) => {
      if (open) tv.opened += 1;
      return Promise.resolve(open ? "true" : null);
    },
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
    /** The TV's answer to a check; a TV that is off (null) misses more than one. */
    say: async (answer) => {
      tv.live = answer;
      await engine.act({ type: "check" });
      if (!answer) await engine.act({ type: "check" });
      return engine.state();
    },
    trust: (address) => (tv.trusts = address),
    tv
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

test("silent, then back with 127.0.0.1, and TizenShelf there is let in: done", async () => {
  for (const address of ["127.0.0.1", "1.0.0.127"]) {
    const own = { ...TV, developerIp: address };
    const { say, trust, tv } = atClock({ ...TV, developerIp: HERE });
    await say({ ...TV, developerIp: HERE });
    // At OK a Tizen 9 TV refuses this device at once: that is not the restart.
    trust("127.0.0.1");
    assert.equal((await say({ ...TV, developerIp: HERE })).step, "lock");
    assert.equal((await say(null)).problem.code, "LOCK_SILENT");
    // The signs of a restart alone end nothing.
    assert.equal((await say(own)).step, "lock");
    tv.ready = YES;
    const state = await say(own);
    assert.equal(state.step, "done", address);
    assert.equal(state.restartSeen, true);
    assert.equal(state.atOnce, false);
  }
});

test("a TV that lets TizenShelf in at OK is done, and the end says that it needs no restart", async () => {
  const { say, tv } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  tv.ready = YES;
  const state = await say({ ...TV, developerIp: HERE });
  assert.equal(state.step, "done");
  assert.equal(state.atOnce, true);
});

test("a restart this device did not see is known from the REST answer that changed", async () => {
  const { say, tv } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  assert.equal((await say(OWN)).problem.code, "LOCK_ASKING");
  assert.equal(tv.opened, 1);
});

test("a yes ends the step while the TV's REST port stays silent for good", async () => {
  const { say, pass, tv } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  await say(null);
  assert.equal((await pass(60)).problem.code, "LOCK_SILENT");
  tv.ready = YES;
  const state = await pass(3);
  assert.equal(state.step, "done");
  assert.equal(state.restartSeen, true);
});

test("a TV that names no address and refuses this device is not said to have its address", async () => {
  const { say } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  await say(null);
  const state = await say({ ...TV, developerIp: null });
  assert.equal(state.problem.code, "LOCK_ASKING");
});

test("a yes ends the step where no restart was seen", async () => {
  const { say, tv } = atClock(OWN);
  assert.equal((await say(OWN)).step, "lock");
  tv.ready = YES;
  assert.equal((await say(OWN)).step, "done");
});

test("a no while the REST port is silent is a TV that is on, not a restart", async () => {
  const { say, tv } = atClock({ ...TV, developerIp: HERE });
  await say({ ...TV, developerIp: HERE });
  tv.ready = NO;
  assert.equal((await say(null)).problem, null);
  assert.equal((await say(OWN)).step, "lock");
});

test("a check that never ends does not stop the next one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const never = () => new Promise(() => {});
  // Whichever call hangs: the TV's REST port, TizenShelf on it, this device's own sdb try.
  for (const hangs of ["probeTv", "askReady", "sdbShell", "askForStore"]) {
    const tv = { ready: NO, asked: 0 };
    const engine = atLock(
      { live: OWN },
      {
        pollMs: 1500,
        askReady: () => {
          tv.asked += 1;
          // The first check hangs there; a later one is answered.
          return hangs === "askReady" && tv.asked === 1 ? never() : Promise.resolve(tv.ready);
        },
        sdbShell: refused("SDB_UNREACHABLE"),
        ...(hangs === "askReady" ? {} : { [hangs]: never })
      }
    );
    const pass = async (seconds) => {
      for (let spent = 0; spent < seconds; spent += 0.5) {
        t.mock.timers.tick(500);
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    await pass(10);
    tv.ready = YES;
    await pass(45);
    assert.equal(engine.state().step, "done", hangs + " hangs");
    engine.stop();
  }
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

test("a restart with a wrong address starts the steps again, until the next press", async () => {
  const wrong = { ...TV, developerIp: "192.0.2.77" };
  const { engine, pass, say } = atClock(wrong, { sendKeys: () => Promise.resolve(null) });
  await engine.act({ type: "tv-type-address" });
  assert.equal(engine.state().remote, "sent");
  await pass(60); // (a TV is silent for a while after keys, without a restart)
  await say(null);
  let state = await say(wrong);
  assert.equal(state.problem.code, "LOCK_NOT_SET");
  assert.equal(state.remote, null);
  // Typed again: what the TV said before this press is over.
  await engine.act({ type: "tv-type-address" });
  state = await pass(3);
  assert.equal(state.problem, null);
  assert.equal(state.remote, "sent");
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

/** Set to 127.0.0.1, silent for a moment, then back with it: a restart, or only standby. */
async function back(clocked) {
  await clocked.say({ ...TV, developerIp: HERE });
  clocked.trust("127.0.0.1");
  await clocked.say(null);
  return clocked.say(OWN);
}

test("a TV that was only in standby does not end the step: the restart is still asked", async () => {
  const slept = atClock({ ...TV, developerIp: HERE });
  slept.tv.ready = NO;
  // Every sign of a restart, and a no that a TV which has just started may give for a moment.
  let state = await back(slept);
  assert.equal(state.step, "lock");
  assert.equal(state.problem.code, "LOCK_ASKING");
  state = await slept.pass(12);
  assert.equal(state.step, "lock");
  assert.equal(state.problem.code, "LOCK_STANDBY");
  state = await slept.pass(600);
  assert.equal(state.step, "lock", "nothing but a yes ends it");
  assert.equal(slept.tv.opened, 1, "opened once, however often it is asked");
  // The restart: the page stays as it is while the TV is off, then TizenShelf is opened and asked again.
  slept.tv.ready = null;
  await slept.say(null);
  assert.equal((await slept.pass(12)).problem.code, "LOCK_STANDBY");
  assert.equal((await slept.say(OWN)).problem.code, "LOCK_ASKING");
  assert.equal(slept.tv.opened, 2);
  slept.tv.ready = YES;
  state = await slept.pass(3);
  assert.equal(state.step, "done");
  assert.equal(state.restartSeen, true);
  assert.equal(state.opening, "open", "the end says that TizenShelf is open on the TV");
});

test("no answer from TizenShelf never ends the step: after a minute the person is asked", async () => {
  // Also anything that is not exactly its answer.
  const others = [
    null,
    "",
    "true",
    '{"tv":true}',
    '{"v":1,"tv":"true"}',
    YES + " ",
    '{"v":2,"tv":true}'
  ];
  for (const text of others) {
    const old = atClock({ ...TV, developerIp: HERE });
    old.tv.ready = text;
    let state = await back(old);
    assert.equal(state.problem.code, "LOCK_ASKING");
    assert.equal((await old.pass(57)).lockLate, null);
    state = await old.pass(300);
    assert.equal(state.step, "lock", String(text));
    assert.equal(state.lockLate, "unsaid");
  }
  // It still asks for the step: the restart is to do. It does not: the end says it is not proven.
  const asks = atClock({ ...TV, developerIp: HERE });
  asks.tv.ready = null;
  await back(asks);
  await asks.pass(63);
  await asks.engine.act({ type: "still-asks" });
  assert.equal(asks.engine.state().problem.code, "LOCK_STANDBY");
  assert.equal(asks.engine.state().lockLate, null);
  assert.equal((await asks.pass(63)).lockLate, "unsaid");
  await asks.engine.act({ type: "locked" });
  assert.equal(asks.engine.state().step, "done");
  assert.equal(asks.engine.state().restartSeen, false);
});

test("a TV that does not open TizenShelf is asked once more; the person is told to open it", async () => {
  let requests = 0;
  const shut = atClock(
    { ...TV, developerIp: HERE },
    {
      askForStore: (_ip, open) => {
        if (open) requests += 1;
        return Promise.resolve(null);
      }
    }
  );
  assert.equal((await back(shut)).problem.code, "LOCK_OPEN");
  await shut.pass(30);
  assert.equal(requests, 1);
  // Tizen 5.0's server holds the request and answers nobody meanwhile: that is no restart.
  assert.equal((await shut.say(null)).problem.code, "LOCK_OPEN");
  assert.equal((await shut.pass(6)).problem.code, "LOCK_OPEN");
  await shut.say(OWN);
  await shut.pass(300);
  assert.equal(requests, 2, "not at every check");
  shut.tv.ready = YES;
  assert.equal((await shut.pass(3)).step, "done", "the person opened it");
});

test("a short silence of the TV does not open TizenShelf there again", async () => {
  const blip = atClock({ ...TV, developerIp: HERE });
  await back(blip);
  await blip.say(null);
  await blip.say(OWN);
  assert.equal(blip.tv.opened, 1);
});

test("a restart the person says is asked of TizenShelf too, not taken for done", async () => {
  const { engine, pass, tv } = atClock(OWN);
  tv.ready = NO;
  await pass(36);
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "lock");
  assert.equal((await pass(12)).problem.code, "LOCK_STANDBY");
});

test("no restart seen for half a minute is the person's to say, and TizenShelf then proves it", async () => {
  // Closed while the TV restarted, and opened again: the TV has the address and refuses this device.
  const { engine, pass, tv } = atClock(OWN);
  assert.equal((await pass(27)).lockLate, null);
  assert.equal((await pass(9)).lockLate, "restart");
  assert.equal(tv.opened, 0, "nothing covers the TV's dialog before a restart");
  tv.ready = YES;
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().restartSeen, true);
});

test("an end that is not proven leads back to the step", async () => {
  const { engine, pass } = atClock(null);
  await pass(186);
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().restartSeen, false);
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
