// SPDX-License-Identifier: GPL-3.0-only
// On the Developer Mode step and the last step, this device presses keys on the TV for the person:
// it opens Apps, presses 1 2 3 4 5 there, which opens the Developer Mode dialog, and types the address
// into its boxes. It sends only keys that move or type. The person chooses On and OK on the TV; what
// the TV then reports is shown as it comes.

import { addressKeys, DEVELOPER_MODE_KEYS } from "@tizenshelf/core/dist/tv-remote";
import { OWN_ADDRESSES } from "./lock";
import { loadRemoteToken, saveRemoteToken } from "./store";
import type { Context, InstallerState } from "./types";

const UNDER_WAY: InstallerState["remote"][] = ["connecting", "allow", "sending"];
/** Samsung's Apps, where 1 2 3 4 5 opens the Developer Mode dialog: the first one the TV has. */
const APPS = ["com.samsung.tv.store", "org.volt.apps"];
const ASK_MS = 2000;
/** How long Apps may take to come to the front after it was asked to open. */
const APPS_WAIT_MS = 10_000;
const LOOK_EVERY_MS = 500;
/**
 * Apps in front for this long before the digits: Tizen 3.0 says it is in front before it takes keys,
 * and 1 2 3 4 5 sent then opened no dialog (emulator).
 */
const APPS_SETTLED_MS = 2000;
/** With Developer mode on before the press, how long after typing the TV must report the address. */
const NOT_TAKEN_MS = 10_000;
/** How long the TV's answer is followed after the address was typed, for the person's On and OK. */
const FOLLOW_MS = 5 * 60 * 1000;

/**
 * Whether the TV reported that the Developer Mode dialog is open, with its focus where the keys left
 * it. No answer of the TV is known to say it: on the emulators, Apps reports the same with and
 * without the dialog. While it is false, the installer sends no key that chooses, and the person
 * chooses On and OK.
 */
export function dialogOpen(): Promise<boolean> {
  return Promise.resolve(false);
}

/** With the dialog known open: On first, then the address, then OK (the focus ends on the first box). */
function keysFor(address: string, chooses: boolean): string[] {
  const keys = addressKeys(address);
  return chooses ? ["KEY_UP", "KEY_UP", "KEY_ENTER", ...keys, "KEY_DOWN", "KEY_ENTER"] : keys;
}

/** A wait; one that only follows the TV (`hold` false) does not keep Node's process open. */
function wait(ms: number, hold = true): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (!hold && typeof timer === "object" && "unref" in timer) timer.unref();
  });
}

/** Samsung's Apps on the TV: its id, and whether it is in front; null when the TV has none. */
async function apps(
  ctx: Context,
  ip: string,
  id?: string
): Promise<{ id: string; front: boolean } | null> {
  for (const each of id ? [id] : APPS) {
    const text = await ctx.deps.askForApp(ip, each, "GET", ASK_MS);
    if (text === null) continue;
    try {
      return { id: each, front: (JSON.parse(text) as { visible?: unknown }).visible === true };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether Apps is in front and stays there for APPS_SETTLED_MS: it takes keys only once it has drawn
 * itself, and a dialog that opened keeps it in front.
 */
async function settled(ctx: Context, ip: string, id: string): Promise<"front" | "away" | "silent"> {
  let front = 0;
  let silent = false;
  for (let look = 0; look < APPS_WAIT_MS / LOOK_EVERY_MS; look += 1) {
    const seen = await apps(ctx, ip, id);
    // A TV that went silent meanwhile is said as such, even when it answers again.
    silent ||= !seen;
    front = seen?.front ? front + 1 : 0;
    if (front > APPS_SETTLED_MS / LOOK_EVERY_MS) return "front";
    await wait(LOOK_EVERY_MS);
  }
  return silent ? "silent" : "away";
}

/** Opens Apps anew, so that no dialog of an earlier press is left; its id once it has settled. */
async function openApps(ctx: Context, ip: string): Promise<string | null> {
  const found = await apps(ctx, ip);
  if (!found) return null;
  await ctx.deps.askForApp(ip, found.id, "DELETE", ASK_MS);
  await ctx.deps.askForApp(ip, found.id, "POST", ASK_MS);
  return (await settled(ctx, ip, found.id)) === "front" ? found.id : null;
}

/**
 * The page is in front again: a set-up that stopped because the TV was out of reach (a phone app in
 * the background has its connections cut by Android) starts again once the TV answers.
 */
export async function resumeOnTv(ctx: Context): Promise<void> {
  const { tv, remote, remoteFor, remoteStop } = ctx.state();
  if (!tv || remote !== null || remoteFor !== "set-up" || remoteStop !== "silent") return;
  if (await ctx.deps.probeTv(tv.ip)) await pressOnTv(ctx, "set-up");
}

/**
 * One press at a time: "set-up" opens Apps and the dialog and types the address, "type" only types
 * it into a dialog the person opened. It runs beside the background check. Each key group goes only
 * after the TV said what it needs: Apps in front before the digits and before the address.
 */
export async function pressOnTv(ctx: Context, what: "set-up" | "type"): Promise<void> {
  const { tv, step, hostIp, remote } = ctx.state();
  if (!tv || (step !== "developer-mode" && step !== "lock")) return;
  if (UNDER_WAY.includes(remote)) return;
  const address = step === "lock" ? OWN_ADDRESSES[0] : hostIp;
  if (!address) return;
  ctx.set({
    remote: "connecting",
    remoteFor: what,
    remoteStop: null,
    remoteSeen: 0,
    paused: false
  });
  const mine = (): boolean => ctx.state().step === step && ctx.state().remoteFor === what;
  // What the keys did belongs to the step they were sent on.
  const say = (patch: Partial<InstallerState>): void => {
    if (mine()) ctx.set(patch);
  };
  const stop = async (silent = false): Promise<void> => {
    say({
      remote: null,
      remoteStop: !silent && (await ctx.deps.probeTv(tv.ip)) ? "old" : "silent"
    });
  };
  let token = loadRemoteToken(ctx.deps.dir, tv.ip);
  const send = async (keys: string[]): Promise<void> => {
    const next = await ctx.deps.sendKeys(tv.ip, token, keys, (now) => {
      say({ remote: now });
    });
    if (next && next !== token) saveRemoteToken(ctx.deps.dir, tv.ip, next);
    token = next ?? token;
  };

  /** The keys of one press: whether Developer mode was off at its start, null when it stopped. */
  const keys = async (): Promise<boolean | null> => {
    if (what === "set-up") {
      // A TV that has the address already needs no key.
      if (await follow(ctx, address, mine, 2)) {
        say({ remote: null });
        return null;
      }
      const id = await openApps(ctx, tv.ip);
      if (!id) {
        await stop();
        return null;
      }
      await send(DEVELOPER_MODE_KEYS);
      // The person may have left Apps meanwhile: then the keys would land elsewhere.
      const after = await settled(ctx, tv.ip, id);
      if (after !== "front") {
        await stop(after === "silent");
        return null;
      }
    }
    // Developer mode off: the person chooses On first. A box that is typed and then passed through
    // on the way up to On is emptied (Tizen 3.0), and an address box may take no digits while off.
    const off = !(await follow(ctx, address, mine, 1));
    if (off) {
      if (!(await ctx.deps.probeTv(tv.ip))) {
        await stop();
        return null;
      }
      say({ remote: "on" });
      if (!(await follow(ctx, address, mine, 1, FOLLOW_MS))) {
        say({ remote: null });
        return null;
      }
    }
    await send(keysFor(address, await dialogOpen()));
    say({ remote: "sent" });
    return off;
  };

  let off: boolean | null;
  try {
    off = await keys();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "REMOTE_DENIED") {
      say({ remote: "denied" });
      return;
    }
    // Keys cut part-way (a phone app in the background has its connections cut by Android): what
    // is on the TV's screen is not known, so a set-up starts again with Apps opened anew, once the
    // TV answers; until then it stops as silent, and resumeOnTv starts it when the page is back.
    if (what !== "set-up" || code !== "REMOTE_CLOSED") {
      say({ remote: "failed" });
      return;
    }
    if (!(await ctx.deps.probeTv(tv.ip))) {
      await stop(true);
      return;
    }
    say({ remote: "connecting", remoteSeen: 0 });
    try {
      off = await keys();
    } catch (again) {
      say({ remote: (again as { code?: unknown }).code === "REMOTE_DENIED" ? "denied" : "failed" });
      return;
    }
  }
  if (off === null) return;
  // The person's OK is followed beside the press. On proved the dialog open; without it (Developer
  // mode was on) an address the TV still does not have after NOT_TAKEN_MS went nowhere: the dialog
  // did not open, and the steps with the remote are shown.
  void follow(ctx, address, mine, 2, off ? FOLLOW_MS : NOT_TAKEN_MS).then((saved) => {
    if (!off && !saved) say({ remote: null, remoteStop: "not-taken" });
  });
}

/**
 * Follows the TV's answer for up to `ms` (one look without), until it reports `wanted`: 1 Developer
 * Mode on, 2 the address saved too. Each is said only once the TV reports it. Resolves whether it
 * did, while the press is still the one that started it.
 */
async function follow(
  ctx: Context,
  address: string,
  mine: () => boolean,
  wanted: 1 | 2,
  ms = 0
): Promise<boolean> {
  const { tv } = ctx.state();
  const own = address === OWN_ADDRESSES[0] ? OWN_ADDRESSES : [address];
  for (let look = 0; tv && mine(); look += 1) {
    const live = await ctx.deps.probeTv(tv.ip);
    if (live && mine()) {
      const saved = own.includes(live.developerIp ?? "");
      ctx.set({ remoteSeen: live.developerMode ? (saved ? 2 : 1) : 0 });
    }
    if (ctx.state().remoteSeen >= wanted) return mine();
    if (look >= ms / LOOK_EVERY_MS) return false;
    await wait(LOOK_EVERY_MS, false);
  }
  return false;
}
