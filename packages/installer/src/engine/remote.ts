// SPDX-License-Identifier: GPL-3.0-only
// On the Developer Mode step and the last step, this device presses the keys on the TV for the
// person: 1 2 3 4 5 in Apps opens the Developer Mode dialog, and the address is typed into its
// boxes. The person still turns Developer Mode on, chooses OK and restarts the TV.

import { addressKeys, DEVELOPER_MODE_KEYS } from "@tizenshelf/core/dist/tv-remote";
import { OWN_ADDRESSES } from "./lock";
import { loadRemoteToken, saveRemoteToken } from "./store";
import type { Context, InstallerState } from "./types";

const UNDER_WAY: InstallerState["remote"][] = ["connecting", "allow", "sending"];

/**
 * One press at a time. It says "connecting" before anything else, and runs beside the background
 * check, which follows what the person does on the TV meanwhile.
 */
export async function pressOnTv(ctx: Context, what: "open" | "type"): Promise<void> {
  const { tv, step, hostIp, remote } = ctx.state();
  if (!tv || (step !== "developer-mode" && step !== "lock")) return;
  if (UNDER_WAY.includes(remote)) return;
  const address = step === "lock" ? OWN_ADDRESSES[0] : hostIp;
  if (what === "type" && !address) return;
  ctx.set({ remote: "connecting", remoteFor: what, paused: false });
  // What the keys did belongs to the step they were sent on.
  const say = (now: InstallerState["remote"]): void => {
    if (ctx.state().step === step && ctx.state().remoteFor === what) ctx.set({ remote: now });
  };
  try {
    const keys = what === "type" && address ? addressKeys(address) : DEVELOPER_MODE_KEYS;
    const token = loadRemoteToken(ctx.deps.dir, tv.ip);
    const next = await ctx.deps.sendKeys(tv.ip, token, keys, say);
    if (next && next !== token) saveRemoteToken(ctx.deps.dir, tv.ip, next);
    say("sent");
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    say(code === "REMOTE_DENIED" ? "denied" : "failed");
  }
}
