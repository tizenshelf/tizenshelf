// SPDX-License-Identifier: GPL-3.0-only
// A TV that has TizenShelf, and the person wants it repaired. The ways that keep the apps' data come first:
// with the key on this device the store installs over the one there; else the store renews its certificate
// on its own key. A new key, for which the store has to go, stays the person's to choose.

import { certificateFor } from "./sign-in";
import { installedHere, isRenewal } from "./store";
import { words, type Context, type InstallerState } from "./types";

/** The model year of the first TVs with Tizen 4.0: an older one compares the certificate, not its key. */
const RENEWS_FROM = 2018;

/** Whether this TV takes a new certificate for the author key that it has. */
export function comparesKey(ctx: Context): boolean {
  return (ctx.state().tv?.year ?? RENEWS_FROM) >= RENEWS_FROM;
}

/** Whether to offer a renewal: not where it was tried, or where the TV would refuse what follows it. */
export function mayRenew(ctx: Context): boolean {
  return !ctx.secret.noCsr && comparesKey(ctx);
}

/** The page, with what this device knows: whether the certificate that installed TizenShelf is still here. */
export function showRepair(ctx: Context): void {
  const { tv } = ctx.state();
  if (!tv) return;
  const saved = certificateFor(ctx, tv.ip);
  const keeps = !!saved && !isRenewal(saved) && installedHere(ctx.deps.dir, tv.ip);
  // A store that did not answer may be open by now: it is asked again.
  ctx.secret.noCsr = false;
  ctx.set({
    step: "repair",
    busy: null,
    problem: null,
    identity: null,
    signInUrl: null,
    notices: [],
    repair: null,
    locked: null,
    keeps,
    renews: !keeps && mayRenew(ctx)
  });
}

/**
 * The store on the TV gave no request for its certificate, and this device has a key for the TV. Whoever
 * keeps the store silent must not get that key for it: it is used only when the person now chooses to
 * install again.
 */
export function showNoRenewal(ctx: Context): void {
  showRepair(ctx);
  ctx.secret.noCsr = true;
  ctx.set({
    keeps: true,
    renews: false,
    problem: { code: "RENEWAL_NO_ANSWER", words: words("repair_no_renewal") }
  });
}

/** Whether the person has the choice now: on its page, and where the TV wants the old copy removed. */
export function mayRepair(state: InstallerState): boolean {
  const { step, problem } = state;
  return step === "repair" || (step === "install" && problem?.code === "INSTALL_REFUSED_AUTHOR");
}

/** The person chose: on to Developer Mode, whose first check decides whether its steps are needed. */
export function startRepair(ctx: Context, repair: NonNullable<InstallerState["repair"]>): void {
  ctx.set({ step: "developer-mode", repair, opening: null, firstCheck: true, problem: null });
}
