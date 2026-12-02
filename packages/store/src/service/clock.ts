// A clock that cannot be set back: the undo window and the kept packages' expiry must not stretch.
// Written for TizenShelf (GPL-3.0).

import { readJson, writeJsonAtomic } from "./state";

const SAVE_EVERY_MS = 60 * 1000;
// A clock this far behind the latest time seen has been set back.
const TOLERANCE_MS = 60 * 60 * 1000;

/**
 * `now` for every expiry and window the store keeps: the real clock, but a clock set back by more
 * than an hour (compared with the latest time seen, kept in `file`, written at most once a minute)
 * carries on from the old time instead, so a 7-day window cannot be made to last longer.
 */
export function createClock(file: string, real: () => Date): () => Date {
  let highest = readJson<{ max?: number }>(file, {}).max ?? 0;
  let skew = 0;
  let savedAt = 0;
  return function () {
    const actual = real().getTime();
    if (actual + skew < highest - TOLERANCE_MS) skew = highest - actual;
    const now = actual + skew;
    if (now > highest) highest = now;
    if (now - savedAt >= SAVE_EVERY_MS) {
      writeJsonAtomic(file, { max: highest });
      savedAt = now;
    }
    return new Date(now);
  };
}
