// SPDX-License-Identifier: GPL-3.0-only
// A TV that has TizenShelf already: the store updates itself there, with its own key and its data, so the
// installer's work is to find it and to open it. The TV's REST port tells and opens it, without Developer Mode.

import { parseStoreOnTv, type StoreOnTv } from "@tizenshelf/core/dist/tv-discovery";
import { isNewer } from "../update-check";
import type { Context, InstallerState } from "./types";

const ASK_TIMEOUT_MS = 2000;
const OPEN_TIMEOUT_MS = 5000;
/** How long the TV may take to show TizenShelf after it was asked to open it. */
const SHOWN_WITHIN_MS = 10_000;
const LOOK_EVERY_MS = 500;

/** What the TV says about TizenShelf on it; null when it has none or does not say. */
export async function storeOnTv(ctx: Context, ip: string): Promise<StoreOnTv | null> {
  const text = await ctx.deps.askForStore(ip, false, ASK_TIMEOUT_MS);
  return text === null ? null : parseStoreOnTv(text);
}

/** Shows the page of a TV that has TizenShelf; false when the TV does not say that it has. */
export async function findStore(ctx: Context, ip: string): Promise<boolean> {
  const store = await storeOnTv(ctx, ip);
  if (store) showStore(ctx, store.version);
  return store !== null;
}

/** The version on the TV, beside the one that this installer carries. */
export function beside(ctx: Context, version: string): NonNullable<InstallerState["store"]> {
  return { version, before: version, old: isNewer(ctx.deps.version, version) };
}

export function showStore(ctx: Context, version: string): void {
  ctx.set({
    step: "there",
    busy: null,
    problem: null,
    store: beside(ctx, version),
    opening: null
  });
}

/**
 * Whether the TV opened it: it is on the screen, or it runs and did not before. A TV that does not
 * say counts as one that did.
 */
function shown(now: StoreOnTv, ranBefore: boolean): boolean {
  return now.visible !== false || now.running === null || (now.running && !ranBefore);
}

async function open(ctx: Context, ip: string): Promise<boolean> {
  const before = await storeOnTv(ctx, ip);
  const asked = await ctx.deps.askForStore(ip, true, OPEN_TIMEOUT_MS);
  const until = ctx.deps.now().getTime() + SHOWN_WITHIN_MS;
  for (;;) {
    const now = await storeOnTv(ctx, ip);
    if (now && shown(now, before?.running === true)) return true;
    // The TV answered neither: it is off, or away.
    if (asked === null && !now) return false;
    if (ctx.deps.now().getTime() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
}

/** Opens TizenShelf on the TV. It says so before anything else; a second press does nothing. */
export async function openOnTv(ctx: Context): Promise<void> {
  const { tv, step, opening } = ctx.state();
  if (step !== "there" || !tv || opening === "opening") return;
  ctx.set({ opening: "opening" });
  const opened = await open(ctx, tv.ip);
  if (ctx.state().step === "there") ctx.set({ opening: opened ? "open" : "failed" });
}

/** While TizenShelf is open on the TV: a higher version than before is the end. */
export async function checkUpdated(ctx: Context): Promise<void> {
  const { tv, step, store } = ctx.state();
  if (step !== "there" || !tv || !store) return;
  const now = await storeOnTv(ctx, tv.ip);
  if (ctx.state().step !== "there" || !now || !isNewer(now.version, store.before)) return;
  ctx.set({ step: "done", store: { ...store, version: now.version } });
}
