// SPDX-License-Identifier: GPL-3.0-only
// On the Developer Mode step and the last step, this device presses keys on the TV for the person:
// "set-up" presses 1 2 3 4 5 (and Enter where the TV needs it) in Apps, which opens the Developer
// Mode dialog; "type" types the address into it. The TV reports nothing of its dialog, so the person
// says whether it opened, checks the address, chooses OK and restarts the TV. Just before the keys the
// TV is asked which app is in front: none go into another app than Apps.

import { codedError } from "@tizenshelf/core/dist/errors";
import { STORE_APP_ID } from "@tizenshelf/core/dist/tv-discovery";
import {
  addressKeys,
  APPS_IDS,
  developerModeKeys,
  saysInFront
} from "@tizenshelf/core/dist/tv-remote";
import { OWN_ADDRESSES } from "./lock";
import { loadRemoteToken, saveRemoteToken } from "./store";
import { ASK_TIMEOUT_MS, SPARE_MS, within } from "./there";
import type { Context, InstallerState } from "./types";

const UNDER_WAY: InstallerState["remote"][] = ["connecting", "allow", "sending"];

/** How often a TV that has named the app in front is asked again while its REST port is silent. */
const FRONT_TRIES = 5;

/**
 * Rejects when the TV says that another app than Apps is in front. Some TVs never name the app in front
 * (a Tizen 9 TV says no of every app): their no says nothing, and the person's own look at the TV is
 * all there is. A TV that named one before is believed, and asked again while it is silent after keys.
 */
async function onlyInApps(ctx: Context, ip: string): Promise<void> {
  for (let tries = 0; tries < FRONT_TRIES; tries += 1) {
    const [store, ...apps] = await Promise.all(
      [STORE_APP_ID, ...APPS_IDS].map(async (id) => {
        const text = await within(
          ASK_TIMEOUT_MS + SPARE_MS,
          ctx.deps.askForApp(ip, id, ASK_TIMEOUT_MS)
        );
        return text === null ? null : saysInFront(text, id);
      })
    );
    if (store || apps.includes(true)) ctx.secret.namesFront = true;
    if (store) throw codedError("REMOTE_ELSEWHERE", "TizenShelf is in front on the TV");
    if (apps.includes(true) || !ctx.secret.namesFront) return;
    if (apps.includes(false)) throw codedError("REMOTE_ELSEWHERE", "Apps is not in front");
  }
  throw codedError("REMOTE_SILENT", "The TV does not say which app is in front");
}

/**
 * The page is in front again: a press cut while the TV was out of reach (a phone app in the
 * background has its connections cut by Android) is sent again once the TV answers.
 */
export async function resumeOnTv(ctx: Context): Promise<void> {
  const { tv, remote, remoteFor, remoteStop } = ctx.state();
  if (!tv || remote !== null || !remoteFor || remoteStop !== "silent") return;
  if (await ctx.deps.probeTv(tv.ip)) await pressOnTv(ctx, remoteFor);
}

/**
 * Where the keys of addressKeys leave the dialog: Up and Enter stay on the switch, Down goes to the
 * boxes (the first one is drawn: where it lands differs between TVs), Left and Right walk the boxes,
 * and each digit goes into the box under the focus.
 */
export function typedBy(keys: string[]): { focus: number; parts: string[] } {
  let focus = -1;
  const parts = ["", "", "", ""];
  for (const key of keys) {
    if (key === "KEY_DOWN") focus = 0;
    else if (key === "KEY_LEFT") focus = Math.max(0, focus - 1);
    else if (key === "KEY_RIGHT") focus = Math.min(3, focus + 1);
    else if (/^KEY_\d$/.test(key) && focus >= 0) parts[focus] += key.slice(4);
  }
  return { focus, parts };
}

/** The person says the dialog did not open: the page shows how to open it with the remote. */
export function noDialog(ctx: Context): void {
  if (ctx.state().remote === "on") ctx.set({ remote: "no-dialog" });
}

/**
 * The TV started with something else than the steps ask for: they start again, where the page says
 * what the TV has. Keys that are on their way go on.
 */
export function fromTheStart(ctx: Context): Partial<InstallerState> {
  if (UNDER_WAY.includes(ctx.state().remote)) return {};
  return { remote: null, remoteFor: null, remoteStop: null, typed: null };
}

/**
 * One press at a time: "set-up" opens the Developer Mode dialog, "type" types the address into it.
 * Both may be sent again: the digits open the dialog or do nothing in it, and the typing starts from
 * any focus in the dialog.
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
    paused: false,
    ...(what === "type" ? { typed: null } : {})
  });
  // What the keys did belongs to the step they were sent on.
  const say = (patch: Partial<InstallerState>): void => {
    if (ctx.state().step === step && ctx.state().remoteFor === what) ctx.set(patch);
  };
  const keys = what === "type" ? addressKeys(address) : developerModeKeys(tv.year ?? null);
  let token = loadRemoteToken(ctx.deps.dir, tv.ip);
  // Kept before the keys go: the TV asks the person once, whatever becomes of the press.
  const keep = (next: string | null): void => {
    if (next && next !== token) saveRemoteToken(ctx.deps.dir, tv.ip, next);
    token = next ?? token;
  };
  const send = async (): Promise<void> => {
    ctx.secret.keysAt = ctx.deps.now().getTime();
    const next = await ctx.deps
      .sendKeys(
        tv.ip,
        token,
        keys,
        (now) => {
          say({ remote: now });
        },
        (index) => {
          if (what === "type") say({ typed: typedBy(keys.slice(0, index + 1)) });
        },
        async (given) => {
          keep(given);
          await onlyInApps(ctx, tv.ip);
        }
      )
      .finally(() => {
        ctx.secret.keysAt = ctx.deps.now().getTime();
      });
    keep(next);
  };
  const failed = (error: unknown): void => {
    const { code } = error as { code?: unknown };
    // The dialog is not there: the page goes back to where Apps is opened.
    if (code === "REMOTE_ELSEWHERE") say({ remote: "elsewhere", remoteFor: "set-up", typed: null });
    else say({ remote: code === "REMOTE_DENIED" ? "denied" : "failed" });
  };
  try {
    await send();
  } catch (error) {
    if ((error as { code?: unknown }).code !== "REMOTE_CLOSED") {
      failed(error);
      return;
    }
    // Keys cut part-way: the TV out of reach waits for the page to be in front again (resumeOnTv);
    // a TV that answers gets the whole press again.
    if (!(await ctx.deps.probeTv(tv.ip))) {
      say({ remote: null, remoteStop: "silent" });
      return;
    }
    say({ remote: "connecting" });
    try {
      await send();
    } catch (again) {
      failed(again);
      return;
    }
  }
  // The keys changed the dialog: what the TV started with before them is over, the next restart counts.
  if (ctx.secret.boot?.step === step) {
    ctx.secret.boot.restarted = false;
    ctx.secret.boot.asked = true;
  }
  say({ remote: what === "set-up" ? "on" : "sent" });
}
