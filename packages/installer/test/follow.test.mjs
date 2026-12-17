// SPDX-License-Identifier: GPL-3.0-only
// How soon the screen follows a change made on the TV, on a fake clock: the background check alone.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import { fakeDeps, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine, POLL_MS } = require("../build/engine/index.js");
const { save } = require("../build/engine/store.js");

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
 * The longest time from a change on the TV to the screen, over changes made at each moment of the
 * first `spanMs` (every phase of the check's waits). `tv.change` is called at that moment.
 */
async function worstDelay(make, spanMs, reached) {
  let worst = 0;
  for (let at = 0; at <= spanMs; at += 500) {
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-01T10:00:00Z") });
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
    sdbShell: () => later(ANSWER_MS, tv.sdb())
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

test("127.0.0.1 entered on the TV shows within 4 s", async () => {
  const worst = await worstDelay(
    () => {
      const tv = {
        live: { ...TV, developerIp: HERE },
        sdb: () => "TESTDUID123\n",
        change() {
          tv.live = { ...TV, developerIp: "127.0.0.1" };
        }
      };
      return { engine: atLock(tv), tv };
    },
    30_000,
    (state) => state.problem?.code === "LOCK_NOT_RESTARTED"
  );
  assert.ok(worst <= LIMIT_MS, "worst " + worst + " ms");
});

test("the TV back from its restart with 127.0.0.1 shows as done within 4 s", async () => {
  const worst = await worstDelay(
    () => {
      // The restart: the TV is gone for 30 s, then answers with the new address and refuses sdb.
      const tv = {
        live: { ...TV, developerIp: "127.0.0.1" },
        silent: true,
        sdb: () => refused("SDB_CLOSED"),
        change() {
          tv.silent = false;
        }
      };
      return { engine: atLock(tv), tv };
    },
    30_000,
    (state) => state.step === "done"
  );
  assert.ok(worst <= LIMIT_MS, "worst " + worst + " ms");
});
