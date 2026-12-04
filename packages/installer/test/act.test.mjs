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
  assert.equal(engine.state().step, "developer-mode");
});

test("a held action whose step has gone does nothing", async () => {
  const answer = later();
  const engine = createEngine(fakeDeps({ sdbShell: () => answer.promise }));
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  const check = engine.act({ type: "check" });
  void engine.act({ type: "back" });
  answer.resolve("TESTDUID123\n");
  await check;
  await new Promise((done) => setImmediate(done));
  assert.equal(engine.state().step, "sign-in");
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
