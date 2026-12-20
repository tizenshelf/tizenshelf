// SPDX-License-Identifier: GPL-3.0-only
// Step 6: Developer Mode back to the TV itself. The store installs and updates through the TV's own sdbd at
// 127.0.0.1. Until the Host PC IP is 127.0.0.1 again and the TV restarted, the store cannot install anything.
// A TV can take the new address at once and refuse this device before any restart (Tizen 9 does), so the
// restart itself has to be seen: the TV gone from the network for a while.

import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { words, type Context, type InstallerState, type Problem } from "./types";

const PROBE_TIMEOUT_MS = 4000;
/** How long a TV back from a restart may still answer as it did before: its start takes this long. */
const RESTART_SETTLE_MS = 40_000;
/**
 * The shortest silence that is a restart. A real TV was silent for more than 80 s; a phone that
 * changes access point, or an answer lost on bad Wi-Fi, costs a few seconds.
 */
const RESTART_MIN_MS = 15_000;
/** Silent checks further apart than this are two silences: this device slept between them. */
const SILENCE_GAP_MS = 10_000;
const SILENT: Problem = { code: "LOCK_SILENT", words: words("dev_hint_silent") };
const NOT_RESTARTED: Problem = { code: "LOCK_NOT_RESTARTED", words: words("lock_hint_restart") };
/** The same answer for this long is late in the step: the four steps take a person less. */
const LATE_MS = 3 * 60 * 1000;
/** With the address right and no restart seen for this long, the person may say the TV restarted. */
const RESTART_LATE_MS = 30_000;

// The TV's REST answer may give this address in either byte order; Nuvio's self-update, which reads the same
// field on real TVs, accepts both.
export const OWN_ADDRESSES = ["127.0.0.1", "1.0.0.127"];

/** Said when the person moves on without this device seeing the TV take the address, or restart. */
export const UNSEEN_NOTICE = words("lock_unseen");
export const RESTART_UNSEEN_NOTICE = words("lock_restart_unseen");

/**
 * Looks at the TV and moves to done once three things hold: its REST answer gives 127.0.0.1 as Host
 * PC IP, it refuses this device over sdb, and it restarted with that address during this step.
 * A `quiet` check (the repeat in the background) shows no busy line.
 */
export async function checkLocked(ctx: Context, quiet = false): Promise<void> {
  const { tv, step } = ctx.state();
  if (step !== "lock" || !tv) return;
  if (!quiet) ctx.set({ busy: words("dev_checking") });
  const live = await ctx.deps.probeTv(tv.ip);
  if (!live) {
    noteSilence(ctx, tv.ip);
    show(ctx, null, SILENT);
    return;
  }
  const own = live.developerMode && OWN_ADDRESSES.includes(live.developerIp ?? "");
  const starting = noteAnswer(ctx, own);
  const tvNow = { ...tv, developerMode: live.developerMode, developerIp: live.developerIp };
  // While the TV starts, its answers may be the old ones: the restart is what to say.
  const report = (problem: Problem): void => {
    show(ctx, tvNow, starting ? SILENT : problem);
  };
  if (!live.developerMode) {
    report({ code: "LOCK_OFF", words: words("lock_hint_off") });
    return;
  }
  if (!own) {
    // The value is the Host PC IP the TV has, when it says one.
    report({
      code: "LOCK_NOT_SET",
      words: live.developerIp
        ? words("lock_hint_not_set", live.developerIp)
        : words("lock_notification")
    });
    return;
  }
  try {
    await ctx.deps.sdbShell("0 getduid", {
      host: tv.ip,
      timeoutMs: PROBE_TIMEOUT_MS,
      attempts: 1
    });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code !== "SDB_CLOSED" && code !== "SDB_UNREACHABLE") {
      report(SILENT);
    } else if (ctx.secret.lock?.restarted) {
      ctx.set({ busy: null, tv: tvNow, problem: null, step: "done", lockLate: null });
    } else {
      show(ctx, tvNow, NOT_RESTARTED, true);
    }
    return;
  }
  // Still let in once its start is over: whatever was seen, the TV did not start with 127.0.0.1.
  if (!starting && ctx.secret.lock) ctx.secret.lock.restarted = false;
  report(NOT_RESTARTED);
}

/** The TV did not answer: counted only while this device is on the TV's network. */
function noteSilence(ctx: Context, tvIp: string): void {
  const lock = (ctx.secret.lock ??= {});
  if (!ctx.deps.hostIpFor(tvIp)) {
    lock.silent = undefined;
    return;
  }
  const now = ctx.deps.now().getTime();
  if (!lock.silent || now - lock.silent.last > SILENCE_GAP_MS)
    lock.silent = { first: now, last: now };
  else lock.silent.last = now;
}

/**
 * The TV answered, with its own address or not (`own`). Notes a restart that this ends: one that
 * began or ended with the right address. Returns whether the TV may still be starting.
 */
function noteAnswer(ctx: Context, own: boolean): boolean {
  const lock = (ctx.secret.lock ??= {});
  const now = ctx.deps.now().getTime();
  if (lock.silent && lock.silent.last - lock.silent.first >= RESTART_MIN_MS) {
    lock.back = now;
    lock.restarted = lock.restarted || own || lock.own;
  }
  lock.silent = undefined;
  const starting = lock.back !== undefined && now - lock.back < RESTART_SETTLE_MS;
  // Another address than its own, and not a TV that starts: a later restart has to be seen.
  if (!own && !starting) lock.restarted = false;
  lock.own = own;
  return starting;
}

/**
 * Shows the answer, and whether it is late: the same code for LATE_MS, or for RESTART_LATE_MS when
 * the TV has the address and refuses this device (`refused`), so that only the restart was not seen.
 * Late silence is the TV out of sight; late LOCK_NOT_SET is the TV saying the steps are not done.
 */
function show(ctx: Context, tv: Tv | null, problem: Problem, refused = false): void {
  const now = ctx.deps.now().getTime();
  const same = ctx.state().problem?.code === problem.code && ctx.secret.lockSince !== undefined;
  if (!same) ctx.secret.lockSince = now;
  const held = now - (ctx.secret.lockSince ?? now);
  let lockLate: InstallerState["lockLate"] = null;
  if (refused && held >= RESTART_LATE_MS) lockLate = "restart";
  else if (held >= LATE_MS && problem.code === "LOCK_SILENT") lockLate = "unseen";
  else if (held >= LATE_MS && problem.code === "LOCK_NOT_SET") lockLate = "not-set";
  ctx.set({ busy: null, ...(tv ? { tv } : {}), problem, lockLate });
}

/** The person says the TV is set and restarted, when this device could not see it. */
export function lockedByHand(ctx: Context): void {
  const { step, problem, notices } = ctx.state();
  if (step !== "lock") return;
  ctx.set({
    busy: null,
    problem: null,
    step: "done",
    lockLate: null,
    notices: [
      ...notices,
      problem?.code === NOT_RESTARTED.code ? RESTART_UNSEEN_NOTICE : UNSEEN_NOTICE
    ]
  });
}
