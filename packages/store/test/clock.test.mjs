import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createClock } = require("../build/service/clock.js");

const H = 3600 * 1000;
const D = 24 * H;
const T = Date.parse("2026-12-10T12:00:00Z");

/** A TV: its real clock, and a monotonic clock that only the passing of time moves. */
function tv(file = path.join(tempDir("os-clock-"), "clock.json")) {
  const t = { file, real: T, mono: 0 };
  t.clock = () =>
    createClock(
      file,
      () => new Date(t.real),
      () => t.mono
    );
  // Time passes: both clocks move on (awake), or only the real one (standby).
  t.pass = (ms, { asleep = false } = {}) => {
    t.real += ms;
    if (!asleep) t.mono += ms;
  };
  return t;
}

test("a clock set back carries on from the old time, and a restart remembers it", () => {
  const t = tv();
  const clock = t.clock();
  assert.equal(clock().toISOString(), "2026-12-10T12:00:00.000Z");
  t.pass(5 * 60 * 1000);
  assert.equal(clock().toISOString(), "2026-12-10T12:05:00.000Z");
  t.real -= 7 * D;
  assert.equal(clock().toISOString(), "2026-12-10T12:05:00.000Z");
  t.pass(60 * 1000);
  assert.equal(clock().toISOString(), "2026-12-10T12:06:00.000Z");
  assert.equal(JSON.parse(readFileSync(t.file, "utf8")).at, T + 6 * 60 * 1000);
  // A new process (its monotonic clock starts again) does not go back either.
  t.mono = 0;
  assert.equal(t.clock()().toISOString(), "2026-12-10T12:06:00.000Z");
  // Small corrections (under an hour) are just the clock being adjusted.
  const small = tv();
  const clock2 = small.clock();
  clock2();
  small.real -= 10 * 60 * 1000;
  assert.equal(clock2().getTime(), T - 10 * 60 * 1000);
});

test("time set back keeps passing for the store, however long it stays set back", () => {
  // Set back a week and lived through: the store's week passes too (it passed none before).
  const week = tv();
  const clock = week.clock();
  const start = clock().getTime();
  week.real -= 7 * D;
  let previous = clock().getTime();
  for (let hour = 0; hour < 7 * 24; hour += 1) {
    week.pass(H);
    const now = clock().getTime();
    assert.equal(now - previous, H);
    previous = now;
  }
  assert.equal(previous - start, 7 * D);
  // Set back a year and sampled every six hours: never a step back.
  const year = tv();
  const yearly = year.clock();
  yearly();
  year.real -= 365 * D;
  previous = yearly().getTime();
  for (let step = 0; step < 4 * 365; step += 1) {
    year.pass(6 * H);
    const now = yearly().getTime();
    assert.ok(now >= previous);
    previous = now;
  }
  assert.equal(previous, T + 365 * D);
});

test("a TV set back a day and left in standby still counts the hours it slept", () => {
  const t = tv();
  const clock = t.clock();
  clock();
  t.real -= D;
  const before = clock().getTime();
  // In standby the monotonic clock may stand still; the real clock goes on.
  t.pass(23 * H, { asleep: true });
  assert.equal(clock().getTime() - before, 23 * H);
});

test("a restart while the clock is set back carries on where it was", () => {
  const t = tv();
  let clock = t.clock();
  const start = clock().getTime();
  t.real -= 7 * D;
  clock();
  for (let minute = 0; minute < 3 * 24 * 60; minute += 1) {
    t.pass(60 * 1000);
    clock();
  }
  t.mono = 0;
  clock = t.clock();
  for (let minute = 3 * 24 * 60; minute < 7 * 24 * 60; minute += 1) {
    t.pass(60 * 1000);
    clock();
  }
  assert.equal(clock().getTime() - start, 7 * D);
});

test("a TV that starts with no time and then gets it is not left running ahead", () => {
  const t = tv();
  t.clock()();
  // Unplugged: the TV starts at 1970 and the service runs before the network time arrives.
  t.real = 0;
  t.mono = 0;
  const clock = t.clock();
  assert.equal(clock().toISOString(), "2026-12-10T12:00:00.000Z");
  t.pass(60 * 1000);
  assert.equal(clock().toISOString(), "2026-12-10T12:01:00.000Z");
  // The network time arrives: the store's time is the real one, not decades past it.
  t.real = T + 30 * D;
  assert.equal(clock().getTime(), T + 30 * D);
  t.pass(2 * 60 * 1000);
  assert.equal(clock().getTime(), T + 30 * D + 2 * 60 * 1000);
  assert.equal(t.clock()().getTime(), T + 30 * D + 2 * 60 * 1000);
});

test("a clock an older build pushed decades ahead heals; one it saved sanely is kept", () => {
  const poisoned = tv();
  writeFileSync(poisoned.file, JSON.stringify({ max: Date.parse("2083-11-07T16:00:00Z") }));
  assert.equal(poisoned.clock()().getTime(), T);
  assert.equal(JSON.parse(readFileSync(poisoned.file, "utf8")).at, T);
  // Read before the TV has the time, an old file cannot be judged: it is dropped too.
  const early = tv();
  writeFileSync(early.file, JSON.stringify({ max: Date.parse("2083-11-07T16:00:00Z") }));
  early.real = 0;
  assert.equal(early.clock()().toISOString(), "2026-11-01T00:00:00.000Z");
  // A sane old file still stops a clock set back a week.
  const sane = tv();
  writeFileSync(sane.file, JSON.stringify({ max: T }));
  sane.real = T + 60 * 1000;
  sane.clock()();
  sane.real = T - 7 * D;
  assert.equal(sane.clock()().getTime(), T + 60 * 1000);
  // A damaged file (a time past 2100, not a number) counts as none.
  for (const at of [1e300, "x"]) {
    const damaged = tv();
    writeFileSync(damaged.file, JSON.stringify({ at, wall: at }));
    assert.equal(damaged.clock()().getTime(), T);
  }
  // A time without the real reading beside it still holds.
  const bare = tv();
  writeFileSync(bare.file, JSON.stringify({ at: T + 2 * D }));
  assert.equal(bare.clock()().getTime(), T + 2 * D);
});

test("the store's own clock reads the monotonic clock by default", () => {
  const file = path.join(tempDir("os-clock-"), "clock.json");
  const clock = createClock(file, () => new Date(T));
  assert.equal(clock().getTime(), T);
});

test("a clock whose file cannot be written keeps working and tries again later", () => {
  const t = tv();
  // A full disk: here, a folder where the temporary file goes.
  mkdirSync(t.file + ".tmp");
  const clock = t.clock();
  assert.equal(clock().getTime(), T);
  t.real -= 7 * D;
  t.pass(30 * 1000);
  assert.equal(clock().getTime(), T + 30 * 1000, "from memory");
  rmSync(t.file + ".tmp", { recursive: true });
  t.pass(30 * 1000);
  clock();
  assert.equal(JSON.parse(readFileSync(t.file, "utf8")).at, T + 60 * 1000);
});

test("a store time a real clock once pushed ahead heals against a signed timestamp", () => {
  const t = tv();
  t.real = T + 365 * D;
  t.clock()();
  // The year is corrected and the service restarts: the saved time is a year ahead.
  t.real = T;
  t.mono = 0;
  const clock = t.clock();
  assert.equal(clock().getTime(), T + 365 * D);
  // A catalog timestamp signed now expires within a day: the store's time comes back.
  clock.heal(T + 20 * H);
  assert.equal(clock().getTime(), T);
  assert.equal(JSON.parse(readFileSync(t.file, "utf8")).at, T);
  // A real clock set back that still passes the expiry check cannot take the time back with it.
  t.real -= 3 * D;
  clock.heal(T + 20 * H);
  assert.equal(clock().getTime(), T);
  // Nor below a day before that expiry, when the real clock is further behind.
  const far = tv();
  far.real = T + 365 * D;
  far.clock()();
  far.real = T - 5 * D;
  const behind = far.clock();
  behind.heal(T + 20 * H);
  assert.equal(behind().getTime(), T - 4 * H);
});

test("a signed timestamp replayed again and again takes the store's time back once", () => {
  // The real clock set back three days, and the network serving one valid timestamp at every
  // sync: each sync took the store's time back two days, so it stayed in a two-day band.
  const t = tv();
  let clock = t.clock();
  clock();
  t.real -= 3 * D;
  const until = T + 20 * H;
  clock.heal(until);
  const start = clock().getTime();
  for (let sync = 0; sync < 8; sync += 1) {
    t.pass(6 * H);
    clock();
    clock.heal(until);
    if (sync === 3) {
      // And across a restart.
      t.mono = 0;
      clock = t.clock();
    }
  }
  assert.equal(clock().getTime() - start, 48 * H);
  // A later timestamp may bring it back, once.
  clock.heal(until + 2 * H);
  assert.equal(clock().getTime(), T - 2 * H);
  assert.equal(JSON.parse(readFileSync(t.file, "utf8")).healed, until + 2 * H);
  t.pass(3 * D);
  clock.heal(until + 2 * H);
  assert.equal(clock().getTime(), T - 2 * H + 3 * D);
});

test("a first start with no time and no saved time begins at the store's earliest date", () => {
  // Not 1970: every time stamped before the network time arrives is at least this, so windows
  // started then end early once the real time is known, never late.
  const t = tv();
  t.real = 5000;
  const clock = t.clock();
  assert.equal(clock().toISOString(), "2026-11-01T00:00:00.000Z");
  t.pass(60 * 1000);
  assert.equal(clock().toISOString(), "2026-11-01T00:01:00.000Z");
  t.real = T;
  assert.equal(clock().getTime(), T);
});
