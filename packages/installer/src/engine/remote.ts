// SPDX-License-Identifier: GPL-3.0-only
// On the Developer Mode step and the last step, this device presses keys on the TV for the person:
// "Set up" opens Apps and presses 1 2 3 4 5 there, which opens the Developer Mode dialog; "Type"
// types the address into its boxes. It sends only keys that move or type. The TV reports nothing of
// its dialog before a restart, so the person chooses On, checks the address, chooses OK and restarts.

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
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
 * One press at a time: "set-up" opens Apps and the dialog, "type" types the address into the
 * dialog. It runs beside the background check. The digits go only after the TV said that Apps is
 * in front, and the press stops when Apps left the front meanwhile.
 */
export async function pressOnTv(ctx: Context, what: "set-up" | "type"): Promise<void> {
  const { tv, step, hostIp, remote } = ctx.state();
  if (!tv || (step !== "developer-mode" && step !== "lock")) return;
  if (UNDER_WAY.includes(remote)) return;
  const address = step === "lock" ? OWN_ADDRESSES[0] : hostIp;
  if (!address) return;
  ctx.set({ remote: "connecting", remoteFor: what, remoteStop: null, paused: false });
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

  /** The keys of one press; whether they all went. */
  const keys = async (): Promise<boolean> => {
    if (what === "type") {
      await send(addressKeys(address));
      return true;
    }
    const id = await openApps(ctx, tv.ip);
    if (!id) {
      await stop();
      return false;
    }
    await send(DEVELOPER_MODE_KEYS);
    // The person may have left Apps meanwhile: then the keys would land elsewhere.
    const after = await settled(ctx, tv.ip, id);
    if (after !== "front") {
      await stop(after === "silent");
      return false;
    }
    return true;
  };

  let done: boolean;
  try {
    done = await keys();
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
    say({ remote: "connecting" });
    try {
      done = await keys();
    } catch (again) {
      say({ remote: (again as { code?: unknown }).code === "REMOTE_DENIED" ? "denied" : "failed" });
      return;
    }
  }
  if (done) say({ remote: what === "set-up" ? "on" : "sent" });
}
