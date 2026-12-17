// SPDX-License-Identifier: GPL-3.0-only
// On the Developer Mode step and the last step, this device presses the keys on the TV for the
// person: 1 2 3 4 5 in Apps opens the Developer Mode dialog, and the address is typed into its
// boxes. The person still turns Developer Mode on, chooses OK and restarts the TV.

import { addressKeys, DEVELOPER_MODE_KEYS } from "@tizenshelf/core/dist/tv-remote";
import { OWN_ADDRESSES } from "./lock";
import { loadRemoteToken, saveRemoteToken } from "./store";
import type { Context } from "./types";

export async function pressOnTv(ctx: Context, what: "open" | "type"): Promise<void> {
  const { tv, step, hostIp } = ctx.state();
  if (!tv || (step !== "developer-mode" && step !== "lock")) return;
  const address = step === "lock" ? OWN_ADDRESSES[0] : hostIp;
  if (what === "type" && !address) return;
  const keys = what === "type" && address ? addressKeys(address) : DEVELOPER_MODE_KEYS;
  const token = loadRemoteToken(ctx.deps.dir, tv.ip);
  // Without a token the TV first asks the person to allow this device.
  ctx.set({ remote: token ? "sending" : "allow", remoteFor: what });
  try {
    const next = await ctx.deps.sendKeys(tv.ip, token, keys);
    if (next && next !== token) saveRemoteToken(ctx.deps.dir, tv.ip, next);
    ctx.set({ remote: what === "type" ? "typed" : null });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    ctx.set({ remote: code === "REMOTE_DENIED" ? "denied" : "failed" });
  }
}
