// SPDX-License-Identifier: GPL-3.0-only
// A clock that cannot be set back: the undo window and the kept packages' expiry must not stretch.

import { readJson, writeJsonAtomic } from "./state";

const SAVE_EVERY_MS = 60 * 1000;
// A real clock this far behind the store's time has been set back.
const TOLERANCE_MS = 60 * 60 * 1000;
// A real clock at or after this is set (the store did not exist before); see `createClock`.
const EARLIEST_PLAUSIBLE = Date.UTC(2026, 10, 1);
// A saved time past this is a damaged file, not a time.
const LATEST_PLAUSIBLE = Date.UTC(2100, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

interface Saved {
  /** The latest time this clock gave. */
  at?: number;
  /** The real clock at that moment. */
  wall?: number;
  /** The latest timestamp expiry `heal` was given: an older or equal one is ignored. */
  healed?: number;
  /** Files of older builds: this clock's own latest reading. */
  max?: number;
}

/** Milliseconds from a clock that only goes forward, whatever the TV's time says. */
function monotonicMs(): number {
  const time = process.hrtime();
  return time[0] * 1000 + time[1] / 1e6;
}

function plausible(value: unknown): value is number {
  return typeof value === "number" && value >= EARLIEST_PLAUSIBLE && value < LATEST_PLAUSIBLE;
}

/** The store's time, and the bound a signed catalog sets on it. */
export interface StoreClock {
  (): Date;
  /**
   * Called with the expiry of a catalog timestamp that just verified against the real clock: it
   * was signed at most a day before it expires, so the time is before it. A store time more than
   * a day past it (a real clock once set forward, then corrected) is brought back to the real
   * clock, but not below a day before that expiry. A store time within the bound is kept, so a
   * real clock set back cannot use this to take the store's time back.
   *
   * Each expiry counts once: one no later than the latest given is ignored (kept across restarts).
   * Stricter than counting only those that took the time back, at no cost: an expiry seen while
   * the store's time was within its bound proves nothing was wrong. So the same timestamp
   * replayed with the real clock set back buys at most one pull-back. Someone holding both the
   * real clock and the network still gets one pull-back of up to two days per genuine timestamp
   * newer than any the store has seen; replaying an archive of them in order, a few days of
   * store time per timestamp, never more than the catalog has signed since.
   */
  heal(signedUntil: number): void;
  /** The latest of those expiries, 0 before the first: the time is not more than a day before it. */
  signedUntil: () => number;
}

/**
 * `now` for every expiry and window the store keeps (signature and catalog checks use the real
 * clock). It advances by the time that really passed, whatever the real clock is set to:
 * - While the real clock is not more than an hour behind the store's time, the real clock is used
 *   as it is (small corrections, and a TV that gets the network time after a start without it).
 * - Further behind (set back), the store's time carries on by the elapsed time: the larger of the
 *   monotonic clock's step and the real clock's own step forward. The monotonic clock covers a
 *   real clock set back; the real clock's step covers standby, during which the monotonic clock
 *   may stand still. A step of the real clock is only used between two plausible readings.
 *   So a real clock set forward while set back moves the store's time forward too: windows end
 *   early, never late. `heal` brings such a time back against signed catalog metadata.
 * The store's time and the real reading beside it are saved (at most once a minute), so a
 * restart carries on from there; time spent switched off with the real clock set back is not
 * known and not counted, except by the real clock's own step across the restart.
 *
 * Builds before this one saved only the store's time, which a start with no time could push
 * decades ahead. Such a file is kept only when the real clock is set and the saved time is at most
 * a day ahead of it; otherwise it is dropped once.
 */
export function createClock(
  file: string,
  real: () => Date,
  monotonic: () => number = monotonicMs
): StoreClock {
  const saved = readJson<Saved>(file, {});
  let last = 0;
  let wall = 0;
  let healed = typeof saved.healed === "number" ? saved.healed : 0;
  if (plausible(saved.at)) {
    last = saved.at;
    wall = typeof saved.wall === "number" ? saved.wall : 0;
  } else {
    const actual = real().getTime();
    if (plausible(saved.max) && plausible(actual) && saved.max <= actual + DAY_MS) {
      last = saved.max;
      wall = saved.max;
    }
  }
  let mono = monotonic();
  let savedAt = 0;
  const save = function (now: number): void {
    // A file that cannot be written (a full disk) is tried again a minute later; the time goes
    // on from memory meanwhile.
    savedAt = now;
    try {
      writeJsonAtomic(file, { at: last, wall: wall, healed: healed });
    } catch {
      // Next minute.
    }
  };
  const clock = function (): Date {
    const actual = real().getTime();
    const nowMono = monotonic();
    const wallStep = plausible(wall) && plausible(actual) ? actual - wall : 0;
    const carried = last + Math.max(0, nowMono - mono, wallStep);
    mono = nowMono;
    wall = actual;
    // Never before the store existed: a first start with no time and no saved time (or an old
    // file dropped) begins at that date and carries on until the network time arrives.
    const now = Math.max(actual >= carried - TOLERANCE_MS ? actual : carried, EARLIEST_PLAUSIBLE);
    if (now > last) last = now;
    if (Math.abs(now - savedAt) >= SAVE_EVERY_MS) save(now);
    return new Date(now);
  } as StoreClock;
  clock.heal = function (signedUntil) {
    if (signedUntil <= healed) return;
    healed = signedUntil;
    if (last > signedUntil + DAY_MS) last = Math.max(real().getTime(), signedUntil - DAY_MS);
    save(last);
  };
  clock.signedUntil = function () {
    return healed;
  };
  return clock;
}
