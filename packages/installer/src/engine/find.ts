// SPDX-License-Identifier: GPL-3.0-only
// Step 1: find the TV on the local network and choose one.

import { privateLan } from "./lan";
import { thisDevice, type Context, type Device } from "./types";

export function noAddressMessage(device: Device): string {
  return (
    thisDevice(device, true) +
    " has no address on the TV's network. Connect it to the same network."
  );
}

export async function scan(ctx: Context): Promise<void> {
  // Without a home-network address (mobile data only) no TV can answer: the person needs Wi-Fi.
  if (!ctx.deps.addresses().some(privateLan)) {
    ctx.set({
      tvs: [],
      busy: null,
      problem: { code: "NO_HOST_IP", message: noAddressMessage(ctx.state().device) }
    });
    return;
  }
  ctx.set({ busy: "Looking for Samsung TVs on your network", problem: null });
  const tvs = await ctx.deps.discover();
  ctx.set({
    tvs,
    busy: null,
    problem: tvs.length
      ? null
      : {
          code: "NO_TV",
          message:
            "No Samsung TV answered. Turn the TV on and make sure " +
            thisDevice(ctx.state().device) +
            " is on the same Wi-Fi or cable network."
        }
  });
}

/** Chooses the TV with this address; the next step starts when it has been chosen. */
export function choose(ctx: Context, ip: string): boolean {
  const tv = ctx.state().tvs.find(function (candidate) {
    return candidate.ip === ip;
  });
  if (!tv) {
    ctx.set({
      problem: { code: "UNKNOWN_TV", message: "That TV is not in the list; search again" }
    });
    return false;
  }
  const hostIp = ctx.deps.hostIpFor(ip);
  if (!hostIp) {
    ctx.set({
      problem: {
        code: "NO_HOST_IP",
        message: noAddressMessage(ctx.state().device)
      }
    });
    return false;
  }
  ctx.set({ tv, hostIp, step: "developer-mode", problem: null, rows: [], notices: [] });
  return true;
}

/**
 * A TV typed in by its address, for networks where the scan does not reach it: asked on its own
 * port, then chosen like a TV the scan found.
 */
export async function chooseAddress(ctx: Context, ip: string): Promise<void> {
  const address = ip.trim();
  ctx.set({ busy: "Asking the TV at " + address, problem: null });
  const tv = /^(\d{1,3}\.){3}\d{1,3}$/.test(address) ? await ctx.deps.probeTv(address) : null;
  if (!tv) {
    ctx.set({
      busy: null,
      problem: {
        code: "NO_TV_AT_ADDRESS",
        message:
          "No Samsung TV answers at " +
          address +
          ". On the TV, the address is under Settings, General, Network, Network status, IP settings."
      }
    });
    return;
  }
  const tvs = ctx.state().tvs.filter((known) => known.ip !== tv.ip);
  ctx.set({ busy: null, tvs: tvs.concat([tv]) });
  choose(ctx, tv.ip);
}
