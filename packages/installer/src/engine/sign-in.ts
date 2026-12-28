// SPDX-License-Identifier: GPL-3.0-only
// Step 3: the certificate. The one this installer saved for the TV, or a new one from Samsung's sign-in.

import * as crypto from "node:crypto";
import { certificateDeviceIds, certificateNotAfter, parseDuid } from "@tizenshelf/core/dist/device";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { parseAccessInfo, readAuthorCsr, type KeyPair } from "@tizenshelf/core/dist/samsung-cert";
import { sayGiven } from "./exchange";
import { PROBE_TIMEOUT_MS } from "./developer-mode";
import { askCsr, handoff } from "./handoff";
import { listed, newerOnTv, onTv } from "./install";
import { comparesKey, showNoRenewal, showRepair } from "./repair";
import {
  authorKey,
  forgetIdentity,
  forgetKey,
  hasKey,
  fromPlain,
  isRenewal,
  keptKey,
  leaveKey,
  loadIdentity,
  markInstalled,
  onKeptKey,
  saveIdentity
} from "./store";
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
    locked: null,
    problem: null,
    rows,
    step: renewal ? "handoff" : "install"
  });
  if (renewal) await handoff(ctx);
}

/**
 * The sign-in step; `notices` says what a new certificate costs, where that was not said before it,
 * `problem` why the last one is gone, `there` that TizenShelf is on the TV.
 */
function toSignIn(
  ctx: Context,
  notices: Words[],
  problem: Problem | null = null,
  there = false
): void {
  ctx.set({
    step: "sign-in",
    busy: null,
    identity: null,
    keeps: there && !!ctx.secret.keptKey,
    forKept: !!ctx.secret.keptKey,
    keyWaits: !ctx.secret.keptKey && ctx.state().repair !== "renew" && hasKey(ctx),
    locked: null,
    signInUrl: signInUrl(crypto.randomBytes(16).toString("hex")),
    notices,
    problem
  });
}

/**
 * The Developer Mode that the TV started with, which changes only when it starts again; null while the
 * TV does not let this device in.
 */
async function startedWith(ctx: Context, host: string): Promise<string | null> {
  const [live, duid] = await Promise.all([
    ctx.deps.probeTv(host),
    ctx.deps
      .sdbShell("0 getduid", { host, timeoutMs: PROBE_TIMEOUT_MS, attempts: 1 })
      .then(parseDuid, () => null)
  ]);
  return live && duid ? String(live.developerMode) + " " + (live.developerIp ?? "") : null;
}

/**
 * Asks for Samsung's sign-in: for a new key, or for a renewal when the person chose that and the store on
 * the TV gave a request for its key. A store that gave none has to be removed for a new key: the person
 * is warned first. A TizenShelf that only the TV's list names is a choice too: the page "repair".
 * `lost`: the TV had the key that this device kept, and no longer takes it.
 */
async function askForSignIn(ctx: Context, host: string, lost = false): Promise<void> {
  const { repair } = ctx.state();
  ctx.secret.identity = null;
  ctx.secret.authorCsr = null;
  if (repair === "install" && !ctx.secret.keptKey) {
    toSignIn(ctx, lost ? [REINSTALL_NOTICE] : []);
    return;
  }
  ctx.set({ busy: words("install_looking") });
  const tv = await onTv(ctx, host);
  const there = tv?.store ?? null;
  // With the kept key, TizenShelf installs over the one on the TV: there is nothing to choose.
  if (ctx.secret.keptKey) {
    toSignIn(ctx, [], null, there === true);
    return;
  }
  if (repair === null && there) {
    showRepair(ctx);
    return;
  }
  if (repair === "renew") {
    if (there !== false) {
      const started = await startedWith(ctx, host);
      const answer = await askCsr(ctx);
      // Only a request for TizenShelf, signed by its own key, goes to Samsung.
      ctx.secret.authorCsr = answer === null ? null : readAuthorCsr(answer);
      if (ctx.secret.authorCsr) {
        toSignIn(ctx, []);
        return;
      }
      // A TV that trusts this device from the OK on may be in the restart that the steps ask for: its
      // silence says nothing of the certificate. The step waits for the TV, and asks it again.
      if (started === null || (await startedWith(ctx, host)) !== started) {
        ctx.set({ step: "developer-mode", busy: null, duid: null });
        return;
      }
      ctx.secret.noCsr = true;
    }
    // Before a new key: the one that this device kept for the TV, if the person wants that.
    if (hasKey(ctx)) {
      showNoRenewal(ctx);
      return;
    }
    if (there) {
      ctx.set({ step: "warning", busy: null, identity: null, problem: null });
      return;
    }
  }
  // Apps stay on the TV when TizenShelf is deleted there: a new key cannot update them.
  toSignIn(ctx, tv && !tv.apps && !lost ? [] : [REINSTALL_NOTICE]);
}

/** The person read the warning and wants a new certificate. */
export function signInAnew(ctx: Context): void {
  leaveKey(ctx);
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
  if (problem.code === "HANDOFF_CONTESTED") forgetKey(ctx);
  ctx.secret.identity = null;
  if (identity?.renewal && !ctx.secret.authorCsr) {
    ctx.set({
      step: "sign-in",
      busy: null,
      identity: null,
      signInUrl: null,
      notices: [],
      locked: null,
      problem
    });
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

/** The sign-in step with the kept key still locked: its page says why before the device asks. */
export function waitForLock(ctx: Context, locked: "first" | "again"): void {
  ctx.set({
    keyWaits: false,
    step: "sign-in",
    busy: null,
    identity: null,
    keeps: false,
    forKept: false,
    locked,
    signInUrl: null,
    notices: [],
    problem: null
  });
}

/**
 * Asks the person to unlock the key kept for this TV, and goes on with it: to the install while its
 * certificate is valid, else to a sign-in for a new one. A key that stays locked stops the set-up
 * there: a new key is only the person's choice. "lost": there was one, and it is of no more use.
 */
async function useKeptKey(ctx: Context, ip: string): Promise<"used" | "none" | "lost"> {
  const kept = await keptKey(ctx);
  if (!kept) return "none";
  if (kept === "gone") {
    forgetKey(ctx);
    return "lost";
  }
  // It installs, also where the person asked for a renewal that the store could not give.
  if (ctx.state().repair) ctx.set({ repair: "install" });
  if (kept === "locked") {
    waitForLock(ctx, "again");
    return "used";
  }
  const until = validUntil(kept);
  if (until && until.getTime() > ctx.deps.now().getTime()) {
    // It installed the TizenShelf that may be there. It stays out of the temp folder, which has no lock.
    markInstalled(ctx.deps.dir, ip);
    ctx.secret.onKept = kept;
    await useIdentity(ctx, kept);
    return "used";
  }
  // A TV that compares the certificate itself takes no new one for the key.
  if (!comparesKey(ctx)) {
    leaveKey(ctx);
    return "lost";
  }
  ctx.secret.keptKey = keyPair(kept);
  await askForSignIn(ctx, ip);
  return "used";
}

function keyPair(identity: SigningIdentity): KeyPair {
  return { privateKeyPem: identity.author.keyPem, publicKeyDer: authorKey(identity) };
}

/**
 * Called once the TV answers: picks up the certificate for this TV, or asks for Samsung's sign-in.
 * `unlock`: the person read why and goes on, so the device may ask for its lock now.
 */
export async function startIdentity(ctx: Context, unlock = false): Promise<void> {
  const { tv, duid, repair } = ctx.state();
  if (!tv || !duid || sayGiven(ctx)) return;
  if (repair !== "renew") {
    const { step } = ctx.state();
    const newer = await newerOnTv(ctx, tv.ip);
    // The person went elsewhere meanwhile, or another check got further.
    if (ctx.state().step !== step || ctx.state().tv?.ip !== tv.ip) return;
    if (newer) {
      ctx.set({ step: "install", busy: null, identity: null, problem: newer });
      return;
    }
  }
  const saved = certificateFor(ctx, tv.ip);
  // A renewed certificate has no key to install with, and one with a key is no renewal.
  if (saved && (repair === null || isRenewal(saved) === (repair === "renew"))) {
    // The temp folder has only what this set-up made; the kept key never lies there.
    if (saved !== ctx.secret.identity) ctx.secret.madeHere = saved;
    await useIdentity(ctx, saved);
    return;
  }
  ctx.secret.keptKey = null;
  ctx.secret.noCsr = false;
  // A renewal is for the key that the store on the TV has.
  const mayKeep = repair !== "renew" && hasKey(ctx);
  if (mayKeep && !unlock) {
    waitForLock(ctx, "first");
    return;
  }
  const kept = mayKeep ? await useKeptKey(ctx, tv.ip) : "none";
  if (kept !== "used") await askForSignIn(ctx, tv.ip, kept === "lost");
}

/**
 * The person wants a new certificate instead of the one in hand, or a new key instead of the kept one.
 * Where the TV refused the certificate on the kept key, that key gets a new one first. A new key costs
 * the data of what the kept one installed: said first. The kept one goes when the TV took the new one.
 */
export async function newCertificate(ctx: Context): Promise<void> {
  const { step, tv, problem, locked } = ctx.state();
  const { identity, keptKey: renewed } = ctx.secret;
  const waits = step === "sign-in" && (!!renewed || !!locked);
  if ((step !== "install" && step !== "handoff" && !waits) || !tv) return;
  const onKept = onKeptKey(ctx);
  forgetIdentity(ctx.deps.dir, tv.ip);
  // The person is past the choice: a TizenShelf on the TV now is the one to replace.
  if (!ctx.state().repair) ctx.set({ repair: "install" });
  const refused = problem?.code === "INSTALL_REFUSED_CERT";
  if (refused && onKept && identity && !renewed && comparesKey(ctx)) {
    ctx.secret.keptKey = keyPair(identity);
    await askForSignIn(ctx, tv.ip);
    return;
  }
  const lost = onKept || waits;
  ctx.secret.keptKey = null;
  if (lost && (await listed(ctx, tv.ip)) !== false) {
    ctx.set({
      step: "warning",
      busy: null,
      identity: null,
      keeps: false,
      forKept: false,
      locked: null,
      problem: null
    });
    return;
  }
  await askForSignIn(ctx, tv.ip, lost);
}

/**
 * The phone could not listen for Samsung's answer, most likely because another app holds the port.
 * The sign-in stays: refusing it would not keep the answer from that app once the person signs in
 * elsewhere, and the answer can still be pasted. The person is told both.
 */
export function signInBlocked(ctx: Context): void {
  // A problem already shown (Samsung's refusal, say) says more than this one.
  if (ctx.state().step !== "sign-in" || ctx.state().locked || ctx.state().problem) return;
  ctx.set({ problem: { code: "CALLBACK_PORT_BUSY", words: words("sign_in_port_body") } });
}

/** The certificate request got no answer: from the apps' own requests, and from the core's. */
const UNREACHED = ["EHOSTUNREACH", "ENOTFOUND", "CERT_REQUEST_FAILED"];

/** Samsung's answer, pasted or caught on the sign-in callback: makes the certificate for this TV. */
export async function submitAnswer(ctx: Context, text: string): Promise<void> {
  const { tv, duid } = ctx.state();
  if (ctx.state().step !== "sign-in" || ctx.state().locked || !tv || !duid) return;
  const info = parseAccessInfo(text);
  if (!info) {
    ctx.set({ problem: { code: "BAD_ANSWER", words: words("paste_wrong") } });
    return;
  }
  ctx.set({ busy: words("sign_in_asking"), problem: null });
  let identity: SigningIdentity;
  try {
    const keys = {
      author: ctx.secret.authorCsr ?? ctx.secret.keptKey ?? (await ctx.deps.generateKeyPair()),
      distributor: await ctx.deps.generateKeyPair()
    };
    const file = await ctx.deps.requestIdentity({ ...info, duid, keys });
    identity = fromPlain(file);
    if (ctx.secret.keptKey) {
      ctx.secret.onKept = identity;
      forgetIdentity(ctx.deps.dir, tv.ip);
      markInstalled(ctx.deps.dir, tv.ip);
    } else {
      saveIdentity(ctx.deps.dir, tv.ip, identity);
      ctx.secret.madeHere = identity;
    }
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
