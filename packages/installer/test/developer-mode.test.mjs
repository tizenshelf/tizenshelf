import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");

const unreachable = () =>
  Promise.reject(Object.assign(new Error("no"), { code: "SDB_UNREACHABLE" }));

async function atDeveloperMode(overrides) {
  const engine = createEngine(fakeDeps(overrides));
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  return engine;
}

test("a TV whose sdbd answers moves on, with the rows the store shows", async () => {
  const calls = [];
  const engine = await atDeveloperMode({
    sdbShell: (command, options) => {
      calls.push([command, options]);
      return Promise.resolve("noise\nTESTDUID123\n");
    }
  });
  await engine.act({ type: "check" });
  const state = engine.state();
  assert.equal(state.step, "sign-in");
  assert.equal(state.duid, "TESTDUID123");
  assert.deepEqual(
    state.rows.map((row) => [row.id, row.ok]),
    [
      ["developer-mode", true],
      ["install-service", true]
    ]
  );
  assert.deepEqual(calls[0], ["0 getduid", { host: TV.ip, timeoutMs: 4000 }]);
});

/** The Developer Mode step on a TV that got keys, restarts, then answers `after`. */
async function restartedTo(after, overrides = {}) {
  let live = { ...TV, developerIp: "192.0.2.50" };
  let clock = 0;
  const engine = await atDeveloperMode({
    probeTv: () => Promise.resolve(live),
    sendKeys: () => Promise.resolve(null),
    now: () => new Date(clock),
    ...overrides
  });
  await engine.act({ type: "tv-type-address" });
  engine.restart = async (checks = 2) => {
    clock += 60_000; // (a TV is silent for a while after keys, without a restart)
    live = null;
    for (let n = 0; n < checks; n++) await engine.act({ type: "check" });
    live = after;
    await engine.act({ type: "check" });
  };
  await engine.restart();
  return engine;
}

test("before a restart only the steps are shown, whatever the TV started with", async () => {
  for (const live of [
    { ...TV, developerMode: false },
    { ...TV, developerIp: "192.0.2.77" },
    { ...TV, developerIp: "127.0.0.1" }
  ]) {
    const engine = await atDeveloperMode({
      sdbShell: unreachable,
      probeTv: () => Promise.resolve(live)
    });
    await engine.act({ type: "check" });
    assert.equal(engine.state().step, "developer-mode");
    assert.equal(engine.state().problem, null, JSON.stringify(live));
  }
});

test("let in is done, also before a restart", async () => {
  // Tizen 9 trusts a new address at OK; its REST answer gives the one it started with.
  const engine = await atDeveloperMode({
    probeTv: () => Promise.resolve({ ...TV, developerIp: "127.0.0.1" })
  });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "sign-in");
});

test("after a restart, each way the TV refuses has its own words", async () => {
  const cases = [
    [{ ...TV, developerMode: false }, "DEVELOPER_MODE_OFF"],
    [{ ...TV, developerIp: "127.0.0.1" }, "HOST_IP_LOCAL"],
    [{ ...TV, developerIp: "1.0.0.127" }, "HOST_IP_LOCAL"],
    [{ ...TV, developerIp: "192.0.2.77" }, "HOST_IP_OTHER", ["192.0.2.77"]],
    [{ ...TV, developerIp: "192.0.2.18" }, "TV_NOT_RESTARTED"],
    // The right address, yet sdb fails: how it failed says why.
    [{ ...TV, developerIp: "192.0.2.18" }, "TV_CLOSES", null, "SDB_CLOSED"],
    [{ ...TV, developerIp: "192.0.2.18" }, "TV_NO_ANSWER", null, "SDB_TIMEOUT"]
  ];
  for (const [after, code, values, failure = "SDB_UNREACHABLE"] of cases) {
    const engine = await restartedTo(after, {
      sdbShell: () => Promise.reject(Object.assign(new Error("no"), { code: failure }))
    });
    assert.equal(engine.state().problem.code, code);
    if (values) assert.deepEqual(engine.state().problem.words.values, values);
  }
});

test("a TV that started with a wrong setting: the steps start again, until the next press", async () => {
  for (const live of [
    { ...TV, developerIp: "192.0.0.0" },
    { ...TV, developerMode: false }
  ]) {
    const engine = await restartedTo(live, { sdbShell: unreachable });
    const { code } = engine.state().problem;
    // Typed again: what the TV said before this press does not end the page that asks for a restart.
    await engine.act({ type: "tv-type-address" });
    await engine.act({ type: "check" });
    assert.equal(engine.state().remote, "sent");
    assert.equal(engine.state().problem, null);
    // One answer lost on the way is no restart: the person still chooses OK at the TV.
    await engine.restart(1);
    assert.equal(engine.state().remote, "sent");
    await engine.restart();
    assert.equal(engine.state().problem.code, code);
    assert.equal(engine.state().remote, null);
    engine.stop();
  }
});

test("a TV that restarts before anyone asked for it is not told to turn Developer mode back on", async () => {
  let live = { ...TV, developerMode: false };
  const engine = await atDeveloperMode({
    probeTv: () => Promise.resolve(live),
    sdbShell: unreachable
  });
  for (const answer of [live, null, null, live]) {
    live = answer;
    await engine.act({ type: "check" });
  }
  assert.equal(engine.state().problem, null);
});

test("a network that fails is said before a restart too", async () => {
  const engine = await atDeveloperMode({
    sdbShell: () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_TIMEOUT" }))
  });
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem.code, "TV_NO_ANSWER");
});

test("the address of this device is read again at every check", async () => {
  let address = "192.0.2.18";
  const engine = await restartedTo(
    { ...TV, developerIp: "192.0.2.18" },
    { hostIpFor: () => address, sdbShell: unreachable }
  );
  address = "192.0.2.44";
  await engine.act({ type: "check" });
  assert.equal(engine.state().hostIp, "192.0.2.44");
  assert.equal(engine.state().problem.code, "HOST_IP_OTHER");
  assert.deepEqual(engine.state().problem.words.values, ["192.0.2.18"]);
});

test("the check in the background is silent, tries once, keeps its pace and never overlaps", async () => {
  const asked = [];
  let running = 0;
  let most = 0;
  const engine = await atDeveloperMode({
    pollMs: 20,
    sdbShell: async (command, options) => {
      asked.push({ at: Date.now(), attempts: options.attempts });
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 15));
      running--;
      throw Object.assign(new Error("no"), { code: "SDB_CLOSED" });
    }
  });
  const seen = [];
  engine.subscribe((state) => seen.push(state));
  while (asked.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  // A check by hand runs at once, with the core's retries, after the one in the background.
  await engine.act({ type: "check" });
  const byHand = asked.length - 1;
  assert.equal(asked[byHand].attempts, undefined);
  while (asked.length < byHand + 5) await new Promise((resolve) => setTimeout(resolve, 5));
  engine.stop();
  assert.equal(most, 1);
  // The first check is the one the choice of the TV starts, with the core's retries.
  assert.equal(asked[0].attempts, undefined);
  assert.ok(asked.slice(1, byHand).every((call) => call.attempts === 1));
  assert.ok(asked.slice(byHand + 1).every((call) => call.attempts === 1));
  // The answer came with the choice; after it only the check by hand shows: its busy line, then
  // the same answer.
  assert.equal(seen.filter((state) => state.busy).length, 1);
  assert.equal(seen.length, 2);
  // The TV keeps refusing: the waits stay short, so a change on the TV shows soon.
  const gaps = asked.slice(byHand + 1).map((call, index) => call.at - asked[byHand + index].at);
  assert.ok(Math.max(...gaps) < 80, "waits grew: " + gaps.join(","));
});

test("an answer that is not a TV id is not enough", async () => {
  const engine = await atDeveloperMode({ sdbShell: () => Promise.resolve("sh: error\n") });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "developer-mode");
});

test("the check repeats by itself until the TV trusts this computer", async () => {
  let asked = 0;
  const engine = await atDeveloperMode({
    pollMs: 20,
    sdbShell: () => (++asked < 3 ? unreachable() : Promise.resolve("TESTDUID123\n"))
  });
  const deadline = Date.now() + 3000;
  while (engine.state().step === "developer-mode" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(engine.state().step, "sign-in");
  assert.ok(asked >= 3);
  engine.stop();
});
