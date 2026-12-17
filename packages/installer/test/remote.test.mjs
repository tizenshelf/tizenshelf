// SPDX-License-Identifier: GPL-3.0-only
// The keys this device presses on the TV, on the Developer Mode step and the last step.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { save } = require("../build/engine/store.js");

const HERE = "192.0.2.18";

/** A TV remote that gives `token`, or fails with `code`; it notes each call and the state during it. */
function remote(engine, { token = "11223344", code = null } = {}) {
  const calls = [];
  const sendKeys = (ip, given, keys) => {
    calls.push({ ip, given, keys, during: engine().state().remote });
    return code ? Promise.reject(Object.assign(new Error(code), { code })) : Promise.resolve(token);
  };
  return { calls, sendKeys };
}

async function atDeveloperMode(options) {
  let engine;
  const tv = remote(() => engine, options);
  engine = createEngine(
    fakeDeps({ sendKeys: tv.sendKeys, sdbShell: () => Promise.reject(new Error("no")) })
  );
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  return { engine, calls: tv.calls };
}

test("the first press asks the TV to allow this device; the token is kept for the next", async () => {
  const { engine, calls } = await atDeveloperMode();
  await engine.act({ type: "tv-open-developer-mode" });
  assert.deepEqual(calls[0], {
    ip: TV.ip,
    given: null,
    keys: ["KEY_1", "KEY_2", "KEY_3", "KEY_4", "KEY_5"],
    during: "allow"
  });
  assert.equal(engine.state().remote, null);
  await engine.act({ type: "tv-type-address" });
  assert.equal(calls[1].given, "11223344");
  assert.equal(calls[1].during, "sending");
  assert.deepEqual(
    calls[1].keys.slice(4).join(" "),
    "KEY_1 KEY_9 KEY_2 KEY_RIGHT KEY_0 KEY_RIGHT KEY_2 KEY_RIGHT KEY_1 KEY_8"
  );
  assert.equal(engine.state().remote, "typed");
  // The line goes under the button that was pressed.
  assert.equal(engine.state().remoteFor, "type");
});

test("a TV that was not allowed, or did not answer, says which", async () => {
  for (const [code, said] of [
    ["REMOTE_DENIED", "denied"],
    ["WS_CONNECT", "failed"],
    ["REMOTE_CLOSED", "failed"]
  ]) {
    const { engine } = await atDeveloperMode({ code });
    await engine.act({ type: "tv-type-address" });
    assert.equal(engine.state().remote, said, code);
  }
});

test("the last step types the TV's own address, and what was typed goes with the step", async () => {
  let engine;
  const tv = remote(() => engine);
  const deps = fakeDeps({ sendKeys: tv.sendKeys, probeTv: () => Promise.resolve(null) });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  engine = createEngine(deps);
  await engine.act({ type: "tv-type-address" });
  assert.equal(
    tv.calls[0].keys.slice(4).join(" "),
    "KEY_1 KEY_2 KEY_7 KEY_RIGHT KEY_0 KEY_RIGHT KEY_0 KEY_RIGHT KEY_1"
  );
  assert.equal(engine.state().remote, "typed");
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().remote, null);
});
