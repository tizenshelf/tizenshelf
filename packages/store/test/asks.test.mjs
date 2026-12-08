import assert from "node:assert/strict";
import { symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createAsks } = require("../build/service/asks.js");

const HOUR = 3600000;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;
const START = Date.UTC(2026, 11, 8, 12);
const URGENT = { version: "v1.5.6", reason: "Fixes a hole." };

function offer(version = "v1.5.6", more = {}) {
  return {
    id: "nuvio",
    source: { type: "github-release", tag: version },
    rollout: { approvedBy: "human", mergedAt: "" },
    ...more
  };
}

// The asks over a TV whose clock (`now`) may be anything; `truth` is the real time, by which the
// catalog is signed anew each day; the store refreshes it whenever its clock lets it.
function setup(entry = offer()) {
  const dir = tempDir("os-asks-");
  const tv = { entry, truth: START, off: 0, usable: null, dir };
  const clock = () => tv.truth + tv.off;
  let until = 0;
  const signed = () => {
    const expiry = tv.truth - (tv.truth % DAY) + DAY;
    // a clock past the expiry takes no new catalog; one before it takes any
    if (clock() < expiry) until = expiry;
  };
  const start = () =>
    createAsks({
      file: path.join(dir, "asks.json"),
      noticeFile: path.join(dir, "updates.json"),
      catalog: {
        entry: () => tv.entry,
        usable: () => tv.usable ?? clock() < until + 2 * DAY
      },
      now: () => new Date(clock()),
      signedUntil: () => (signed(), until)
    });
  tv.record = { entryId: "nuvio", packageId: "TsNuvio123", policy: "ask" };
  // every look is the service's after a restart
  tv.ask = () => {
    signed();
    return start().ask(tv.record, tv.entry);
  };
  tv.start = start;
  return tv;
}

test("a version is asked about once; the next one anew; one updated by hand never", () => {
  const tv = setup();
  assert.deepEqual(tv.ask(), {});
  tv.start().asked("nuvio");
  assert.equal(tv.ask(), null);
  assert.equal(tv.start().wasAsked(tv.record, "1.5.6"), true);
  tv.entry = offer("v1.5.7");
  assert.deepEqual(tv.ask(), {});
  tv.record.policy = "manual";
  assert.equal(tv.ask(), null);
  tv.record.policy = "auto";
  assert.deepEqual(tv.ask(), {});
  tv.usable = false;
  assert.equal(tv.ask(), null);
  // an app the catalog lost
  tv.entry = null;
  tv.start().asked("nuvio");
});

test("a version the app asked about itself is not asked about again; junk there is ignored", () => {
  const tv = setup();
  const file = path.join(tv.dir, "asked-TsNuvio123.json");
  for (const junk of [
    "",
    "null",
    "[]",
    "{}",
    "not json",
    '{"version":5}',
    '{"version":"v1.5.5"}'
  ]) {
    writeFileSync(file, junk);
    assert.deepEqual(tv.ask(), {}, junk);
  }
  writeFileSync(file, '{"version":"v1.5.6"}' + " ".repeat(2000));
  assert.deepEqual(tv.ask(), {});
  writeFileSync(file, '{"version":"v1.5.6"}');
  assert.equal(tv.ask(), null);
  symlinkSync(file, path.join(tv.dir, "asked-TsOther123.json"));
  tv.record.packageId = "TsOther123";
  assert.deepEqual(tv.ask(), {});
  // never for an urgent one
  tv.record.packageId = "TsNuvio123";
  tv.entry = offer("v1.5.6", { urgent: URGENT });
  assert.deepEqual(tv.ask(), { why: "Fixes a hole." });
});

test("an urgent version is asked about at each opening, whatever the app is set to", () => {
  const tv = setup(offer("v1.5.6", { urgent: URGENT }));
  tv.record.policy = "manual";
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(tv.ask(), { why: "Fixes a hole." });
    tv.start().asked("nuvio");
  }
  // only with a person's approval, and only for the version it names
  tv.record.policy = "ask";
  tv.entry = offer("v1.5.6", { urgent: URGENT, rollout: { approvedBy: "auto", mergedAt: "" } });
  assert.equal(tv.ask(), null);
  tv.entry = offer("v1.5.7", { urgent: URGENT });
  assert.deepEqual(tv.ask(), {});
});

test("an urgent version that fails is asked about again the next day, also after a power cut", () => {
  const tv = setup(offer("v1.5.6", { urgent: URGENT }));
  for (let tries = 0; tries < 3; tries += 1) {
    assert.deepEqual(tv.ask(), { why: "Fixes a hole." });
    tv.start().trying("nuvio"); // and nothing more is heard of it
    for (const wait of [0, HOUR, 22 * HOUR]) {
      tv.truth += wait;
      assert.equal(tv.ask(), null);
    }
    tv.truth += HOUR;
  }
  // a new version has not failed yet
  tv.start().trying("nuvio");
  tv.entry = offer("v1.5.7", { urgent: { ...URGENT, version: "1.5.7" } });
  assert.deepEqual(tv.ask(), { why: "Fixes a hole." });
});

// Opens the store every hour; each card is answered "now", and the update fails. Returns the hours
// (real ones) between the tries.
function tries(tv, hours, clockAt) {
  const at = [];
  for (let hour = 0; hour < hours; hour += 1) {
    tv.off = clockAt(hour);
    if (tv.ask()) {
      at.push(hour);
      tv.start().trying("nuvio");
    }
    tv.truth += HOUR;
  }
  return at.map((hour, i) => hour - (at[i - 1] ?? hour)).slice(1);
}

test("a clock wrong by years keeps the day's pause, and does not stop the asking for good", () => {
  const clocks = {
    "years behind": () => -12 * YEAR,
    "behind, then right": (hour) => (hour < 30 ? -12 * YEAR : 0),
    "right, then behind": (hour) => (hour < 30 ? 0 : -12 * YEAR),
    "ahead, then right": (hour) => (hour < 30 ? 12 * YEAR : 0),
    "right, ahead, right": (hour) => (hour > 30 && hour < 60 ? 12 * YEAR : 0),
    "behind at every other opening": (hour) => (hour % 2 ? -12 * YEAR : 0),
    "ahead at every other opening": (hour) => (hour % 2 ? 12 * YEAR : 0)
  };
  for (const [name, clockAt] of Object.entries(clocks)) {
    const tv = setup(offer("v1.5.6", { urgent: URGENT }));
    const pauses = tries(tv, 20 * 24, clockAt);
    assert.ok(pauses.length >= 5, name + ": " + pauses);
    assert.ok(Math.min(...pauses) >= 24, name + ": " + pauses);
    // (60 hours with a wrong clock: up to a day late, twice)
    assert.ok(Math.max(...pauses) <= 72, name + ": " + pauses);
  }
  // never right: a catalog years out of date updates nothing, so nothing is asked
  const ahead = setup(offer("v1.5.6", { urgent: URGENT }));
  assert.deepEqual(
    tries(ahead, 100, () => 12 * YEAR),
    []
  );
});
