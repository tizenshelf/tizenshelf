// Step 1: find the TV on the local network and choose one.
// Written for TizenShelf (GPL-3.0).

import { thisDevice, type Context, type Device } from "./types";

export function noAddressMessage(device: Device): string {
  return (
    thisDevice(device, true) +
    " has no address on the TV's network. Connect it to the same network."
  );
}

export async function scan(ctx: Context): Promise<void> {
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
