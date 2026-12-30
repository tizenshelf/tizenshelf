// SPDX-License-Identifier: GPL-3.0-only
// How soon the screen follows a change made on the TV, on a fake clock: the background check alone.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import { authorCsr, fakeDeps, identityFile, LISTED, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine, POLL_MS } = require("../build/engine/index.js");
const {
  fromPlain,
  installedHere,
  loadIdentity,
  markInstalled,
  save,
  saveIdentity
} = require("../build/engine/store.js");

const HERE = "192.0.2.18";
// A TV on the LAN answers its REST port and refuses sdb in about this long; a silent one costs
// the REST probe's whole wait.
const ANSWER_MS = 30;
const SILENT_MS = 2000;
const TICK_MS = 25;
const LIMIT_MS = 4000;

const later = (ms, value) =>
  new Promise((resolve, reject) =>
    setTimeout(() => (value instanceof Error ? reject(value) : resolve(value)), ms)
  );
const refused = (code) => Object.assign(new Error(code), { code });

/** Runs the fake clock until `done` holds; returns the time that took, or Infinity. */
async function runUntil(done, maxMs) {
  for (let spent = 0; spent <= maxMs; spent += TICK_MS) {
    if (done()) return spent;
    mock.timers.tick(TICK_MS);
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  }
  return Infinity;
}

/**
 * The longest time from a change on the TV to the screen, over changes made at each moment from
 * `fromMs` to `toMs` (every phase of the check's waits). `tv.change` is called at that moment.
 */
async function worstDelay(make, fromMs, toMs, reached) {
  let worst = 0;
  for (let at = fromMs; at <= toMs; at += 500) {
    mock.timers.enable({
      apis: ["setTimeout", "Date"],
      now: Date.parse("2026-12-01T10:00:00Z")
    });
    try {
      const { engine, tv } = make();
      await runUntil(() => false, at);
      tv.change();
      const delay = await runUntil(() => reached(engine.state()), 60_000);
      engine.stop();
      worst = Math.max(worst, delay);
    } finally {
      mock.timers.reset();
    }
  }
  return worst;
}

function deps(tv) {
  return fakeDeps({
    pollMs: POLL_MS,
    now: () => new Date(Date.now()),
    probeTv: () => (tv.silent ? later(SILENT_MS, null) : later(ANSWER_MS, tv.live)),
    // TizenShelf on the TV: a connection to a TV that is off waits for its whole time.
    askReady: (_ip, timeoutMs) =>
      tv.silent ? later(timeoutMs, null) : later(ANSWER_MS, tv.ready ?? null),
    sdbShell: (command) => later(ANSWER_MS, tv.sdb(command))
  });
}

test("Developer Mode set on the TV shows within 4 s", async () => {
  const worst = await worstDelay(
    () => {
      const tv = {
        live: { ...TV, developerIp: "192.0.2.77" },
        sdb: () => refused("SDB_UNREACHABLE"),
        change() {
          tv.live = { ...TV, developerIp: HERE };
          tv.sdb = () => "TESTDUID123\n";
        }
      };
      const engine = createEngine(deps(tv));
      engine.act({ type: "scan" }).then(() => engine.act({ type: "choose", ip: TV.ip }));
      return { engine, tv };
    },
    0,
    30_000,
    (state) => state.step === "sign-in"
  );
  assert.ok(worst <= LIMIT_MS, "worst " + worst + " ms");
});

function atLock(tv) {
  const d = deps(tv);
  save(d.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
  return createEngine(d);
}

test("the TV back from its restart with 127.0.0.1 shows as done within 4 s", async () => {
  const worst = await worstDelay(
    () => {
      // The TV has the address and refuses this device already; it is gone from 5 s to the change.
      const tv = {
        live: { ...TV, developerIp: "127.0.0.1" },
        sdb: () => refused("SDB_CLOSED"),
        change() {
          tv.silent = false;
          tv.ready = '{"v":1,"tv":true}';
        }
      };
      setTimeout(() => (tv.silent = true), 5000);
      return { engine: atLock(tv), tv };
    },
    35_000,
    40_000,
    (state) => state.step === "done"
  );
  assert.ok(worst <= LIMIT_MS, "worst " + worst + " ms");
});

/**
 * The TV has this device's address from the start and trusts it after `trustMs` (never when
 * null); returns whether a restart was asked for before the step ended, and the state then.
 */
async function restartAsked(trustMs, runMs) {
  mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: Date.parse("2026-12-01T10:00:00Z")
  });
  try {
    const start = Date.now();
    const engine = createEngine(
      deps({
        live: { ...TV, developerIp: HERE },
        sdb: () =>
          trustMs !== null && Date.now() - start >= trustMs
            ? "TESTDUID123\n"
            : refused("SDB_UNREACHABLE")
      })
    );
    let asked = false;
    engine.act({ type: "scan" }).then(() => engine.act({ type: "choose", ip: TV.ip }));
    await runUntil(() => {
      const state = engine.state();
      if (state.problem?.code === "TV_NOT_RESTARTED") asked = true;
      return state.step === "sign-in";
    }, runMs);
    const state = engine.state();
    engine.stop();
    return { asked, state };
  } finally {
    mock.timers.reset();
  }
}

test("a TV that trusts the address at once is never asked to restart", async () => {
  const { asked, state } = await restartAsked(2000, 15_000);
  assert.equal(state.step, "sign-in");
  assert.equal(asked, false);
});

/** An engine on the Developer Mode step with the fake clock running; `over` replaces what the TV answers. */
async function onDeveloperMode(over, runMs = 0) {
  mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: Date.parse("2026-12-01T10:00:00Z")
  });
  const engine = createEngine(
    fakeDeps({ pollMs: POLL_MS, now: () => new Date(Date.now()), ...over })
  );
  engine.act({ type: "scan" }).then(() => engine.act({ type: "choose", ip: TV.ip }));
  // The check that the choice starts has answered.
  await runUntil(() => engine.state().step === "developer-mode" && !engine.state().busy, 9000);
  await runUntil(() => false, runMs);
  return engine;
}

test("a TV that is gone is shown in 4 s, not after the sdb try ends", async () => {
  try {
    const engine = await onDeveloperMode({
      probeTv: () => later(SILENT_MS, null),
      sdbShell: () => later(4000, refused("SDB_TIMEOUT"))
    });
    const spent = await runUntil(() => engine.state().problem?.code === "TV_SILENT", 9000);
    engine.stop();
    assert.ok(spent <= LIMIT_MS, "shown after " + spent + " ms");
  } finally {
    mock.timers.reset();
  }
});

test("a TV that comes back while the network is searched for it shows within 4 s", async () => {
  const worst = await worstDelay(
    () => {
      const tv = {
        live: { ...TV, id: "uuid:real-tv-1", developerIp: HERE },
        sdb: () => refused("SDB_TIMEOUT"),
        change() {
          tv.silent = false;
          tv.sdb = () => "TESTDUID123\n";
        }
      };
      setTimeout(() => (tv.silent = true), 5000);
      // a phone asks a whole network in about this time
      const found = [{ ...TV, id: "uuid:real-tv-1" }];
      let searches = 0;
      const discover = () => later(searches++ ? 7000 : 0, found);
      const engine = createEngine({ ...deps(tv), discover });
      engine.act({ type: "scan" }).then(() => engine.act({ type: "choose", ip: TV.ip }));
      return { engine, tv };
    },
    35_000,
    60_000,
    (state) => state.step === "sign-in"
  );
  assert.ok(worst <= LIMIT_MS, "worst " + worst + " ms");
});

test("a TV that comes back at a new address is followed", async () => {
  const MOVED = { ...TV, id: "uuid:real-tv-1", ip: "192.0.2.77" };
  let found = [{ ...TV, id: "uuid:real-tv-1" }];
  try {
    const engine = await onDeveloperMode({
      discover: () => later(ANSWER_MS, found),
      probeTv: (ip) => (ip === MOVED.ip ? later(ANSWER_MS, MOVED) : later(SILENT_MS, null)),
      sdbShell: (_, { host }) =>
        later(ANSWER_MS, host === MOVED.ip ? "TESTDUID123\n" : refused("SDB_TIMEOUT"))
    });
    // The first search listed only the old address; now the search finds the TV at another one.
    found = [MOVED];
    const spent = await runUntil(() => engine.state().step === "sign-in", 60_000);
    assert.equal(engine.state().tv.ip, MOVED.ip);
    engine.stop();
    assert.ok(spent <= 45_000, "followed after " + spent + " ms");
  } finally {
    mock.timers.reset();
  }
});

test("a second TV of the same model that the search already listed is never taken for it", async () => {
  const NEIGHBOUR = { ...TV, ip: "192.0.2.77" };
  try {
    const engine = await onDeveloperMode({
      discover: () => later(ANSWER_MS, [TV, NEIGHBOUR]),
      probeTv: (ip) => (ip === NEIGHBOUR.ip ? later(ANSWER_MS, NEIGHBOUR) : later(SILENT_MS, null)),
      sdbShell: () => later(ANSWER_MS, refused("SDB_TIMEOUT"))
    });
    await runUntil(() => false, 120_000);
    assert.equal(engine.state().tv.ip, TV.ip);
    engine.stop();
  } finally {
    mock.timers.reset();
  }
});

test("a page that comes back to the front checks the TV at once", async () => {
  let asked = 0;
  try {
    const engine = await onDeveloperMode({
      pollMs: 60_000,
      probeTv: () => (asked++, later(ANSWER_MS, TV)),
      sdbShell: () => later(ANSWER_MS, refused("SDB_CLOSED"))
    });
    const before = asked;
    engine.act({ type: "wake" });
    await runUntil(() => asked > before, 1000);
    engine.stop();
    assert.ok(asked > before, "no check after the wake");
  } finally {
    mock.timers.reset();
  }
});

test("off the network, the last step says so instead of that the TV is silent", async () => {
  mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: Date.parse("2026-12-01T10:00:00Z")
  });
  try {
    const d = deps({
      live: null,
      silent: true,
      sdb: () => refused("SDB_TIMEOUT")
    });
    d.hostIpFor = () => null;
    save(d.dir, { step: "lock", tv: TV, hostIp: HERE, duid: "TESTDUID123" });
    const engine = createEngine(d);
    const spent = await runUntil(() => engine.state().problem?.code === "NO_HOST_IP", 9000);
    engine.stop();
    assert.ok(spent <= LIMIT_MS, "shown after " + spent + " ms");
  } finally {
    mock.timers.reset();
  }
});

/** A TV with an id, lost at its address; `after` is what a later search finds, `duid` what the new one says over sdb. */
async function lostThenFound(after, duid, saved = {}, prepare = () => {}) {
  const OLD = { ...TV, id: "uuid:real-tv-1" };
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-01T10:00:00Z") });
  const d = fakeDeps({
    pollMs: POLL_MS,
    now: () => new Date(Date.now()),
    discover: () => later(ANSWER_MS, after),
    probeTv: (ip) => (ip === OLD.ip ? later(SILENT_MS, null) : later(ANSWER_MS, after[0])),
    sdbShell: (_, { host }) =>
      host === OLD.ip ? later(ANSWER_MS, refused("SDB_TIMEOUT")) : later(ANSWER_MS, duid)
  });
  save(d.dir, { step: "developer-mode", tv: OLD, hostIp: HERE, ...saved });
  prepare(d.dir);
  const engine = createEngine(d);
  await runUntil(() => false, 120_000);
  const { tv, step } = engine.state();
  engine.stop();
  mock.timers.reset();
  return prepare.length ? { step, dir: d.dir } : tv.ip;
}

test("a device with the same name and model but another id is not taken for the TV", async () => {
  const impostor = { ...TV, id: "uuid:someone-else", ip: "192.0.2.77" };
  assert.equal(await lostThenFound([impostor], "TESTDUID123\n"), TV.ip);
});

test("a TV that gives no id is never followed", async () => {
  assert.equal(await lostThenFound([{ ...TV, ip: "192.0.2.77" }], "TESTDUID123\n"), TV.ip);
});

test("the same id at a new address is taken, with the same duid", async () => {
  const moved = { ...TV, id: "uuid:real-tv-1", ip: "192.0.2.77" };
  assert.equal(await lostThenFound([moved], "TESTDUID123\n", { duid: "TESTDUID123" }), moved.ip);
});

test("a TV at a new address keeps its certificate, and nothing of the TV that was there", async () => {
  const moved = { ...TV, id: "uuid:real-tv-1", ip: "192.0.2.77" };
  const { step, dir } = await lostThenFound([moved], "TESTDUID123\n", {}, (root) => {
    saveIdentity(root, TV.ip, fromPlain(identityFile));
    const other = { ...identityFile, author: { ...identityFile.author, key: "OTHER" } };
    saveIdentity(root, moved.ip, fromPlain(other));
    markInstalled(root, moved.ip);
  });
  assert.equal(step, "install", "no second sign-in");
  assert.equal(loadIdentity(dir, moved.ip).author.keyPem, identityFile.author.key);
  assert.equal(installedHere(dir, moved.ip), false);
  assert.ok(loadIdentity(dir, TV.ip) === null, "no key stays behind");
});

test("the same id with another Wi-Fi address is not taken", async () => {
  const OLD = { wifiMac: "aa:bb:cc:dd:ee:01" };
  const moved = { ...TV, id: "uuid:real-tv-1", wifiMac: "aa:bb:cc:dd:ee:02", ip: "192.0.2.77" };
  assert.equal(
    await lostThenFound([moved], "TESTDUID123\n", { tv: { ...TV, id: "uuid:real-tv-1", ...OLD } }),
    TV.ip
  );
});

test("a TV with the right id but another duid is refused", async () => {
  const moved = { ...TV, id: "uuid:real-tv-1", ip: "192.0.2.77" };
  assert.equal(await lostThenFound([moved], "OTHERDUID999\n", { duid: "TESTDUID123" }), TV.ip);
});

test("nothing seen of the last TV is held against the next one", async () => {
  const first = { ...TV, id: "uuid:first-tv", ip: "192.0.2.5", developerMode: false };
  const second = { ...TV, id: "uuid:second-tv", ip: "192.0.2.6", developerIp: "192.0.2.99" };
  const moved = { ...second, ip: "192.0.2.77" };
  let clock = Date.parse("2026-12-01T10:00:00Z");
  let lan = [first, second];
  const d = fakeDeps({
    now: () => new Date(clock),
    discover: () => Promise.resolve(lan),
    probeTv: (ip) => Promise.resolve(lan.find((tv) => tv.ip === ip) ?? null),
    sdbShell: (_command, { host }) =>
      host === second.ip
        ? Promise.reject(Object.assign(new Error("closed"), { code: "SDB_CLOSED" }))
        : Promise.resolve(host === first.ip ? "FIRSTDUID01\n" : "SECONDDUID1\n")
  });
  const engine = createEngine(d);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: first.ip });
  assert.equal(engine.state().duid, "FIRSTDUID01");
  while (engine.state().step !== "find") await engine.act({ type: "back" });
  await engine.act({ type: "choose", ip: second.ip });
  assert.equal(engine.state().duid, null);
  assert.equal(engine.state().problem, null, "another TV's answer is not a restart of this one");
  lan = [moved];
  await engine.act({ type: "check" });
  clock += 40_000;
  await engine.act({ type: "check" });
  assert.equal(engine.state().tv.ip, moved.ip);
  engine.stop();
});

/**
 * A renewal on a Tizen 9 TV, which trusts this device from the OK on: the background check asks its
 * TizenShelf, which gives `tv.csr`, for the certificate request. Runs until a page asks the person.
 */
async function renew(tv) {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-01T10:00:00Z") });
  tv.live = { ...TV, developerIp: "127.0.0.1" };
  tv.sdb = (command) => {
    if (tv.silent) return refused("SDB_UNREACHABLE");
    return command === "0 vd_applist" ? LISTED : "TESTDUID123\n";
  };
  tv.asked = 0;
  const d = {
    ...deps(tv),
    allowHost: () => true,
    csrWaitMs: undefined,
    packageCommand: () => {
      tv.asked += 1;
      tv.onAsk?.();
      return Promise.resolve({ ok: !tv.silent, code: null, line: "" });
    },
    serveHandoff: () =>
      Promise.resolve({ port: 1, csr: tv.csr ?? new Promise(() => {}), close: async () => {} })
  };
  save(d.dir, { step: "developer-mode", tv: TV, hostIp: HERE, repair: "renew" });
  const engine = createEngine(d);
  try {
    await runUntil(() => engine.state().step !== "developer-mode", 120_000);
    return engine.state().step;
  } finally {
    engine.stop();
    mock.timers.reset();
  }
}

test("a TV that restarts while its TizenShelf is asked for a renewal is asked again", async () => {
  // Off as it is asked; off when the wait for the answer ends; and back before that.
  for (const [offAt, onAt] of [
    [0, 40_000],
    [100, 40_000],
    [100, 10_000]
  ]) {
    const tv = {};
    tv.onAsk = () => {
      tv.onAsk = null;
      if (offAt === 0) tv.silent = true;
      else setTimeout(() => (tv.silent = true), offAt);
      setTimeout(() => {
        tv.silent = false;
        tv.live = { ...TV, developerIp: HERE };
        tv.csr = Promise.resolve(authorCsr());
      }, onAt);
    };
    assert.equal(await renew(tv), "sign-in", "off from " + offAt + " to " + onAt + " ms");
    assert.equal(tv.asked, 2);
  }
});

test("a TizenShelf that gives no renewal is asked once, also by the background check", async () => {
  const tv = {};
  assert.equal(await renew(tv), "warning");
  assert.equal(tv.asked, 1);
});
