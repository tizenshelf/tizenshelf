import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createClock } = require("../build/service/clock.js");

test("a clock set back carries on from the old time, and a restart remembers it", () => {
  const file = path.join(tempDir("os-clock-"), "clock.json");
  let real = Date.parse("2026-12-10T12:00:00Z");
  const clock = createClock(file, () => new Date(real));
  assert.equal(clock().toISOString(), "2026-12-10T12:00:00.000Z");
  real += 5 * 60 * 1000;
  assert.equal(clock().toISOString(), "2026-12-10T12:05:00.000Z");
  // Set back a week: time carries on from where it was.
  real = Date.parse("2026-12-03T12:00:00Z");
  assert.equal(clock().toISOString(), "2026-12-10T12:05:00.000Z");
  real += 60 * 1000;
  assert.equal(clock().toISOString(), "2026-12-10T12:06:00.000Z");
  assert.ok(JSON.parse(readFileSync(file, "utf8")).max >= Date.parse("2026-12-10T12:05:00Z"));
  // A new process on the set-back clock does not go back either.
  const again = createClock(file, () => new Date(Date.parse("2026-12-03T13:00:00Z")));
  assert.ok(again().getTime() >= Date.parse("2026-12-10T12:05:00Z"));
  // Small corrections (under an hour) are just the clock being adjusted.
  const small = createClock(path.join(tempDir("os-clock-"), "c.json"), () => new Date(real));
  const before = small().getTime();
  real -= 10 * 60 * 1000;
  assert.ok(small().getTime() >= before - 10 * 60 * 1000);
});
