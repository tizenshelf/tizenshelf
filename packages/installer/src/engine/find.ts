// SPDX-License-Identifier: GPL-3.0-only
// Step 1: find the TV on the local network and choose one.

import { privateLan } from "./lan";
import { words, type Context, type Problem } from "./types";

export const NO_ADDRESS: Problem = { code: "NO_HOST_IP", words: words("wifi_body") };

export async function scan(ctx: Context): Promise<void> {
  // Without a home-network address (mobile data only) no TV can answer: the person needs Wi-Fi.
  if (!ctx.deps.addresses().some(privateLan)) {
    ctx.set({
      tvs: [],
      busy: null,
      problem: NO_ADDRESS
    });
    return;
  }
  ctx.set({ busy: words("find_looking"), problem: null });
  const tvs = await ctx.deps.discover();
  ctx.set({
    tvs,
    busy: null,
    problem: tvs.length ? null : { code: "NO_TV", words: words("find_none_body") }
  });
}

/** Chooses the TV with this address; the next step starts when it has been chosen. */
export function choose(ctx: Context, ip: string): boolean {
  const tv = ctx.state().tvs.find(function (candidate) {
    return candidate.ip === ip;
  });
  if (!tv) {
    ctx.set({ problem: { code: "UNKNOWN_TV", words: words("find_unknown_tv") } });
    return false;
  }
  const hostIp = ctx.deps.hostIpFor(ip);
  if (!hostIp) {
    ctx.set({ problem: NO_ADDRESS });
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
  ctx.set({ busy: words("address_asking", address), problem: null });
  const tv = /^(\d{1,3}\.){3}\d{1,3}$/.test(address) ? await ctx.deps.probeTv(address) : null;
  if (!tv) {
    ctx.set({
      busy: null,
      problem: { code: "NO_TV_AT_ADDRESS", words: words("address_none", address) }
    });
    return;
  }
  const tvs = ctx.state().tvs.filter((known) => known.ip !== tv.ip);
  ctx.set({ busy: null, tvs: tvs.concat([tv]) });
  choose(ctx, tv.ip);
}
