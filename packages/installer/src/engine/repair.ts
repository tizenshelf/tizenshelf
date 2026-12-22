// SPDX-License-Identifier: GPL-3.0-only
// A TV that has TizenShelf, and the person wants it repaired: one page says what installing it again
// does. "Install again" always installs. A certificate is renewed, with nothing installed, only when the
// person asks for that: the store on the TV says when it needs one, and the installer cannot see it.

import { certificateFor } from "./sign-in";
import { installedHere, isRenewal } from "./store";
import type { Context, InstallerState } from "./types";

/** The page, with what this device knows: whether the certificate that installed TizenShelf is still here. */
export function showRepair(ctx: Context): void {
  const { tv } = ctx.state();
  if (!tv) return;
  const saved = certificateFor(ctx, tv.ip);
  ctx.set({
    step: "repair",
    busy: null,
    problem: null,
    identity: null,
    signInUrl: null,
    notices: [],
    repair: null,
    keeps: !!saved && !isRenewal(saved) && installedHere(ctx.deps.dir, tv.ip)
  });
}

/** The person chose: on to Developer Mode, whose first check decides whether its steps are needed. */
export function startRepair(ctx: Context, repair: NonNullable<InstallerState["repair"]>): void {
  ctx.set({ step: "developer-mode", repair, opening: null, firstCheck: true });
}
