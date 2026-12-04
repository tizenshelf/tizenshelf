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

test("a TV that trusts another computer is named, not left to a timeout", async () => {
  const engine = await atDeveloperMode({
    sdbShell: unreachable,
    probeTv: () => Promise.resolve({ ...TV, developerMode: true, developerIp: "192.0.2.77" })
  });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "developer-mode");
  assert.equal(engine.state().problem.code, "HOST_IP_OTHER");
  assert.match(engine.state().problem.message, /The TV trusts another address: 192\.0\.2\.77/);
  assert.match(engine.state().problem.message, /192\.0\.2\.18/);
  assert.equal(engine.state().rows[0].ok, false);
});

test("each way the TV can refuse has its own words", async () => {
  const cases = [
    [null, "TV_SILENT"],
    [{ ...TV, developerMode: false }, "DEVELOPER_MODE_OFF"],
    [{ ...TV, developerIp: "127.0.0.1" }, "HOST_IP_LOCAL"],
    [{ ...TV, developerIp: "1.0.0.127" }, "HOST_IP_LOCAL"],
    [{ ...TV, developerIp: "192.0.2.18" }, "TV_NOT_RESTARTED"],
    // Trusted, yet sdb fails: how it failed says why.
    [{ ...TV, developerIp: "192.0.2.18" }, "TV_CLOSES", "SDB_CLOSED"],
    [{ ...TV, developerIp: "192.0.2.18" }, "TV_NO_ANSWER", "SDB_TIMEOUT"]
  ];
  for (const [live, code, failure = "SDB_UNREACHABLE"] of cases) {
    const engine = await atDeveloperMode({
      sdbShell: () => Promise.reject(Object.assign(new Error("no"), { code: failure })),
      probeTv: () => Promise.resolve(live)
    });
    await engine.act({ type: "check" });
    assert.equal(engine.state().problem.code, code);
    // Every restart is said the same way, in the store's words.
    if (/restart/i.test(engine.state().problem.message)) {
      assert.match(
        engine.state().problem.message,
        /hold the power button on the remote until the TV turns off and on again, about 5 seconds\./
      );
      assert.doesNotMatch(engine.state().problem.message, /Samsung logo/);
    }
  }
});

test("the address of this device is read again at every check", async () => {
  let address = "192.0.2.18";
  const engine = await atDeveloperMode({
    hostIpFor: () => address,
    sdbShell: unreachable,
    probeTv: () => Promise.resolve({ ...TV, developerIp: "192.0.2.18" })
  });
  address = "192.0.2.44";
  await engine.act({ type: "check" });
  assert.equal(engine.state().hostIp, "192.0.2.44");
  assert.equal(engine.state().problem.code, "HOST_IP_OTHER");
  assert.match(engine.state().problem.message, /Change the Host PC IP to 192\.0\.2\.44/);
});

test("the check in the background is silent, tries once, waits longer and never overlaps", async () => {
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
  assert.ok(asked.slice(0, byHand).every((call) => call.attempts === 1));
  assert.ok(asked.slice(byHand + 1).every((call) => call.attempts === 1));
  // The first answer shows; after it only the check by hand does: its busy line, then the same answer.
  assert.equal(seen.filter((state) => state.busy).length, 1);
  assert.equal(seen.length, 3);
  // The TV keeps refusing: the waits grow, up to four times the shortest.
  const gaps = asked.slice(byHand + 1).map((call, index) => call.at - asked[byHand + index].at);
  assert.ok(gaps.at(-1) >= 80 + 15 - 5, "waits grew: " + gaps.join(","));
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
