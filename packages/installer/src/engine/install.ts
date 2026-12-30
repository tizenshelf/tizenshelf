// SPDX-License-Identifier: GPL-3.0-only
// Step 4: sign the store with the certificate, send it to the TV and install it.

import * as crypto from "node:crypto";
import { SDK_TOOLS } from "./handoff";
import { addressMoved } from "./developer-mode";
import { installedHere, keepKey, leaveKey, markInstalled, onKeptKey } from "./store";
import { mayRenew } from "./repair";
import { newerThanHere, storeOnTv } from "./there";
import type { InstallerString } from "@tizenshelf/core/dist/installer-strings";
import { PACKED_APP_ID } from "@tizenshelf/core/dist/package-id";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { words, type Context, type Problem } from "./types";

export const PACKAGE_ID = "TizenShelf";
const PUSH_TIMEOUT_MS = 30000;
const INSTALL_TIMEOUT_MS = 180000;
const PROGRESS_EVERY_MS = 250;
const LIST_TIMEOUT_MS = 15000;

const CANCELLED: Problem = { code: "INSTALL_CANCELLED", words: words("fail_cancelled_body") };

/** The busy lines during which the install can still stop with nothing on the TV. */
export const STOPPABLE: InstallerString[] = [
  "install_looking",
  "install_phase_signing",
  "install_phase_send"
];

/**
 * Stops the install while that leaves the TV as it was: while looking at the TV's list, while signing (nothing on the TV yet) and
 * while sending (the half-sent file is overwritten with nothing, as after every push). Once the TV
 * installs, it does not stop, so the request is ignored then.
 */
export function cancel(ctx: Context): void {
  const { step, busy } = ctx.state();
  if (step === "install" && busy && STOPPABLE.includes(busy.key)) ctx.secret.cancel = true;
}

// Read through a call: the flag changes while the install awaits, which the type checker cannot see.
function cancelled(ctx: Context): boolean {
  return ctx.secret.cancel === true;
}

function stopIfCancelled(ctx: Context): void {
  if (cancelled(ctx)) throw Object.assign(new Error("cancelled"), { code: CANCELLED.code });
}

/**
 * What the TV refused or what broke the connection, each with what to do. Developer Mode was
 * verified a moment before, so a lost connection names what changes in between: the TV went to
 * sleep or off the network, the network was too slow, or another client took the TV's one
 * connection.
 */
const KNOWN: Partial<Record<string, InstallerString>> = {
  INSTALL_REFUSED_AUTHOR: "fail_other_cert_body",
  INSTALL_REFUSED_CERT: "fail_cert_body",
  INSTALL_REFUSED_PLATFORM: "fail_platform_body",
  INSTALL_STAGING_FAILED: "fail_space_body",
  SDB_UNREACHABLE: "fail_unreachable_body",
  SDB_TIMEOUT: "fail_timeout_body",
  SDB_CLOSED: "fail_closed_body"
};

function failure(code: string, line: string): Problem {
  const known = KNOWN[code];
  if (known) return { code, words: words(known) };
  return { code, words: line ? words("fail_install_said", line) : words("fail_install") };
}

/**
 * Whether the TV lists TizenShelf, and apps that one installed (sdbd's `vd_applist`, one block per
 * app with its `app_tizen_id`). The list has no author, so this alone does not say whose they are;
 * null when the TV does not answer.
 */
export async function onTv(
  ctx: Context,
  host: string
): Promise<{ store: boolean; apps: boolean } | null> {
  try {
    const output = await ctx.deps.sdbShell("0 vd_applist", {
      host,
      timeoutMs: LIST_TIMEOUT_MS,
      attempts: 1
    });
    const ids = [...output.matchAll(/app_tizen_id\s*=\s*([\w.]+)/g)].map((match) => match[1]);
    return {
      store: ids.includes(PACKAGE_ID + ".App"),
      apps: ids.some((id) => PACKED_APP_ID.test(id))
    };
  } catch {
    return null;
  }
}

/** Whether the TV lists TizenShelf; null when it does not answer. */
export async function listed(ctx: Context, host: string): Promise<boolean | null> {
  return (await onTv(ctx, host))?.store ?? null;
}

/**
 * A TizenShelf on the TV that is newer than the one here stays: the TV would take the older one over it,
 * and the data of the newer one is not made for that. A TV that is silent now may have said it before.
 */
export async function newerOnTv(ctx: Context, host: string): Promise<Problem | null> {
  const before = ctx.state().store?.version;
  const now = (await storeOnTv(ctx, host))?.version;
  const version = now ?? (before && (await listed(ctx, host)) !== false ? before : undefined);
  if (!version || !newerThanHere(ctx, version)) return null;
  return { code: "STORE_NEWER", words: words("fail_newer_body", version) };
}

/**
 * Whether a refusal may be about another certificate, though the TV does not say so: Tizen 4.0 answers
 * "install failed[118012]" and 3.0 "install failed[118]", without a reason. With a TizenShelf on the TV
 * the person is asked whether to replace it, as where the TV gives the reason.
 */
async function refusedAsOther(
  ctx: Context,
  host: string,
  code: string | null,
  line: string
): Promise<boolean> {
  if (code !== "INSTALL_FAILED" && code !== "INSTALL_REFUSED_CERT") return false;
  return /\[\s*118(012)?\s*\]\s*$/.test(line) && (await listed(ctx, host)) === true;
}

/** Where the sending and then the install end in the share; the certificate of the hand-off is the rest. */
const SENT = 0.2;
const INSTALLED = 0.9;

/** Moves the share on with the TV's own lines, "installing[42]", which may come in pieces. */
function tvProgress(ctx: Context): (text: string) => void {
  let seen = "";
  return function (text) {
    seen += text;
    const { progress } = ctx.state();
    const percent = /.*installing\[(\d+)\]/s.exec(seen)?.[1];
    if (!progress || percent === undefined) return;
    const share = SENT + ((INSTALLED - SENT) * Math.min(100, Number(percent))) / 100;
    if (share > progress.share) ctx.set({ progress: { ...progress, share } });
  };
}

/** Asks the TV to install the store that is staged on it; what it refused, or null. */
async function installStaged(
  ctx: Context,
  host: string,
  staged: string,
  identity: SigningIdentity
): Promise<Problem | null> {
  // Written before the TV installs: an app killed while the TV installs finds this copy as its own
  // when it is opened again, and installs over it instead of offering to remove it.
  markInstalled(ctx.deps.dir, host);
  // (the share stays where the sending left it, and the TV's own count moves it on)
  ctx.set({ busy: words("install_phase_install") });
  const result = await ctx.deps.packageCommand("0 vd_appinstall " + PACKAGE_ID + " " + staged, {
    host,
    timeoutMs: INSTALL_TIMEOUT_MS,
    onOutput: tvProgress(ctx)
  });
  if (result.ok) {
    await keepKey(ctx, identity);
    return null;
  }
  const author =
    result.code === "INSTALL_REFUSED_AUTHOR" ||
    (await refusedAsOther(ctx, host, result.code, result.line));
  // A certificate of another key says nothing of the kept one, nor does one that the TV finds bad.
  if (author && onKeptKey(ctx)) leaveKey(ctx);
  if (!author) return failure(result.code ?? "INSTALL_FAILED", result.line);
  markInstalled(ctx.deps.dir, host, false);
  return failure("INSTALL_REFUSED_AUTHOR", "");
}

/** Removes the TizenShelf on the TV; why it is still there, or null. */
async function remove(ctx: Context, host: string): Promise<Problem | null> {
  ctx.set({ busy: words("install_removing"), progress: null });
  const result = await ctx.deps.packageCommand("0 vd_appuninstall " + PACKAGE_ID, {
    host,
    timeoutMs: INSTALL_TIMEOUT_MS
  });
  // The list decides: some TVs answer that it went and keep it, others fail as it is gone already.
  const there = await listed(ctx, host);
  if (there === false) return null;
  const code = result.code ?? "";
  // A lost connection says more than "the TV kept it".
  if (code.startsWith("SDB_") && KNOWN[code]) return failure(code, "");
  if (there === null) return failure("SDB_UNREACHABLE", "");
  return { code: "REMOVE_FAILED", words: words("fail_remove_body") };
}

/**
 * Signs the bundled store with the certificate in hand, sends it and installs it. `mayRemove`: the
 * person agreed that the TizenShelf on the TV goes. It goes only once the TV has refused the new one
 * because of its author; after any other refusal it is still there.
 */
async function put(
  ctx: Context,
  host: string,
  identity: SigningIdentity,
  mayRemove: boolean
): Promise<boolean> {
  ctx.secret.cancel = false;
  ctx.set({ busy: words("install_looking"), problem: null, progress: null });
  // With the yes to the removal the data goes anyway: what the TV says of its version stops nothing.
  const newer = mayRemove ? null : await newerOnTv(ctx, host);
  if (newer) {
    ctx.set({ busy: null, problem: newer });
    return false;
  }
  let lastTick = 0;
  // Every app can read the shared folder: a fixed name would let one keep a signed store to put back later.
  const staged = SDK_TOOLS + crypto.randomBytes(16).toString("hex") + ".wgt";
  let sending = false;
  try {
    ctx.set({ busy: words("install_phase_signing"), problem: null, progress: null });
    const signed = await ctx.deps.signWidget(await ctx.deps.readWidget(), identity);
    const send = async (): Promise<void> => {
      ctx.set({ busy: words("install_phase_send") });
      await ctx.deps.sdbPush(signed, staged, {
        host,
        timeoutMs: PUSH_TIMEOUT_MS,
        onProgress: function (sent, total) {
          stopIfCancelled(ctx);
          // The page is told four times a second, and at the end.
          const now = Date.now();
          if (sent < total && now - lastTick < PROGRESS_EVERY_MS) return;
          lastTick = now;
          ctx.set({ progress: { sent, total, share: (SENT * sent) / Math.max(1, total) } });
        }
      });
      stopIfCancelled(ctx);
    };
    stopIfCancelled(ctx);
    sending = true;
    await send();
    let problem = await installStaged(ctx, host, staged, identity);
    if (mayRemove && problem?.code === "INSTALL_REFUSED_AUTHOR") {
      // The TV may have deleted the file that it refused: the new one is there again before the old one goes.
      await send();
      problem = (await remove(ctx, host)) ?? (await installStaged(ctx, host, staged, identity));
    }
    if (problem) {
      ctx.set({ busy: null, progress: null, problem, renews: mayRenew(ctx) });
      return false;
    }
    // Busy until the handoff ends: a phone keeps the app awake only while there is work.
    ctx.set({ busy: words("handoff_sending"), problem: null, step: "handoff" });
    return true;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    ctx.set({
      busy: null,
      progress: null,
      problem:
        code === CANCELLED.code
          ? CANCELLED
          : failure(
              typeof code === "string" ? code : "INSTALL_FAILED",
              error instanceof Error ? error.message : ""
            )
    });
    return false;
  } finally {
    // sdb cannot delete a file, so the copy is overwritten with nothing.
    if (sending) {
      await ctx.deps
        .sdbPush(Buffer.alloc(0), staged, {
          host,
          timeoutMs: PUSH_TIMEOUT_MS,
          onProgress: () => undefined
        })
        .catch(() => undefined);
    }
  }
}

/**
 * Installs the store. True when the TV says it is installed; the state is then at work still, for the
 * handoff that follows. A TizenShelf already on the TV that this certificate did not install was signed
 * by another author (every certificate here has its own key), and the TV would refuse: the
 * person is asked first, before the wait.
 */
export async function install(ctx: Context): Promise<boolean> {
  const { tv, step } = ctx.state();
  const identity = ctx.secret.identity;
  if (step !== "install" || !tv || !identity) return false;
  if (addressMoved(ctx)) return false;
  const host = tv.ip;
  ctx.secret.cancel = false;
  if (!installedHere(ctx.deps.dir, host)) {
    ctx.set({ busy: words("install_looking"), problem: null, progress: null });
    const there = await listed(ctx, host);
    if (cancelled(ctx)) {
      ctx.set({ busy: null, problem: CANCELLED });
      return false;
    }
    if (there) {
      ctx.set({
        busy: null,
        problem: failure("INSTALL_REFUSED_AUTHOR", ""),
        renews: mayRenew(ctx)
      });
      return false;
    }
  }
  return put(ctx, host, identity, false);
}

/** Installs the store once the person agreed that the TizenShelf of another certificate may go. */
export async function replace(ctx: Context): Promise<boolean> {
  const { tv, step, problem } = ctx.state();
  const identity = ctx.secret.identity;
  if (step !== "install" || !tv || !identity) return false;
  if (problem?.code !== "INSTALL_REFUSED_AUTHOR" && problem?.code !== "REMOVE_FAILED") return false;
  if (addressMoved(ctx)) return false;
  return put(ctx, tv.ip, identity, true);
}
