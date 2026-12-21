// SPDX-License-Identifier: GPL-3.0-only
// The keys this device presses on the TV, on the Developer Mode step and the last step.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { save } = require("../build/engine/store.js");

const HERE = "192.0.2.18";

/**
 * A TV remote that gives `token`, or fails with `code`; it asks the person when it gets no token,
 * and notes each call and what the state said meanwhile.
 */
function remote(engine, { token = "11223344", code = null } = {}) {
  const calls = [];
  const sendKeys = (ip, given, keys, onStep) => {
    const said = [engine().state().remote];
    for (const step of [...(given ? [] : ["allow"]), ...(code ? [] : ["sending"])]) {
      onStep(step);
      said.push(engine().state().remote);
    }
    calls.push({ ip, given, keys, said });
    return code ? Promise.reject(Object.assign(new Error(code), { code })) : Promise.resolve(token);
  };
  return { calls, sendKeys };
}

/** Samsung's Apps on a fake TV: in front once it was opened, unless `front` says otherwise. */
function appsOnTv({ front = () => true, id = "com.samsung.tv.store", gone = () => false } = {}) {
  const asked = [];
  let opened = false;
  const askForApp = (ip, app, method) => {
    asked.push(method + " " + app);
    if (app !== id || gone()) return Promise.resolve(null);
    if (method === "POST") opened = true;
    return Promise.resolve(
      method === "GET" ? JSON.stringify({ visible: opened && front() }) : "true"
    );
  };
  return { asked, askForApp };
}

async function atDeveloperMode(options, more = {}) {
  let engine;
  const tv = remote(() => engine, options);
  const apps = appsOnTv(more.apps);
  engine = createEngine(
    fakeDeps({
      sendKeys: tv.sendKeys,
      askForApp: apps.askForApp,
      sdbShell: () => Promise.reject(new Error("no")),
      ...more.deps
    })
  );
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  return { engine, calls: tv.calls, asked: apps.asked };
}

/** Keys that choose something on the TV's screen: the installer never sends them. */
const CHOOSING = /KEY_(ENTER|RETURN|HOME|POWER|EXIT)/;

test("set up opens Apps anew, opens the dialog and types the address, with no key that chooses", async () => {
  const { engine, calls, asked } = await atDeveloperMode();
  await engine.act({ type: "tv-set-up" });
  assert.deepEqual(asked.slice(0, 3), [
    "GET com.samsung.tv.store",
    "DELETE com.samsung.tv.store",
    "POST com.samsung.tv.store"
  ]);
  assert.deepEqual(calls[0].keys, ["KEY_1", "KEY_2", "KEY_3", "KEY_4", "KEY_5"]);
  assert.deepEqual(calls[0].said, ["connecting", "allow", "sending"]);
  // The token the TV gave is used for the address: no second question.
  assert.equal(calls[1].given, "11223344");
  assert.equal(
    calls[1].keys.join(" "),
    "KEY_UP KEY_UP KEY_DOWN KEY_RIGHT KEY_RIGHT KEY_RIGHT KEY_1 KEY_8 KEY_LEFT KEY_2 " +
      "KEY_LEFT KEY_0 KEY_LEFT KEY_1 KEY_9 KEY_2"
  );
  for (const call of calls) assert.doesNotMatch(call.keys.join(" "), CHOOSING);
  assert.equal(engine.state().remote, "sent");
  assert.equal(engine.state().remoteFor, "set-up");
  engine.stop();
});

test("no digit goes while Apps is not in front, and no address after Apps went away", async () => {
  // A TV that has no Apps the installer knows, but answers: it does not say what is on its screen.
  const none = await atDeveloperMode(undefined, { apps: { id: "other" } });
  await none.engine.act({ type: "tv-set-up" });
  assert.equal(none.calls.length, 0);
  assert.equal(none.engine.state().remoteStop, "old");
  assert.equal(none.engine.state().remote, null);

  // Apps is in front for the digits, then not: the dialog's keys would land elsewhere.
  let looks = 0;
  const left = await atDeveloperMode(undefined, { apps: { front: () => (looks += 1) <= 5 } });
  await left.engine.act({ type: "tv-set-up" });
  assert.equal(left.calls.length, 1);
  assert.equal(left.engine.state().remoteStop, "old");

  // Silent after the digits: said as silent, and no address goes.
  let asks = 0;
  const away = await atDeveloperMode(undefined, { apps: { gone: () => (asks += 1) >= 10 } });
  await away.engine.act({ type: "tv-set-up" });
  assert.equal(away.calls.length, 1);
  assert.equal(away.engine.state().remoteStop, "silent");

  // A TV that stops answering is said as such.
  const silent = await atDeveloperMode(undefined, {
    apps: { id: "other" },
    deps: { probeTv: () => Promise.resolve(null) }
  });
  await silent.engine.act({ type: "tv-set-up" });
  assert.equal(silent.engine.state().remoteStop, "silent");
});

/**
 * A TV remote that notes the first key of each call and cuts the first address it is given, as
 * Android cuts a phone app's connections in the background.
 */
function cutOnce(sent, onCut = () => undefined) {
  let cut = false;
  return (ip, given, keys) => {
    if (keys[0] === "KEY_UP" && !cut) {
      cut = true;
      onCut();
      return Promise.reject(Object.assign(new Error("cut"), { code: "REMOTE_CLOSED" }));
    }
    sent.push(keys[0]);
    return Promise.resolve("11223344");
  };
}

test("a press cut mid-way starts again from the TV's state, never from where it stopped", async () => {
  const sent = [];
  const back = await atDeveloperMode(undefined, { deps: { sendKeys: cutOnce(sent) } });
  await back.engine.act({ type: "tv-set-up" });
  // Apps is opened anew, and the digits go again before the address.
  assert.deepEqual(sent, ["KEY_1", "KEY_1", "KEY_UP"]);
  assert.equal(back.asked.filter((ask) => ask.startsWith("DELETE")).length, 2);
  assert.equal(back.engine.state().remote, "sent");
  back.engine.stop();

  // Cut while the TV is out of reach: said as silent. When the page is in front again, the press
  // starts again, and a TV that has the address by then gets no key.
  for (const saved of [false, true]) {
    sent.length = 0;
    const live = { ...TV };
    let reach = true;
    const away = await atDeveloperMode(undefined, {
      deps: {
        probeTv: () => Promise.resolve(reach ? live : null),
        sendKeys: cutOnce(sent, () => (reach = false))
      }
    });
    await away.engine.act({ type: "tv-set-up" });
    assert.equal(away.engine.state().remoteStop, "silent");
    reach = true;
    if (saved) live.developerIp = HERE;
    await away.engine.act({ type: "wake" });
    assert.equal(away.engine.state().remote, saved ? null : "sent");
    assert.equal(away.engine.state().remoteStop, null);
    assert.deepEqual(sent, saved ? ["KEY_1"] : ["KEY_1", "KEY_1", "KEY_UP"]);
    away.engine.stop();
  }
});

test("with Developer Mode off, the address waits for the person's On; then OK is asked", async () => {
  const live = { ...TV, developerMode: false, developerIp: "0.0.0.0" };
  const { engine, calls } = await atDeveloperMode(undefined, {
    deps: { probeTv: () => Promise.resolve(live) }
  });
  const press = engine.act({ type: "tv-set-up" });
  while (engine.state().remote !== "on") await setTimeout(20);
  assert.equal(calls.length, 1);
  assert.equal(engine.state().remoteSeen, 0);
  live.developerMode = true;
  // The press follows the TV with timers that do not hold the process open: the test holds it.
  while (engine.state().remote !== "sent") await setTimeout(20);
  await press;
  assert.equal(calls.length, 2);
  assert.match(calls[1].keys.join(" "), /^KEY_UP KEY_UP KEY_DOWN/);
  assert.equal(engine.state().remote, "sent");
  assert.equal(engine.state().remoteSeen, 1);
  live.developerIp = HERE;
  while (engine.state().remoteSeen !== 2) await setTimeout(20);
  engine.stop();
});

test("with Developer Mode on, an address the TV does not report 10 s after typing gives the steps", async () => {
  const { engine, calls } = await atDeveloperMode();
  await engine.act({ type: "tv-set-up" });
  assert.equal(engine.state().remote, "sent");
  while (engine.state().remoteStop !== "not-taken") await setTimeout(100);
  assert.equal(engine.state().remote, null);
  assert.equal(calls.length, 2);
  engine.stop();
});

test("the dialog is never taken as open: no TV answer is known to say it", async () => {
  const { dialogOpen } = require("../build/engine/remote.js");
  assert.equal(await dialogOpen(), false);
});

test("type only types, into a dialog the person opened; a refusal or silence says which", async () => {
  const { engine, calls, asked } = await atDeveloperMode();
  await engine.act({ type: "tv-type-address" });
  assert.equal(asked.length, 0);
  assert.equal(calls.length, 1);
  assert.match(calls[0].keys.join(" "), /^KEY_UP KEY_UP KEY_DOWN/);
  assert.equal(engine.state().remoteFor, "type");
  engine.stop();
  for (const [code, said] of [
    ["REMOTE_DENIED", "denied"],
    ["WS_CONNECT", "failed"],
    ["REMOTE_CLOSED", "failed"]
  ]) {
    const other = await atDeveloperMode({ code });
    await other.engine.act({ type: "tv-type-address" });
    assert.equal(other.engine.state().remote, said, code);
  }
});

test("the last step types the TV's own address, and what was typed goes with the step", async () => {
  let engine;
  const tv = remote(() => engine);
  const deps = fakeDeps({ sendKeys: tv.sendKeys, probeTv: () => Promise.resolve(TV) });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  engine = createEngine(deps);
  await engine.act({ type: "tv-type-address" });
  assert.equal(
    tv.calls[0].keys.slice(6).join(" "),
    "KEY_1 KEY_LEFT KEY_0 KEY_LEFT KEY_0 KEY_LEFT KEY_1 KEY_2 KEY_7"
  );
  assert.equal(engine.state().remote, "sent");
  await engine.act({ type: "locked" });
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().remote, null);
  engine.stop();
});

test("a press is answered at once, even while the TV is being checked, and only once", async () => {
  let engine;
  let presses = 0;
  let done;
  const deps = fakeDeps({
    // The check that runs now never ends: the TV's sdb port does not answer.
    probeTv: () => Promise.resolve(TV),
    sdbShell: () => new Promise(() => {}),
    sendKeys: () => ((presses += 1), new Promise((resolve) => (done = () => resolve("1"))))
  });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  engine = createEngine(deps);
  void engine.act({ type: "check" });
  const press = engine.act({ type: "tv-type-address" });
  assert.equal(engine.state().remote, "connecting");
  await engine.act({ type: "tv-set-up" });
  // The type press reads the TV, then sends; the second press sent nothing.
  while (presses === 0) await setTimeout(5);
  assert.equal(presses, 1);
  assert.equal(engine.state().remoteFor, "type");
  done();
  await press;
  assert.equal(engine.state().remote, "sent");
});

test("the TV is checked on while it asks the person, and a late answer does not follow the step", async () => {
  let engine;
  let deny;
  const tv = { live: { ...TV, developerIp: HERE } };
  const deps = fakeDeps({
    pollMs: 5,
    probeTv: () => Promise.resolve(tv.live),
    sdbShell: () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_CLOSED" })),
    sendKeys: () =>
      new Promise((_, reject) => {
        deny = () => reject(Object.assign(new Error("no"), { code: "REMOTE_DENIED" }));
      })
  });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  engine = createEngine(deps);
  const press = engine.act({ type: "tv-type-address" });
  // The person types the address with the remote instead.
  tv.live = { ...TV, developerIp: "127.0.0.1" };
  while (engine.state().problem?.code !== "LOCK_NOT_RESTARTED") await setTimeout(5);
  await engine.act({ type: "locked" });
  deny();
  await press;
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().remote, null);
  engine.stop();
});
