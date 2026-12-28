// SPDX-License-Identifier: GPL-3.0-only
// Step 6: Developer Mode back to the TV itself. The store installs and updates through the TV's own sdbd at
// 127.0.0.1. Until the Host PC IP is 127.0.0.1 again and the TV restarted, the store cannot install anything.
// The TV's REST answer gives the Developer Mode the TV had when it started, not what its dialog holds now: a
// TV can take the new address at once and refuse this device before any restart (Tizen 9 does). A TV that
// only went to standby gives all the signs of a restart too: silent, back with 127.0.0.1, this device refused,
// while its sdbd still runs with the old address. And a TV that did restart may not be seen at all. So the
// step ends when TizenShelf on the TV says that the TV takes its connection (there.ts, storeReady), asked at
// every check; the signs of a restart only make it worth opening TizenShelf there.

import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { fromTheStart } from "./remote";
import {
  beside,
  open,
  openOnTv,
  showStore,
  storeOnTv,
  storeReady,
  SPARE_MS,
  within
} from "./there";
import { words, type Context, type InstallerState, type Problem } from "./types";

const REST_TIMEOUT_MS = 2000;
const READY_AFTER_MS = 500;
const PROBE_TIMEOUT_MS = 4000;
const SILENT: Problem = { code: "LOCK_SILENT", words: words("dev_waiting_restart") };
const ASKING: Problem = { code: "LOCK_ASKING", words: words("lock_asking") };
const OPEN: Problem = { code: "LOCK_OPEN", words: words("lock_open") };
const STANDBY: Problem = { code: "LOCK_STANDBY", words: words("lock_standby_title") };
/** A TV that has just started may not let TizenShelf in yet: a no is said once it held this long. */
const REFUSED_MS = 10_000;
/**
 * A TV that does not take the request to open TizenShelf is asked once more, this much later: it may
 * have been starting. Samsung's server on Tizen 5.0 holds such a request for 30 s, and answers nobody
 * meanwhile (measured on the emulator): a silence this soon after it says nothing.
 */
const OPEN_AGAIN_MS = 40_000;
const OPEN_TRIES = 2;
/** Off for this long is a new start of the TV: TizenShelf there is opened and asked again. */
const OFF_MS = 8000;
/** TizenShelf on the TV gave no answer for this long: too old to say, or not open. The person is asked. */
const UNSAID_MS = 60_000;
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
 * Whether the TV has restarted since the step began, from what it reports only: it was silent for more
 * than one check and answers again (one answer that is lost on the way is no restart), or its REST answer
 * changed, which it does only when it starts. Once seen it stays seen for the step: what the TV says from
 * then on is what it started with after the person's change.
 */
export function restartedInStep(ctx: Context, live: Tv | null): boolean {
  const { step, tv } = ctx.state();
  if (ctx.secret.boot?.step !== step) ctx.secret.boot = { step };
  const boot = ctx.secret.boot;
  if (!live) {
    // Off the TV's network, or just after keys, the silence says nothing about the TV.
    if (tv && ctx.deps.hostIpFor(tv.ip) && !afterKeys(ctx)) boot.silent = (boot.silent ?? 0) + 1;
    return boot.restarted === true;
  }
  const answer = (live.developerMode ? "on " : "off ") + (live.developerIp ?? "");
  if ((boot.silent ?? 0) > 1 || (boot.answer ?? answer) !== answer) boot.restarted = true;
  boot.silent = 0;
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
 * Looks at the TV. A yes from TizenShelf there ends the step, whatever else the TV says or does not
 * say. Without it, and after a restart seen in this step, 127.0.0.1 in the TV's REST answer and a refusal
 * of this device over sdb, TizenShelf is opened. Before that restart the page shows the steps
 * and says nothing the TV reported. A `quiet` check (the repeat in the background) shows no busy line.
 */
export async function checkLocked(ctx: Context, quiet = false): Promise<void> {
  const { tv, step } = ctx.state();
  if (step !== "lock" || !tv) return;
  if (!quiet) ctx.set({ busy: words("dev_checking") });
  const answer = storeReady(ctx, tv.ip);
  const live = await within(REST_TIMEOUT_MS + SPARE_MS, ctx.deps.probeTv(tv.ip));
  // A TV that is off answers neither: a yes comes at once, so little is waited for then.
  const ready = await (live ? answer : within(READY_AFTER_MS, answer));
  if (ctx.state().step !== "lock") return;
  if (ready) {
    await finish(
      ctx,
      true,
      live && { ...tv, developerMode: live.developerMode, developerIp: live.developerIp }
    );
    return;
  }
  // A TizenShelf that answers is on a TV that is on: its REST port's silence is no restart.
  const restarted = (live !== null || ready === null) && restartedInStep(ctx, live);
  if (!live) {
    whileSilent(ctx, tv, ready);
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
  // Refused, and the TV names no address: it is not this device's, and only TizenShelf there can say more.
  if (sdb === "refused" && (own || (live.developerMode && !live.developerIp))) {
    await openStore(ctx, tv.ip);
    askStore(ctx, tvNow, ready);
    return;
  }
  if (own && sdb === "unknown") {
    show(ctx, tvNow, null);
    return;
  }
  show(ctx, tvNow, startedWrong(live, sdb === "in"));
  ctx.set(fromTheStart(ctx));
}

/** After a restart the TV has something else than its own address: what it has, and the steps again. */
function startedWrong(live: Tv, letsIn: boolean): Problem {
  if (!live.developerMode) return { code: "LOCK_OFF", words: words("lock_hint_off") };
  return {
    code: "LOCK_NOT_SET",
    words:
      letsIn || !live.developerIp
        ? words("lock_hint_still_here")
        : words("lock_hint_not_set", live.developerIp)
  };
}

/** The TV's REST port does not answer: TizenShelf there may, else the TV is off or busy. */
function whileSilent(ctx: Context, tv: Tv, ready: false | null): void {
  const { asked } = ctx.secret;
  const now = ctx.deps.now().getTime();
  if (asked && (ready === false || (!asked.opened && now - asked.tried < OPEN_AGAIN_MS))) {
    askStore(ctx, tv, ready);
    return;
  }
  if (ready === false) {
    show(ctx, null, null);
    return;
  }
  // What TizenShelf said before the TV went off is over.
  if (asked && now - (asked.off ??= now) >= OFF_MS) ctx.secret.asked = undefined;
  // A TV that was in standby is asked to restart: its silence is that restart, and the page stays.
  const silent = ctx.state().problem?.code === STANDBY.code ? STANDBY : SILENT;
  show(ctx, null, afterKeys(ctx) ? null : silent, "unseen");
}

/** Opens TizenShelf on the TV, once each time the TV starts: it answers only while it is open. */
async function openStore(ctx: Context, ip: string): Promise<void> {
  const now = ctx.deps.now().getTime();
  const asked = (ctx.secret.asked ??= { opened: false, tries: 0, tried: now });
  asked.off = undefined;
  if (asked.opened || asked.tries >= OPEN_TRIES) return;
  if (asked.tries > 0 && now - asked.tried < OPEN_AGAIN_MS) return;
  asked.tries += 1;
  asked.tried = now;
  asked.opened = await open(ctx, ip);
}

/**
 * TizenShelf on the TV has not said yes. A no that holds is a TV that was in standby: the restart is
 * still to do. Without an answer the person opens it where the TV did not, and is asked after a while.
 */
function askStore(ctx: Context, tv: Tv, ready: false | null): void {
  const { asked } = ctx.secret;
  if (!asked) return;
  const now = ctx.deps.now().getTime();
  if (ready === false) {
    asked.refused ??= now;
    asked.unsaid = undefined;
  } else asked.unsaid ??= now;
  const unsaid = asked.unsaid !== undefined && now - asked.unsaid >= UNSAID_MS;
  if (unsaid) asked.refused = undefined;
  const standby = asked.refused !== undefined && now - asked.refused >= REFUSED_MS;
  ctx.set({
    busy: null,
    tv,
    problem: standby ? STANDBY : asked.opened || ready === false ? ASKING : OPEN,
    lockLate: unsaid ? "unsaid" : null
  });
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
  if (ctx.state().step !== "lock") return;
  const store = there && beside(ctx, there.version);
  ctx.set({ ...(tv ? { tv } : {}), lockLate: null, restartSeen, store });
  if (restartSeen && store?.old) {
    showStore(ctx, store.version);
    void openOnTv(ctx);
    return;
  }
  const atOnce = restartSeen && ctx.secret.boot?.restarted !== true;
  const opening = ctx.secret.asked?.opened ? "open" : null;
  ctx.set({ busy: null, problem: null, step: "done", atOnce, opening });
}

/**
 * The person answers, when the TV did not (lockLate). A restart this device missed is as good as one it
 * saw: TizenShelf on the TV is asked. Where nothing on the TV answers, the end says that it is not proven.
 */
export async function lockedByHand(ctx: Context): Promise<void> {
  const { step, lockLate } = ctx.state();
  if (step !== "lock") return;
  if (lockLate !== "restart") {
    await finish(ctx, false, null);
    return;
  }
  ctx.secret.boot = { ...ctx.secret.boot, step, restarted: true };
  await checkLocked(ctx);
}

/** The person says that TizenShelf on the TV still asks for this step: the restart is still to do. */
export function stillAsks(ctx: Context): void {
  if (ctx.state().step !== "lock" || ctx.state().lockLate !== "unsaid") return;
  const now = ctx.deps.now().getTime();
  ctx.secret.asked = { opened: true, tries: 0, tried: now, refused: now - REFUSED_MS, unsaid: now };
  ctx.set({ problem: STANDBY, lockLate: null });
}

/**
 * From the page of a TV whose TizenShelf cannot install, to the step that lets it. What the TV reports
 * there is what it started with: said at once, without a restart first.
 */
export function pointBack(ctx: Context): void {
  const { step } = ctx.state();
  if (step === "there" || step === "repair") toLock(ctx);
}

export function toLock(ctx: Context): void {
  ctx.secret.boot = { step: "lock", restarted: true };
  ctx.secret.asked = undefined;
  ctx.set({ step: "lock", busy: null, opening: null, problem: null });
}

/** From a last screen that did not see the restart, back to it: the checks start again. */
export function backToRestart(ctx: Context): void {
  if (ctx.state().restartSeen) return;
  ctx.secret.lockSince = undefined;
  ctx.secret.asked = undefined;
  ctx.set({ step: "lock", problem: null, store: null });
}
