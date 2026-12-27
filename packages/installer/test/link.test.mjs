// SPDX-License-Identifier: GPL-3.0-only
// The link in the code that TizenShelf shows on the TV: it goes to that TV, and does nothing by itself.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, identityFile, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { fromPlain, markInstalled, saveIdentity } = require("../build/engine/store.js");

const HOME = { ...TV, ip: "10.0.2.31", developerIp: "10.0.2.18" };
const LINK = { type: "link", link: "tizenshelf://tv/" + HOME.ip };
const STORE = JSON.stringify({ id: "TizenShelf.App", name: "TizenShelf", version: "0.10.1" });
const NO = '{"v":1,"tv":false}';
const YES = '{"v":1,"tv":true}';

/** An installer that knows no TV yet, and what it sent to one: keys, or anything over sdb. */
function installer({ ready = null, store = STORE, ...overrides } = {}) {
  const seen = { asked: [], sent: [] };
  const deps = fakeDeps({
    probeTv: (ip) => {
      seen.asked.push(ip);
      return Promise.resolve(ip === HOME.ip ? HOME : null);
    },
    hostIpFor: () => HOME.developerIp,
    askReady: () => Promise.resolve(ready),
    askForStore: (_ip, open) => {
      if (open) seen.sent.push("open");
      return Promise.resolve(store);
    },
    sendKeys: () => (seen.sent.push("keys"), Promise.resolve(null)),
    sdbShell: (command) => (seen.sent.push(command), Promise.resolve("TESTDUID123\n")),
    ...overrides
  });
  const engine = createEngine(deps);
  const steps = [];
  engine.subscribe((state) => steps.at(-1) === state.step || steps.push(state.step));
  return { deps, engine, seen, steps };
}

test("a link to a TV that refuses its TizenShelf opens the last step at once", async () => {
  // Also where the TV's REST port does not say that it has TizenShelf.
  for (const store of [STORE, null]) {
    const { engine, seen, steps } = installer({ ready: NO, store });
    await engine.act(LINK);
    assert.equal(engine.state().step, "lock");
    assert.equal(engine.state().busy, null);
    assert.equal(engine.state().tv.ip, HOME.ip);
    assert.deepEqual(steps, ["find", "lock"], "no other page on the way");
    assert.deepEqual(seen.sent, []);
    engine.stop();
  }
});

test("a link to any other TV with TizenShelf opens its page", async () => {
  for (const ready of [YES, null]) {
    const { engine, seen } = installer({ ready });
    await engine.act(LINK);
    assert.equal(engine.state().step, "there");
    assert.equal(engine.state().refused, false);
    assert.deepEqual(seen.sent, []);
    engine.stop();
  }
});

test("a link to a TV without TizenShelf waits for the person, whatever this device could do", async () => {
  // Its certificate is here and the TV trusts this device: a choice by hand would go on to the install.
  const { deps, engine, seen } = installer({ store: null, pollMs: 5 });
  saveIdentity(deps.dir, HOME.ip, fromPlain(identityFile));
  markInstalled(deps.dir, HOME.ip);
  await engine.act(LINK);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(engine.state().step, "developer-mode");
  assert.deepEqual(seen.sent, []);
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "install");
  engine.stop();
});

test("a link to a TV that does not answer looks for the TVs", async () => {
  const { engine } = installer();
  await engine.act({ type: "link", link: "tizenshelf://tv/10.0.2.99" });
  assert.equal(engine.state().step, "find");
  assert.equal(engine.state().problem, null);
  assert.deepEqual(
    engine.state().tvs.map((tv) => tv.ip),
    [TV.ip]
  );
});

test("a bad link does nothing", async () => {
  const { engine, seen } = installer({ ready: YES });
  await engine.act(LINK);
  seen.asked.length = 0;
  const before = JSON.stringify(engine.state());
  const bad = [
    "",
    HOME.ip,
    "https://tv/10.0.2.31",
    "tizenshelf://phone/10.0.2.31",
    "tizenshelf://tv/",
    "tizenshelf://tv/8.8.8.8",
    "tizenshelf://tv/127.0.0.1",
    "tizenshelf://tv/169.254.1.1",
    "tizenshelf://tv/100.64.0.1",
    "tizenshelf://tv/172.32.0.1",
    "tizenshelf://tv/10.0.2.256",
    "tizenshelf://tv/010.0.2.31",
    "tizenshelf://tv/10.0.2",
    "tizenshelf://tv/10.0.2.31.1",
    "tizenshelf://tv/10.0.2.31:8001",
    "tizenshelf://tv/10.0.2.31/",
    "tizenshelf://tv/10.0.2.31?install=1",
    "tizenshelf://tv/10.0.2.31#x",
    "tizenshelf://tv/10.0.2.31\n",
    " tizenshelf://tv/10.0.2.31",
    "tizenshelf://tv/evil@10.0.2.31",
    "tizenshelf://tv/tv.example"
  ];
  for (const link of bad) {
    await engine.act({ type: "link", link });
    assert.equal(JSON.stringify(engine.state()), before, JSON.stringify(link));
  }
  assert.deepEqual(seen.asked, []);
  engine.stop();
});

test("a link while work runs changes nothing, during it or after it", async () => {
  let finish;
  const { engine, seen } = installer({
    store: null,
    sdbShell: () => new Promise((resolve) => (finish = resolve))
  });
  await engine.act(LINK);
  const check = engine.act({ type: "check" });
  await new Promise((resolve) => setImmediate(resolve));
  seen.asked.length = 0;
  await engine.act(LINK);
  finish("TESTDUID123\n");
  // The next question waits too: the work goes on to the sign-in.
  while (engine.state().step !== "sign-in") {
    await new Promise((resolve) => setImmediate(resolve));
    finish("");
  }
  await check;
  assert.deepEqual(
    seen.asked.filter((ip) => ip !== HOME.ip),
    []
  );
  assert.equal(engine.state().step, "sign-in");
  engine.stop();
});

test("a link on a step of an install changes nothing", async () => {
  const { deps, engine, seen } = installer({ store: null });
  await engine.act(LINK);
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "sign-in");
  const other = { type: "link", link: "tizenshelf://tv/10.0.2.99" };
  await engine.act(other);
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().tv.ip, HOME.ip);
  saveIdentity(deps.dir, HOME.ip, fromPlain(identityFile));
  await engine.act({ type: "check" });
  await engine.act({ type: "back" });
  await engine.act(other);
  assert.equal(engine.state().step, "developer-mode");
  assert.ok(!seen.asked.includes("10.0.2.99"));
  engine.stop();
});

test("a link while keys go to the TV changes nothing", async () => {
  const { engine } = installer({ ready: NO, sendKeys: () => new Promise(() => {}) });
  await engine.act(LINK);
  void engine.act({ type: "tv-type-address" });
  assert.equal(engine.state().remote, "connecting");
  await engine.act({ type: "link", link: "tizenshelf://tv/10.0.2.99" });
  assert.equal(engine.state().step, "lock");
  assert.equal(engine.state().remote, "connecting");
  engine.stop();
});

test("a link during the first search waits for its end", async () => {
  let found;
  const { engine } = installer({
    ready: NO,
    discover: () => new Promise((resolve) => (found = resolve))
  });
  const scan = engine.act({ type: "scan" });
  await engine.act(LINK);
  found([TV]);
  await scan;
  while (engine.state().step !== "lock") await new Promise((resolve) => setImmediate(resolve));
  engine.stop();
});
