// SPDX-License-Identifier: GPL-3.0-only
// Step 1: find the TV on the local network and choose one.

import { parseDuid } from "@tizenshelf/core/dist/device";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { privateLan } from "./lan";
import { toLock } from "./lock";
import { clearSecrets, isLastTv, moveTv } from "./store";
import { beside, findStore, storeOnTv, storeReady } from "./there";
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
  // The first one is chosen for the person: the TV that this device set up before.
  const last = tvs.findIndex((tv) => isLastTv(ctx.deps.dir, tv));
  if (last > 0) tvs.unshift(...tvs.splice(last, 1));
  ctx.set({
    tvs,
    busy: null,
    problem: tvs.length ? null : { code: "NO_TV", words: words("find_none_body") }
  });
}

/**
 * Chooses the TV with this address. One that says it has TizenShelf opens the page for it; any
 * other goes on to Developer Mode. `linked`: named by a link and not by the person, so nothing goes on by
 * itself from there, and a TV that refuses its TizenShelf is at the last step at once.
 */
export async function choose(ctx: Context, ip: string, linked = false): Promise<void> {
  const tv = ctx.state().tvs.find(function (candidate) {
    return candidate.ip === ip;
  });
  if (!tv) {
    ctx.set({ problem: { code: "UNKNOWN_TV", words: words("find_unknown_tv") } });
    return;
  }
  const hostIp = ctx.deps.hostIpFor(ip);
  if (!hostIp) {
    ctx.set({ busy: null, problem: NO_ADDRESS });
    return;
  }
  // What was seen of another TV says nothing about this one.
  ctx.secret.duid = ctx.secret.lost = ctx.secret.boot = ctx.secret.namesFront = undefined;
  clearSecrets(ctx);
  ctx.set({
    tv,
    hostIp,
    duid: null,
    busy: ctx.state().busy ?? words("dev_checking"),
    problem: null,
    rows: [],
    notices: [],
    identity: null,
    store: null,
    refused: false,
    repair: null
  });
  if (linked && (await storeReady(ctx, ip)) === false) {
    const store = await storeOnTv(ctx, ip);
    ctx.set({ store: store && beside(ctx, store.version) });
    toLock(ctx);
    return;
  }
  if (await findStore(ctx, ip)) return;
  if (linked) {
    ctx.set({ busy: null, step: "developer-mode", paused: true });
    return;
  }
  // Still checking: the step shows its steps only once the TV said it does not trust this device.
  ctx.set({ busy: words("dev_checking"), step: "developer-mode", firstCheck: true });
}

/**
 * A TV typed in by its address, for networks where the scan does not reach it: asked on its own
 * port, then chosen like a TV the scan found.
 */
export async function chooseAddress(ctx: Context, ip: string, linked = false): Promise<void> {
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
  ctx.set({ tvs: tvs.concat([tv]) });
  await choose(ctx, tv.ip, linked);
}

/** The TV that a link names (lan.ts, linkedTv). One that does not answer is looked for as at a start. */
export async function chooseLinked(ctx: Context, ip: string): Promise<void> {
  ctx.set({ step: "find", signInUrl: null, notices: [], store: null });
  await chooseAddress(ctx, ip, true);
  if (ctx.state().problem?.code === "NO_TV_AT_ADDRESS") await scan(ctx);
}

/** How long a TV is silent before the search looks for it at another address, and how often after. */
const LOST_MS = 30_000;
const LOOK_AGAIN_MS = 20_000;

/**
 * Called after each check that got no answer from the TV, and (`answered`) after each that did. A TV
 * silent for LOST_MS may have a new address (a new lease, often after a restart): the one new TV that
 * gives the same id (and the same Wi-Fi address when both give one) takes its place. Name and model
 * are no identity. A TV without an id is never followed. Once the TV's duid is known, the new TV must
 * give the same duid over sdb, except on the last step, where its sdbd refuses this device by design.
 */
export function followTv(ctx: Context, answered = false): void {
  const { tv } = ctx.state();
  if (!tv) return;
  if (answered) {
    ctx.secret.lost = undefined;
    return;
  }
  const now = ctx.deps.now().getTime();
  const lost = (ctx.secret.lost ??= { since: now, looked: 0 });
  if (now - lost.since < LOST_MS || now - lost.looked < LOOK_AGAIN_MS) return;
  lost.looked = now;
  if (tv.id) void lookElsewhere(ctx, tv, lost).catch(() => undefined);
}

/** The whole network takes seconds: the checks of the TV's own address go on meanwhile. */
async function lookElsewhere(
  ctx: Context,
  tv: Tv,
  lost: NonNullable<Context["secret"]["lost"]>
): Promise<void> {
  const { tvs, step } = ctx.state();
  const known = new Set(tvs.map((other) => other.ip).concat(tv.ip));
  const same = (await ctx.deps.discover()).filter(
    (other) =>
      !known.has(other.ip) &&
      other.id === tv.id &&
      (!tv.wifiMac || !other.wifiMac || other.wifiMac === tv.wifiMac)
  );
  // (the TV answered, or the person went on to another TV or step)
  const over = (): boolean =>
    ctx.secret.lost !== lost || ctx.state().tv?.ip !== tv.ip || ctx.state().step !== step;
  if (same.length !== 1 || over()) return;
  const found = same[0];
  const duid = ctx.secret.duid ?? ctx.state().duid;
  if (duid && step !== "lock") {
    const said = await ctx.deps
      .sdbShell("0 getduid", { host: found.ip, timeoutMs: 4000, attempts: 1 })
      .catch(() => "");
    if (parseDuid(said) !== duid || over()) return;
  }
  ctx.secret.lost = undefined;
  moveTv(ctx.deps.dir, tv.ip, found.ip);
  ctx.set({
    tv: found,
    tvs: tvs.filter((other) => other.ip !== tv.ip).concat([found]),
    problem: null
  });
}
