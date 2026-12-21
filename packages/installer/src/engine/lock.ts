// SPDX-License-Identifier: GPL-3.0-only
// Step 6: Developer Mode back to the TV itself. The store installs and updates through the TV's own sdbd at
// 127.0.0.1. Until the Host PC IP is 127.0.0.1 again and the TV restarted, the store cannot install anything.
// The TV's REST answer gives the Developer Mode the TV had when it started, not what its dialog holds now: a
// TV can take the new address at once and refuse this device before any restart (Tizen 9 does). So nothing
// the TV says is taken as the step's result until the TV has restarted during the step.

import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { beside, openOnTv, showStore, storeOnTv } from "./there";
import { words, type Context, type InstallerState, type Problem } from "./types";

const PROBE_TIMEOUT_MS = 4000;
const SILENT: Problem = { code: "LOCK_SILENT", words: words("dev_waiting_restart") };
/** The same answer for this long: the person is asked, as the installer may have missed it. */
const LATE_MS = 3 * 60 * 1000;
/** With 127.0.0.1 and this device refused, and no restart seen for this long, the person is asked. */
const RESTART_LATE_MS = 30_000;

// The TV's REST answer may give this address in either byte order; Nuvio's self-update, which reads the same
// field on real TVs, accepts both.
export const OWN_ADDRESSES = ["127.0.0.1", "1.0.0.127"];

/** Whether the TV's REST answer gives Developer mode on with `address` as Host PC IP, in either byte order. */
export function hasAddress(live: Tv, address: string): boolean {
  const ip = live.developerIp ?? "";
  return live.developerMode && (ip === address || ip === address.split(".").reverse().join("."));
}

/**
 * A real TV's REST port goes silent for 1.5 to 19 s after keys reach it (measured on a Tizen 9 TV,
 * 21 Dec), also when nothing restarts: a silence this soon after keys says nothing about the TV.
 */
const AFTER_KEYS_MS = 30_000;

/** Whether keys from this device reached the TV so lately that its silence says nothing. */
export function afterKeys(ctx: Context): boolean {
  const at = ctx.secret.keysAt;
  return at !== undefined && ctx.deps.now().getTime() - at < AFTER_KEYS_MS;
}

/**
 * Whether the TV has restarted since the step began, from what it reports only: it was silent and
 * answers again, or its REST answer changed, which it does only when it starts. Once seen it stays
 * seen for the step: what the TV says from then on is what it started with after the person's change.
 */
export function restartedInStep(ctx: Context, live: Tv | null): boolean {
  const { step, tv } = ctx.state();
  if (ctx.secret.boot?.step !== step) ctx.secret.boot = { step };
  const boot = ctx.secret.boot;
  if (!live) {
    // Off the TV's network, or just after keys, the silence says nothing about the TV.
    if (tv && ctx.deps.hostIpFor(tv.ip) && !afterKeys(ctx)) boot.silent = true;
    return boot.restarted === true;
  }
  const answer = (live.developerMode ? "on " : "off ") + (live.developerIp ?? "");
  if (boot.silent || (boot.answer !== undefined && boot.answer !== answer)) boot.restarted = true;
  boot.silent = false;
  boot.answer = answer;
  return boot.restarted === true;
}

/** How this device's sdb try ended: let in, refused, or no answer in time (nothing known). */
async function sdbAnswer(ctx: Context, ip: string): Promise<"in" | "refused" | "unknown"> {
  try {
    await ctx.deps.sdbShell("0 getduid", { host: ip, timeoutMs: PROBE_TIMEOUT_MS, attempts: 1 });
    return "in";
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return code === "SDB_CLOSED" || code === "SDB_UNREACHABLE" ? "refused" : "unknown";
  }
}

/**
 * Looks at the TV and moves to done once, after a restart seen in this step, its REST answer gives
 * 127.0.0.1 as Host PC IP and it refuses this device over sdb. Before that restart the page shows the
 * steps and says nothing the TV reported. A `quiet` check (the repeat in the background) shows no busy line.
 */
export async function checkLocked(ctx: Context, quiet = false): Promise<void> {
  const { tv, step } = ctx.state();
  if (step !== "lock" || !tv) return;
  if (!quiet) ctx.set({ busy: words("dev_checking") });
  const live = await ctx.deps.probeTv(tv.ip);
  const restarted = restartedInStep(ctx, live);
  if (!live) {
    show(ctx, null, afterKeys(ctx) ? null : SILENT, "unseen");
    return;
  }
  const tvNow = { ...tv, developerMode: live.developerMode, developerIp: live.developerIp };
  const own = hasAddress(live, OWN_ADDRESSES[0]);
  const sdb = own || restarted ? await sdbAnswer(ctx, tv.ip) : "unknown";
  if (!restarted) {
    // The address the TV started with says nothing of the dialog now: the steps stay.
    show(ctx, tvNow, null, own && sdb === "refused" ? "restart" : null);
    return;
  }
  if (own && sdb === "refused") {
    await finish(ctx, true, tvNow);
    return;
  }
  if (own && sdb === "unknown") {
    show(ctx, tvNow, null);
    return;
  }
  // After the restart the TV has something else: what it has, and the steps again.
  let problem: Problem;
  if (!live.developerMode) problem = { code: "LOCK_OFF", words: words("lock_hint_off") };
  else if (sdb === "in" || !live.developerIp) {
    problem = { code: "LOCK_NOT_SET", words: words("lock_hint_still_here") };
  } else {
    problem = { code: "LOCK_NOT_SET", words: words("lock_hint_not_set", live.developerIp) };
  }
  show(ctx, tvNow, problem);
}

/**
 * Shows the answer, and whether it is late: the person is asked after RESTART_LATE_MS of "restart"
 * (127.0.0.1, this device refused, no restart seen) or LATE_MS of "unseen" (the TV silent).
 */
function show(
  ctx: Context,
  tv: Tv | null,
  problem: Problem | null,
  late: "restart" | "unseen" | null = null
): void {
  const now = ctx.deps.now().getTime();
  const key = (problem?.code ?? "") + "|" + (late ?? "");
  if (ctx.secret.lockSince?.key !== key) ctx.secret.lockSince = { key, at: now };
  const held = now - ctx.secret.lockSince.at;
  const lockLate: InstallerState["lockLate"] =
    held >= (late === "restart" ? RESTART_LATE_MS : LATE_MS) ? late : null;
  ctx.set({ busy: null, ...(tv ? { tv } : {}), problem, lockLate });
}

/**
 * The last screen; `restartSeen` says what it may promise. A renewal installs nothing: a TV that still
 * has an older TizenShelf goes to the page where that one updates itself, opened on the TV.
 */
async function finish(ctx: Context, restartSeen: boolean, tv: Tv | null): Promise<void> {
  const ip = ctx.state().tv?.ip;
  const there = ip ? await storeOnTv(ctx, ip) : null;
  const store = there && beside(ctx, there.version);
  ctx.set({ ...(tv ? { tv } : {}), lockLate: null, restartSeen, store });
  if (restartSeen && store?.old) {
    showStore(ctx, store.version);
    void openOnTv(ctx);
    return;
  }
  ctx.set({ busy: null, problem: null, step: "done" });
}

/** The person says the TV restarted, when this device could not see it. */
export async function lockedByHand(ctx: Context): Promise<void> {
  if (ctx.state().step === "lock") await finish(ctx, false, null);
}

/** From a last screen that did not see the restart, back to it: the checks start again. */
export function backToRestart(ctx: Context): void {
  if (ctx.state().restartSeen) return;
  ctx.secret.lockSince = undefined;
  ctx.set({ step: "lock", problem: null });
}
