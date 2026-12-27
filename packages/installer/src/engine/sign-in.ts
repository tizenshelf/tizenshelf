// SPDX-License-Identifier: GPL-3.0-only
// Step 3: the certificate. The one this installer saved for the TV, or a new one from Samsung's sign-in.

import * as crypto from "node:crypto";
import { certificateDeviceIds, certificateNotAfter } from "@tizenshelf/core/dist/device";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { parseAccessInfo, readAuthorCsr } from "@tizenshelf/core/dist/samsung-cert";
import { askCsr, handoff } from "./handoff";
import { listed } from "./install";
import { showRepair } from "./repair";
import { forgetIdentity, fromPlain, isRenewal, loadIdentity, saveIdentity } from "./store";
import { words, type Context, type Problem, type Words } from "./types";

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
const REINSTALL_NOTICE = words("sign_in_reinstall");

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

/**
 * Takes the certificate in hand. A renewal installs nothing (the author key is on the TV, so
 * nothing can be signed here): it goes to the store at once.
 */
async function useIdentity(ctx: Context, identity: SigningIdentity): Promise<void> {
  const until = validUntil(identity);
  const renewal = isRenewal(identity);
  ctx.secret.identity = identity;
  const rows = ctx.state().rows.filter((row) => row.id !== "certificate");
  rows.push({ id: "certificate", ok: true });
  ctx.set({
    identity: { validUntil: until ? until.toISOString() : null, renewal },
    signInUrl: null,
    problem: null,
    rows,
    step: renewal ? "handoff" : "install"
  });
  if (renewal) await handoff(ctx);
}

/**
 * The sign-in step; `notices` says what a new certificate costs, where that was not said before it,
 * `problem` why the last one is gone.
 */
function toSignIn(ctx: Context, notices: Words[], problem: Problem | null = null): void {
  ctx.set({
    step: "sign-in",
    busy: null,
    identity: null,
    signInUrl: signInUrl(crypto.randomBytes(16).toString("hex")),
    notices,
    problem
  });
}

/**
 * Asks for Samsung's sign-in: for a new key, or for a renewal when the person chose that and the store on
 * the TV gave a request for its key. A store that gave none has to be removed for a new key: the person
 * is warned first. A TizenShelf that only the TV's list names is a choice too: the page "repair".
 */
async function askForSignIn(ctx: Context, host: string): Promise<void> {
  const { repair } = ctx.state();
  ctx.secret.identity = null;
  ctx.secret.authorCsr = null;
  if (repair === "install") {
    toSignIn(ctx, []);
    return;
  }
  ctx.set({ busy: words("install_looking") });
  const there = await listed(ctx, host);
  if (there === false) {
    toSignIn(ctx, []);
    return;
  }
  if (repair === null) {
    if (there) showRepair(ctx);
    else toSignIn(ctx, [REINSTALL_NOTICE]);
    return;
  }
  const answer = await askCsr(ctx);
  // Only a request for TizenShelf, signed by its own key, goes to Samsung.
  ctx.secret.authorCsr = answer === null ? null : readAuthorCsr(answer);
  if (ctx.secret.authorCsr) toSignIn(ctx, []);
  else if (there) ctx.set({ step: "warning", busy: null, identity: null, problem: null });
  else toSignIn(ctx, [REINSTALL_NOTICE]);
}

/** The person read the warning and wants a new certificate. */
export function signInAnew(ctx: Context): void {
  ctx.set({ repair: "install" });
  toSignIn(ctx, []);
}

/**
 * The certificate in hand can no longer be used, for the reason in `problem`: it is dropped, and the
 * sign-in for another one is open. A renewal goes on with the request that the store gave for its
 * key; after a restart of the installer that request is gone, and the check asks the store again.
 */
export function certificateLost(ctx: Context, problem: Problem): void {
  const { tv, identity } = ctx.state();
  if (tv) forgetIdentity(ctx.deps.dir, tv.ip);
  ctx.secret.identity = null;
  if (identity?.renewal && !ctx.secret.authorCsr) {
    ctx.set({ step: "sign-in", busy: null, identity: null, signInUrl: null, notices: [], problem });
  } else toSignIn(ctx, [], problem);
}

/**
 * The certificate saved for the TV at this address, while it is valid. Another TV may have had the
 * address: once this one gave its id, a certificate that names only others is not for it.
 */
export function certificateFor(ctx: Context, ip: string): SigningIdentity | null {
  // The one in hand, where the disk did not take it.
  const saved = loadIdentity(ctx.deps.dir, ip) ?? ctx.secret.identity;
  const { duid } = ctx.state();
  const named = saved?.distributor.chain.length
    ? certificateDeviceIds(saved.distributor.chain[0])
    : [];
  if (duid && named.length && !named.includes(duid)) return null;
  const until = saved && validUntil(saved);
  return until && until.getTime() <= ctx.deps.now().getTime() ? null : saved;
}

/** Called once the TV answers: picks up the certificate saved for this TV, or asks for Samsung's sign-in. */
export async function startIdentity(ctx: Context): Promise<void> {
  const { tv, duid, repair } = ctx.state();
  if (!tv || !duid) return;
  const saved = certificateFor(ctx, tv.ip);
  // A renewed certificate has no key to install with, and one with a key is no renewal.
  if (saved && (repair === null || isRenewal(saved) === (repair === "renew"))) {
    await useIdentity(ctx, saved);
    return;
  }
  await askForSignIn(ctx, tv.ip);
}

/** The person wants a new certificate instead of the one in hand. */
export async function newCertificate(ctx: Context): Promise<void> {
  const { step, tv } = ctx.state();
  if ((step !== "install" && step !== "handoff") || !tv) return;
  forgetIdentity(ctx.deps.dir, tv.ip);
  // The person is past the choice: a TizenShelf on the TV now is the one to replace.
  if (!ctx.state().repair) ctx.set({ repair: "install" });
  await askForSignIn(ctx, tv.ip);
}

/**
 * The phone could not listen for Samsung's answer, most likely because another app holds the port.
 * The sign-in stays: refusing it would not keep the answer from that app once the person signs in
 * elsewhere, and the answer can still be pasted. The person is told both.
 */
export function signInBlocked(ctx: Context): void {
  // A problem already shown (Samsung's refusal, say) says more than this one.
  if (ctx.state().step !== "sign-in" || ctx.state().problem) return;
  ctx.set({ problem: { code: "CALLBACK_PORT_BUSY", words: words("sign_in_port_body") } });
}

/** The certificate request got no answer: from the apps' own requests, and from the core's. */
const UNREACHED = ["EHOSTUNREACH", "ENOTFOUND", "CERT_REQUEST_FAILED"];

/** Samsung's answer, pasted or caught on the sign-in callback: makes the certificate for this TV. */
export async function submitAnswer(ctx: Context, text: string): Promise<void> {
  const { tv, duid } = ctx.state();
  if (ctx.state().step !== "sign-in" || !tv || !duid) return;
  const info = parseAccessInfo(text);
  if (!info) {
    ctx.set({ problem: { code: "BAD_ANSWER", words: words("paste_wrong") } });
    return;
  }
  ctx.set({ busy: words("sign_in_asking"), problem: null });
  let identity: SigningIdentity;
  try {
    const keys = {
      author: ctx.secret.authorCsr ?? (await ctx.deps.generateKeyPair()),
      distributor: await ctx.deps.generateKeyPair()
    };
    const file = await ctx.deps.requestIdentity({ ...info, duid, keys });
    identity = fromPlain(file);
    saveIdentity(ctx.deps.dir, tv.ip, identity);
    ctx.set({ busy: null });
  } catch (error) {
    const code = String((error as { code?: unknown }).code);
    ctx.set({
      busy: null,
      problem: UNREACHED.includes(code)
        ? { code: "SAMSUNG_UNREACHABLE", words: words("sign_in_unreachable_title") }
        : { code: "CERT_REFUSED", words: words("sign_in_refused_title") }
    });
    return;
  }
  await useIdentity(ctx, identity);
}
