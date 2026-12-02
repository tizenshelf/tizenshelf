// Step 3: the certificate. Sign in to Samsung for a new one, or, when the person chooses it, adopt the one TizenBrew Installer left on the TV.
// Written for TizenShelf (GPL-3.0).

import * as crypto from "node:crypto";
import { certificateDeviceIds, certificateNotAfter } from "@tizenshelf/core/dist/device";
import { readPkcs12, type SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { parseAccessInfo } from "@tizenshelf/core/dist/samsung-cert";
import { issuedBy, ordered } from "./certs";
import { forgetIdentity, fromPlain, loadIdentity, saveIdentity } from "./store";
import type { Context } from "./types";

export const TIZENBREW_INSTALLER_FILE = "/home/owner/share/tizenbrewInstallerConfig.json";
export const CALLBACK_PORT = 4794;
const SAMSUNG_SIGN_IN =
  "https://account.samsung.com/mobile/account/check.do?serviceID=v285zxnl3h&actionID=StartOAuth2&accessToken=Y&redirect_uri=";

/** Where the person's browser is sent back after the Samsung sign-in; the nonce is known to this page only. */
export function callbackPath(nonce: string): string {
  return "/signin/callback/" + nonce;
}

/** Samsung's sign-in address, asking to be redirected to this computer's callback with the nonce. */
export function signInUrl(nonce: string): string {
  return SAMSUNG_SIGN_IN + "http://localhost:" + String(CALLBACK_PORT) + callbackPath(nonce);
}
const PULL_TIMEOUT_MS = 10000;
const REINSTALL_NOTICE =
  "A new certificate means apps signed with another one (Nuvio, TizenBrew) have to be installed again.";
const SHARED_NOTICE =
  "TizenBrew Installer left a certificate on this TV. TizenShelf can use it, but its copy sits in a folder every app on the TV can read, so any app could use it to replace the apps signed with it. A new certificate stays private to TizenShelf.";

type Adoption =
  | { kind: "none" }
  | { kind: "unusable"; reason: string }
  | { kind: "ok"; identity: SigningIdentity };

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

/**
 * Why a certificate cannot sign for this TV now, or null when it can: its key must match its certificates,
 * the distributor certificate must name this TV, nothing may have run out and, where `cas` is given, Samsung's
 * developer CAs must have issued the two leaves. `identity` must be ordered leaf first (see `ordered`).
 */
export function unusableReason(
  identity: SigningIdentity,
  duid: string,
  now: Date,
  cas: { author: string; distributor: string } | null
): string | null {
  const ids = certificateDeviceIds(identity.distributor.chain[0]);
  if (!ids.length) return "it does not name a TV";
  if (!ids.includes(duid)) return "it was made for another TV";
  const until = validUntil(identity);
  if (!until) return "its dates cannot be read";
  if (until.getTime() <= now.getTime()) return "it ran out on " + day(until);
  if (
    cas &&
    (!issuedBy(identity.author, cas.author) || !issuedBy(identity.distributor, cas.distributor))
  ) {
    return "it was not issued by Samsung's developer CA";
  }
  return null;
}

async function readAdoption(ctx: Context, duid: string): Promise<Adoption> {
  const tv = ctx.state().tv;
  if (!tv) return { kind: "none" };
  let file: Buffer;
  try {
    file = await ctx.deps.sdbPull(TIZENBREW_INSTALLER_FILE, {
      host: tv.ip,
      timeoutMs: PULL_TIMEOUT_MS
    });
  } catch (error) {
    // The TV's "no such file" means there is nothing to adopt. So does "You cannot pull files from
    // this path": some TVs refuse every read from the share folder, and a certificate that cannot be
    // read cannot be adopted. Any other refusal or read error is a real problem.
    const failure = error as { code?: unknown; message?: unknown };
    if (
      failure.code === "SDB_PULL_FAILED" &&
      /no such file|not exist|not found|cannot pull files from this path/i.test(
        String(failure.message)
      )
    ) {
      return { kind: "none" };
    }
    throw error;
  }
  let identity: SigningIdentity;
  try {
    const data = JSON.parse(file.toString("utf8")) as {
      authorCert?: unknown;
      distributorCert?: unknown;
      password?: unknown;
    };
    if (
      typeof data.authorCert !== "string" ||
      typeof data.distributorCert !== "string" ||
      typeof data.password !== "string"
    ) {
      return { kind: "unusable", reason: "its file is incomplete" };
    }
    identity = {
      author: readPkcs12(Buffer.from(data.authorCert, "base64"), data.password),
      distributor: readPkcs12(Buffer.from(data.distributorCert, "base64"), data.password)
    };
  } catch {
    return { kind: "unusable", reason: "its file cannot be read" };
  }
  const fixed = ordered(identity);
  if (!fixed) return { kind: "unusable", reason: "its key does not match its certificate" };
  const reason = unusableReason(fixed, duid, ctx.deps.now(), ctx.deps.adoptionCas);
  return reason ? { kind: "unusable", reason } : { kind: "ok", identity: fixed };
}

function useIdentity(ctx: Context, identity: SigningIdentity, source: "adopted" | "new"): void {
  const until = validUntil(identity);
  ctx.secret.identity = identity;
  ctx.secret.adoptable = null;
  const rows = ctx.state().rows.filter((row) => row.id !== "certificate");
  rows.push({
    id: "certificate",
    ok: true,
    detail:
      (source === "adopted"
        ? "TizenBrew Installer's certificate is used"
        : "A new certificate is ready") + (until ? ", valid until " + day(until) : "")
  });
  ctx.set({
    identity: { source, validUntil: until ? until.toISOString() : null },
    signInUrl: null,
    adoptable: false,
    problem: null,
    rows,
    step: "install"
  });
}

function askForSignIn(ctx: Context, notices: string[], adoptable: SigningIdentity | null): void {
  ctx.secret.identity = null;
  ctx.secret.adoptable = adoptable;
  ctx.set({
    step: "sign-in",
    identity: null,
    adoptable: adoptable !== null,
    signInUrl: signInUrl(crypto.randomBytes(16).toString("hex")),
    notices,
    problem: null
  });
}

/** Called once the TV answers: picks up a certificate in hand, adopts one from the TV, or asks for Samsung's sign-in. */
export async function startIdentity(ctx: Context): Promise<void> {
  const { tv, duid } = ctx.state();
  if (!tv || !duid) return;
  const saved = loadIdentity(ctx.deps.dir, tv.ip);
  const savedUntil = saved ? validUntil(saved) : null;
  if (saved && (!savedUntil || savedUntil.getTime() > ctx.deps.now().getTime())) {
    useIdentity(ctx, saved, "new");
    return;
  }
  ctx.set({ busy: "Looking for a certificate on the TV" });
  const adoption = await readAdoption(ctx, duid);
  ctx.set({ busy: null });
  if (adoption.kind === "ok") {
    // Offered, never taken by itself: its file is readable by every app on the TV.
    askForSignIn(ctx, [SHARED_NOTICE, REINSTALL_NOTICE], adoption.identity);
  } else if (adoption.kind === "unusable") {
    askForSignIn(
      ctx,
      [
        "The certificate TizenBrew Installer left on this TV cannot be used: " +
          adoption.reason +
          ".",
        REINSTALL_NOTICE
      ],
      null
    );
  } else {
    askForSignIn(ctx, [], null);
  }
}

/** The person chose TizenBrew Installer's certificate over a new one. */
export function adopt(ctx: Context): void {
  const identity = ctx.secret.adoptable;
  if (ctx.state().step !== "sign-in" || !identity) return;
  useIdentity(ctx, identity, "adopted");
}

/** The person wants a new certificate although the adopted one works. */
export function newCertificate(ctx: Context): void {
  const { step, tv } = ctx.state();
  if ((step !== "install" && step !== "handoff") || !tv) return;
  forgetIdentity(ctx.deps.dir, tv.ip);
  askForSignIn(ctx, [REINSTALL_NOTICE], null);
}

/**
 * The phone could not listen for Samsung's answer: another app holds the port and would get the
 * sign-in instead, so the sign-in is taken away until the person tries again.
 */
export function signInBlocked(ctx: Context): void {
  if (ctx.state().step !== "sign-in") return;
  ctx.set({
    signInUrl: null,
    problem: {
      code: "CALLBACK_PORT_BUSY",
      message:
        "Another app on this phone is using the port that Samsung's sign-in answers on, so it could catch your sign-in. Close other apps or restart the phone, then try again."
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
    useIdentity(ctx, identity, "new");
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
