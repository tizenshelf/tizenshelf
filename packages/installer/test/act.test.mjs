import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");

function later() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("an action sent while work runs is held and runs after it; a second click does not", async () => {
  const found = later();
  let scans = 0;
  const engine = createEngine(
    fakeDeps({
      discover: () => {
        scans += 1;
        return found.promise;
      }
    })
  );
  const scan = engine.act({ type: "scan" });
  void engine.act({ type: "scan" });
  void engine.act({ type: "choose", ip: TV.ip });
  found.resolve([TV]);
  await scan;
  await new Promise((done) => setImmediate(done));
  assert.equal(scans, 1);
  // The held choice ran: the TV trusts this device, so it went on past Developer Mode.
  assert.equal(engine.state().step, "sign-in");
});

test("a held action whose step has gone does nothing", async () => {
  const answer = later();
  let asked = 0;
  // The check that the choice starts is refused; the one by hand waits for the answer.
  const refused = Object.assign(new Error("no"), { code: "SDB_CLOSED" });
  const sdbShell = () => ((asked += 1) === 1 ? Promise.reject(refused) : answer.promise);
  let scans = 0;
  const discover = () => {
    scans += 1;
    return Promise.resolve([TV]);
  };
  const engine = createEngine(fakeDeps({ sdbShell, discover }));
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  const check = engine.act({ type: "check" });
  void engine.act({ type: "scan" });
  answer.resolve("TESTDUID123\n");
  await check;
  await new Promise((done) => setImmediate(done));
  assert.equal(engine.state().step, "sign-in");
  assert.equal(scans, 1);
});

test("back works at once while a check of the TV runs, and the late answer changes nothing", async () => {
  const refused = Object.assign(new Error("no"), { code: "SDB_CLOSED" });
  // The check that starts with the choice, the one by hand, and the one in the background.
  for (const running of ["choose", "check", "poll"]) {
    const answer = later();
    let asked = 0;
    let given = 0;
    const engine = createEngine(
      fakeDeps({
        pollMs: running === "poll" ? 5 : 0,
        sdbShell: () => {
          asked += 1;
          return asked === 1 && running !== "choose" ? Promise.reject(refused) : answer.promise;
        }
      })
    );
    await engine.act({ type: "scan" });
    const chosen = engine.act({ type: "choose", ip: TV.ip });
    if (running !== "choose") await chosen;
    if (running === "check") void engine.act({ type: "check" });
    while (asked < (running === "choose" ? 1 : 2)) await new Promise((done) => setTimeout(done, 1));
    assert.equal(engine.state().step, "developer-mode", running);
    void engine.act({ type: "back" });
    assert.equal(engine.state().step, "find", running);
    assert.equal(engine.state().busy, null, running);
    engine.subscribe(() => (given += 1));
    answer.resolve("TESTDUID123\n");
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(engine.state().step, "find", running);
    assert.equal(given, 0, running);
    engine.stop();
  }
});

test("what is pressed during the background check does not wait for its end", async () => {
  const answer = later();
  let asked = 0;
  const refused = Object.assign(new Error("no"), { code: "SDB_CLOSED" });
  const engine = createEngine(
    fakeDeps({
      pollMs: 5,
      sdbShell: () => ((asked += 1) === 1 ? Promise.reject(refused) : answer.promise)
    })
  );
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  while (asked < 2) await new Promise((done) => setTimeout(done, 1));
  void engine.act({ type: "check" });
  assert.equal(engine.state().busy?.key, "dev_checking");
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(asked, 2, "sdbd serves one session at a time");
  answer.resolve("TESTDUID123\n");
  while (engine.state().step !== "sign-in") await new Promise((done) => setTimeout(done, 1));
  engine.stop();
});

test("back to Developer Mode holds there until the person acts, though the TV still trusts this device", async () => {
  const engine = createEngine(fakeDeps({ pollMs: 5 }));
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "sign-in");
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "developer-mode");
  assert.equal(engine.state().paused, true);
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(
    engine.state().step,
    "developer-mode",
    "the background check did not carry it forward"
  );
  // Back once more is another TV; choosing it starts the background check again.
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "find");
  await engine.act({ type: "choose", ip: TV.ip });
  assert.equal(engine.state().paused, false);
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(engine.state().step, "sign-in");
  engine.stop();
});

test("Check now after back goes on as before", async () => {
  const engine = createEngine(fakeDeps({ pollMs: 5 }));
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "check" });
  await engine.act({ type: "back" });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().paused, false);
  engine.stop();
});
