// SPDX-License-Identifier: GPL-3.0-only
// Step 3: the certificate. The one this installer saved for the TV, or a new one from Samsung's sign-in.

import * as crypto from "node:crypto";
import { certificateNotAfter } from "@tizenshelf/core/dist/device";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { parseAccessInfo } from "@tizenshelf/core/dist/samsung-cert";
import { forgetIdentity, fromPlain, loadIdentity, saveIdentity } from "./store";
import { thisDevice, type Context } from "./types";

export const CALLBACK_PORT = 4794;
const SAMSUNG_SIGN_IN =
  "https://account.samsung.com/mobile/account/check.do?serviceID=v285zxnl3h&actionID=StartOAuth2&accessToken=Y&redirect_uri=";

/**
 * Where the person's browser is sent back after the Samsung sign-in. Samsung accepts only this exact
 * address for this service, so it cannot carry a secret.
 */
export const CALLBACK_PATH = "/signin/callback";

/**
 * Samsung's sign-in address. The nonce rides in the fragment, which the browser never sends: Samsung sees
 * its registered address, and the installer tells one sign-in from the next.
 */
export function signInUrl(nonce: string): string {
  return (
    SAMSUNG_SIGN_IN + "http://localhost:" + String(CALLBACK_PORT) + CALLBACK_PATH + "#" + nonce
  );
}

/** The nonce of a sign-in address, or null. */
export function signInNonce(url: string | null): string | null {
  return /#([0-9a-f]{32})$/.exec(url ?? "")?.[1] ?? null;
}
const REINSTALL_NOTICE =
  "A new certificate means apps signed with another one (Nuvio, TizenBrew) have to be installed again.";
function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The first time a certificate of this identity stops working, or null when it cannot be read. */
export function validUntil(identity: SigningIdentity): Date | null {
  let first: number | null = null;
  for (const key of [identity.author, identity.distributor]) {
    const time = key.chain.length ? certificateNotAfter(key.chain[0]) : null;
    if (!time) return null;
    first = first === null ? time.getTime() : Math.min(first, time.getTime());
  }
  return first === null ? null : new Date(first);
}

function useIdentity(ctx: Context, identity: SigningIdentity): void {
  const until = validUntil(identity);
  ctx.secret.identity = identity;
  const rows = ctx.state().rows.filter((row) => row.id !== "certificate");
  rows.push({
    id: "certificate",
    ok: true,
    detail: "A new certificate is ready" + (until ? ", valid until " + day(until) : "")
  });
  ctx.set({
    identity: { validUntil: until ? until.toISOString() : null },
    signInUrl: null,
    problem: null,
    rows,
    step: "install"
  });
}

function askForSignIn(ctx: Context, notices: string[]): void {
  ctx.secret.identity = null;
  ctx.set({
    step: "sign-in",
    identity: null,
    signInUrl: signInUrl(crypto.randomBytes(16).toString("hex")),
    notices,
    problem: null
  });
}

/** Called once the TV answers: picks up the certificate saved for this TV, or asks for Samsung's sign-in. */
export function startIdentity(ctx: Context): void {
  const { tv, duid } = ctx.state();
  if (!tv || !duid) return;
  const saved = loadIdentity(ctx.deps.dir, tv.ip);
  const savedUntil = saved ? validUntil(saved) : null;
  if (saved && (!savedUntil || savedUntil.getTime() > ctx.deps.now().getTime())) {
    useIdentity(ctx, saved);
    return;
  }
  askForSignIn(ctx, [REINSTALL_NOTICE]);
}

/** The person wants a new certificate instead of the one in hand. */
export function newCertificate(ctx: Context): void {
  const { step, tv } = ctx.state();
  if ((step !== "install" && step !== "handoff") || !tv) return;
  forgetIdentity(ctx.deps.dir, tv.ip);
  askForSignIn(ctx, [REINSTALL_NOTICE]);
}

/**
 * The phone could not listen for Samsung's answer, most likely because another app holds the port.
 * The sign-in stays: refusing it would not keep the answer from that app once the person signs in
 * elsewhere, and the answer can still be pasted. The person is told both.
 */
export function signInBlocked(ctx: Context): void {
  // A problem already shown (Samsung's refusal, say) says more than this one.
  if (ctx.state().step !== "sign-in" || ctx.state().problem) return;
  ctx.set({
    problem: {
      code: "CALLBACK_PORT_BUSY",
      message:
        "This page cannot get Samsung's answer by itself: another app on " +
        thisDevice(ctx.state().device) +
        " may use its port, and that app can see your sign-in. If you continue, paste Samsung's answer here after you sign in."
    }
  });
}

/** Samsung's answer, pasted or caught on the sign-in callback: makes the certificate for this TV. */
export async function submitAnswer(ctx: Context, text: string): Promise<void> {
  const { tv, duid } = ctx.state();
  if (ctx.state().step !== "sign-in" || !tv || !duid) return;
  const info = parseAccessInfo(text);
  if (!info) {
    ctx.set({
      problem: {
        code: "BAD_ANSWER",
        message:
          "That is not Samsung's answer. Paste the whole address of the page after you signed in."
      }
    });
    return;
  }
  ctx.set({ busy: "Asking Samsung for the certificate", problem: null });
  try {
    const keys = {
      author: await ctx.deps.generateKeyPair(),
      distributor: await ctx.deps.generateKeyPair()
    };
    const file = await ctx.deps.requestIdentity({ ...info, duid, keys });
    const identity = fromPlain(file);
    saveIdentity(ctx.deps.dir, tv.ip, identity);
    ctx.set({ busy: null });
    useIdentity(ctx, identity);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    ctx.set({
      busy: null,
      problem: {
        code: typeof code === "string" ? code : "CERT_REQUEST_FAILED",
        message:
          error instanceof Error
            ? "Samsung did not give a certificate: " + error.message
            : "Samsung did not give a certificate"
      }
    });
  }
}
