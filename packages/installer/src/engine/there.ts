// SPDX-License-Identifier: GPL-3.0-only
// A TV that has TizenShelf already: the store updates itself there, with its own key and its data, so the
// installer's work is to find it and to open it. The TV's REST port tells and opens it, without Developer Mode.

import { parseReady } from "@tizenshelf/core/dist/store-ready";
import { parseStoreOnTv, type StoreOnTv } from "@tizenshelf/core/dist/tv-discovery";
import { isNewer } from "../update-check";
import type { Context, InstallerState } from "./types";

export const ASK_TIMEOUT_MS = 2000;
const OPEN_TIMEOUT_MS = 5000;
/** TizenShelf tries the TV before it answers: a TV that refuses it costs it up to 4 s. */
const READY_TIMEOUT_MS = 6000;
/** What a host's own time limit may miss: a call that never ends must not hold the check after it. */
export const SPARE_MS = 1000;

/** The answer, or null once `ms` have passed or the call failed, whatever it does. */
export function within<T>(ms: number, call: Promise<T | null>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>(function (resolve) {
    timer = setTimeout(resolve, ms, null);
  });
  return Promise.race([call.catch(() => null), late]).finally(() => {
    clearTimeout(timer);
  });
}

/** What the TV says about TizenShelf on it; null when it has none or does not say. */
export async function storeOnTv(ctx: Context, ip: string): Promise<StoreOnTv | null> {
  const text = await within(
    ASK_TIMEOUT_MS + SPARE_MS,
    ctx.deps.askForStore(ip, false, ASK_TIMEOUT_MS)
  );
  return text === null ? null : parseStoreOnTv(text);
}

/**
 * What TizenShelf on the TV says of the TV's own connection, tried as it is asked (docs/handoff.md,
 * "Ready"): whether it can install. Null when it does not say: closed, busy, or a version before this.
 */
export async function storeReady(ctx: Context, ip: string): Promise<boolean | null> {
  const text = await within(READY_TIMEOUT_MS + SPARE_MS, ctx.deps.askReady(ip, READY_TIMEOUT_MS));
  return text === null ? null : parseReady(text);
}

/** On the page of a TV that has TizenShelf: a no is said there, until it is a yes. */
async function checkReady(ctx: Context, ip: string): Promise<void> {
  if (ctx.secret.takes) return;
  const ready = await storeReady(ctx, ip);
  const { step, tv } = ctx.state();
  if (ready === null || (step !== "there" && step !== "repair") || tv?.ip !== ip) return;
  ctx.secret.takes = ready;
  ctx.set({ refused: !ready });
}

/** Shows the page of a TV that has TizenShelf; false when the TV does not say that it has. */
export async function findStore(ctx: Context, ip: string): Promise<boolean> {
  const store = await storeOnTv(ctx, ip);
  if (store) {
    showStore(ctx, store.version);
    // Not waited for: the page is there, and TizenShelf answers only when it is open.
    void checkReady(ctx, ip);
  }
  return store !== null;
}

/** The version a store built without a release has: it says nothing about its age. */
export const UNRELEASED = "0.0.1";

/** Whether a TizenShelf of this version is newer than the one here; a build without a release does not know. */
export function newerThanHere(ctx: Context, version: string): boolean {
  return !ctx.deps.version.startsWith("0.0.") && isNewer(version, ctx.deps.version);
}

/** The version on the TV, beside the one that this installer carries. */
export function beside(ctx: Context, version: string): NonNullable<InstallerState["store"]> {
  const old = version !== UNRELEASED && isNewer(ctx.deps.version, version);
  return { version, before: version, old };
}

export function showStore(ctx: Context, version: string): void {
  ctx.secret.takes = undefined;
  ctx.set({
    step: "there",
    busy: null,
    problem: null,
    store: beside(ctx, version),
    opening: null,
    refused: false
  });
}

/**
 * Whether the TV took the request to open it. Its answers after that say nothing sure: a TV that
 * answered the request showed TizenShelf and still said it was not in front.
 */
export async function open(ctx: Context, ip: string): Promise<boolean> {
  const taken = await within(
    OPEN_TIMEOUT_MS + SPARE_MS,
    ctx.deps.askForStore(ip, true, OPEN_TIMEOUT_MS)
  );
  return taken !== null;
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
  await checkReady(ctx, tv.ip);
  const now = await storeOnTv(ctx, tv.ip);
  if (ctx.state().step !== "there" || !now || !isNewer(now.version, store.before)) return;
  ctx.set({ step: "done", store: { ...store, version: now.version } });
}
