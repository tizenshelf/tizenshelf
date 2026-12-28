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
const { typedBy } = require("../build/engine/remote.js");

const HERE = "192.0.2.18";

/**
 * A TV remote that gives `token`, or fails with `code`; it asks the person when it gets no token,
 * and notes each call and what the state said meanwhile.
 */
function remote(engine, { token = "11223344", code = null } = {}) {
  const calls = [];
  const sendKeys = async (ip, given, keys, onStep, onKey, before) => {
    const said = [engine().state().remote];
    for (const step of [...(given ? [] : ["allow"]), ...(code ? [] : ["sending"])]) {
      onStep(step);
      said.push(engine().state().remote);
    }
    if (!code) await before(token);
    if (!code) keys.forEach((key, index) => onKey(index));
    calls.push({ ip, given, keys, said });
    if (code) throw Object.assign(new Error(code), { code });
    return token;
  };
  return { calls, sendKeys };
}

async function atDeveloperMode(options, more = {}) {
  let engine;
  const tv = remote(() => engine, options);
  engine = createEngine(
    fakeDeps({
      sendKeys: tv.sendKeys,
      sdbShell: () => Promise.reject(new Error("no")),
      ...more.deps
    })
  );
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  return { engine, calls: tv.calls };
}

const DIGITS = ["KEY_1", "KEY_2", "KEY_3", "KEY_4", "KEY_5"];

test("open sends the digits and Enter; yes types the address; no shows the remote's way", async () => {
  const { engine, calls } = await atDeveloperMode();
  await engine.act({ type: "tv-set-up" });
  assert.deepEqual(calls[0].keys, [...DIGITS, "KEY_ENTER"]);
  assert.deepEqual(calls[0].said, ["connecting", "allow", "sending"]);
  // The TV says nothing of its dialog: the person is asked.
  assert.equal(engine.state().remote, "on");
  await engine.act({ type: "tv-no-dialog" });
  assert.equal(engine.state().remote, "no-dialog");
  await engine.act({ type: "tv-type-address" });
  // The token the TV gave is used for the address: no second question.
  assert.equal(calls[1].given, "11223344");
  assert.equal(
    calls[1].keys.join(" "),
    "KEY_UP KEY_UP KEY_ENTER KEY_DOWN KEY_LEFT KEY_LEFT KEY_LEFT KEY_LEFT " +
      "KEY_1 KEY_9 KEY_2 KEY_RIGHT KEY_0 KEY_RIGHT KEY_2 KEY_RIGHT KEY_1 KEY_8"
  );
  assert.equal(engine.state().remote, "sent");
  assert.equal(engine.state().remoteFor, "type");
  // The drawing follows the keys that went: each part in its box, the focus on the last one.
  assert.deepEqual(engine.state().typed, { focus: 3, parts: ["192", "0", "2", "18"] });
  engine.stop();
});

/** A TV whose REST port says which app is in front; null: it is silent. */
function front(app) {
  const tv = { app, asked: 0 };
  tv.askForApp = (_ip, id) => {
    tv.asked += 1;
    return Promise.resolve(tv.app && JSON.stringify({ id, visible: id === tv.app }));
  };
  return tv;
}
const APPS = "com.samsung.tv.store";

test("no key goes into another app than Apps", async () => {
  const tv = front("TizenShelf.App");
  const { engine, calls } = await atDeveloperMode(undefined, { deps: { askForApp: tv.askForApp } });
  await engine.act({ type: "tv-set-up" });
  assert.equal(calls.length, 0);
  assert.equal(engine.state().remote, "elsewhere");
  // The digits were missed, and Enter opened the app under the focus: the address does not go there.
  for (const app of ["TizenShelf.App", "org.tizen.browser"]) {
    tv.app = APPS;
    await engine.act({ type: "tv-set-up" });
    assert.equal(engine.state().remote, "on");
    const sent = calls.length;
    tv.app = app;
    await engine.act({ type: "tv-type-address" });
    assert.equal(calls.length, sent, app);
    assert.equal(engine.state().remote, "elsewhere");
    // Back to the page that says to open Apps, with nothing typed.
    assert.equal(engine.state().remoteFor, "set-up");
    assert.equal(engine.state().typed, null);
  }
  tv.app = "org.volt.apps";
  await engine.act({ type: "tv-type-address" });
  assert.equal(engine.state().remote, "sent");
  // The TV asked the person once, before the first look at its apps.
  assert.equal(calls[0].given, "11223344");
  engine.stop();
});

test("a TV that named the app in front and is silent gets no key; one that never did does", async () => {
  const tv = front(APPS);
  const { engine, calls } = await atDeveloperMode(undefined, { deps: { askForApp: tv.askForApp } });
  await engine.act({ type: "tv-set-up" });
  tv.app = null;
  tv.asked = 0;
  await engine.act({ type: "tv-type-address" });
  assert.equal(calls.length, 1);
  assert.equal(engine.state().remote, "failed");
  assert.equal(tv.asked, 15, "asked again, and not without end");
  engine.stop();

  const quiet = front(null);
  const other = await atDeveloperMode(undefined, { deps: { askForApp: quiet.askForApp } });
  await other.engine.act({ type: "tv-set-up" });
  assert.equal(other.engine.state().remote, "on");
  other.engine.stop();
});

test("the typing is drawn from the keys that went, one key at a time", () => {
  const keys = [
    "KEY_UP",
    "KEY_UP",
    "KEY_ENTER",
    "KEY_DOWN",
    "KEY_LEFT",
    "KEY_1",
    "KEY_0",
    "KEY_RIGHT",
    "KEY_7"
  ];
  assert.deepEqual(typedBy(keys.slice(0, 3)), { focus: -1, parts: ["", "", "", ""] });
  assert.deepEqual(typedBy(keys.slice(0, 6)), { focus: 0, parts: ["1", "", "", ""] });
  assert.deepEqual(typedBy(keys), { focus: 1, parts: ["10", "7", "", ""] });
});

test("a TV of 2018 or 2019 gets the digits without Enter: its dialog opens with OK in focus", async () => {
  const { engine, calls } = await atDeveloperMode(undefined, {
    deps: { discover: () => Promise.resolve([{ ...TV, year: 2019 }]) }
  });
  await engine.act({ type: "tv-set-up" });
  assert.deepEqual(calls[0].keys, DIGITS);
  engine.stop();
});

test("no only counts as an answer to the open press", async () => {
  const { engine } = await atDeveloperMode();
  await engine.act({ type: "tv-no-dialog" });
  assert.equal(engine.state().remote, null);
  engine.stop();
});

/**
 * A TV remote that notes the first key of each call and cuts the first keys it is given, as
 * Android cuts a phone app's connections in the background.
 */
function cutOnce(sent, onCut = () => undefined) {
  let cut = false;
  return (ip, given, keys) => {
    if (!cut) {
      cut = true;
      onCut();
      return Promise.reject(Object.assign(new Error("cut"), { code: "REMOTE_CLOSED" }));
    }
    sent.push(keys[0]);
    return Promise.resolve("11223344");
  };
}

test("a press cut mid-way goes again whole, at once or when the page is back", async () => {
  const sent = [];
  const back = await atDeveloperMode(undefined, { deps: { sendKeys: cutOnce(sent) } });
  await back.engine.act({ type: "tv-type-address" });
  assert.deepEqual(sent, ["KEY_UP"]);
  assert.equal(back.engine.state().remote, "sent");
  back.engine.stop();

  // Cut while the TV is out of reach: nothing more goes until the page is in front again.
  sent.length = 0;
  let reach = true;
  const away = await atDeveloperMode(undefined, {
    deps: {
      probeTv: () => Promise.resolve(reach ? TV : null),
      sendKeys: cutOnce(sent, () => (reach = false))
    }
  });
  await away.engine.act({ type: "tv-set-up" });
  assert.equal(away.engine.state().remoteStop, "silent");
  assert.deepEqual(sent, []);
  reach = true;
  await away.engine.act({ type: "wake" });
  assert.equal(away.engine.state().remote, "on");
  assert.equal(away.engine.state().remoteStop, null);
  assert.deepEqual(sent, ["KEY_1"]);
  away.engine.stop();
});

test("a refusal or silence says which", async () => {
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
    tv.calls[0].keys.slice(8).join(" "),
    "KEY_1 KEY_2 KEY_7 KEY_RIGHT KEY_0 KEY_RIGHT KEY_0 KEY_RIGHT KEY_1"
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
    askReady: () =>
      Promise.resolve(tv.live.developerIp === "127.0.0.1" ? '{"v":1,"tv":true}' : null),
    sdbShell: () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_CLOSED" })),
    sendKeys: () =>
      new Promise((_, reject) => {
        deny = () => reject(Object.assign(new Error("no"), { code: "REMOTE_DENIED" }));
      })
  });
  save(deps.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  engine = createEngine(deps);
  const press = engine.act({ type: "tv-type-address" });
  // The person types the address with the remote instead, and the TV restarts with it.
  while (engine.state().tv?.developerIp !== HERE) await setTimeout(5);
  tv.live = { ...TV, developerIp: "127.0.0.1" };
  while (engine.state().step !== "done") await setTimeout(5);
  deny();
  await press;
  assert.equal(engine.state().step, "done");
  assert.equal(engine.state().remote, null);
  engine.stop();
});
