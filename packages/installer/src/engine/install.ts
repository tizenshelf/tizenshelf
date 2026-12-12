// SPDX-License-Identifier: GPL-3.0-only
// Step 4: sign the store with the certificate, send it to the TV and install it.

import * as crypto from "node:crypto";
import { SDK_TOOLS } from "./handoff";
import { addressMoved } from "./developer-mode";
import { installedHere, markInstalled } from "./store";
import { thisDevice, type Context, type Device } from "./types";

export const PACKAGE_ID = "TizenShelf";
const PUSH_TIMEOUT_MS = 30000;
const INSTALL_TIMEOUT_MS = 180000;
const PROGRESS_EVERY_MS = 250;
const LIST_TIMEOUT_MS = 15000;

const SIGNING = "Signing TizenShelf for your TV";
const SENDING = "Sending TizenShelf to the TV";
const LOOKING = "Looking at what the TV has installed";
const CANCELLED_MESSAGE = "Stopped before anything was installed. The TV is as it was.";

/**
 * Stops the install while that leaves the TV as it was: while looking at the TV's list, while signing (nothing on the TV yet) and
 * while sending (the half-sent file is overwritten with nothing, as after every push). Once the TV
 * installs, it does not stop, so the request is ignored then.
 */
export function cancel(ctx: Context): void {
  const { step, busy } = ctx.state();
  if (step === "install" && (busy === LOOKING || busy === SIGNING || busy === SENDING))
    ctx.secret.cancel = true;
}

// Read through a call: the flag changes while the install awaits, which the type checker cannot see.
function cancelled(ctx: Context): boolean {
  return ctx.secret.cancel === true;
}

function stopIfCancelled(ctx: Context): void {
  if (cancelled(ctx))
    throw Object.assign(new Error(CANCELLED_MESSAGE), { code: "INSTALL_CANCELLED" });
}

/**
 * Said before the old TizenShelf is removed. What goes is what the store keeps in its own folder
 * on the TV (packages/store, controller.ts): settings, apps.json, identity.json, the kept packages.
 */
const REPLACE_MESSAGE =
  "TizenShelf is already on the TV, installed with another certificate, and the TV takes the new one only once that copy is removed. Removing it deletes what it keeps on the TV: its settings, its list of the apps it installed and the copies kept to undo updates. Those apps stay on the TV, but the new TizenShelf cannot update them. To update one, delete it and install it again: this deletes the app's data, such as its sign-ins.";

const REFUSALS: Record<string, string> = {
  INSTALL_REFUSED_AUTHOR: REPLACE_MESSAGE,
  INSTALL_REFUSED_CERT:
    "The TV refused the certificate. It may have run out or belong to another TV: choose a new certificate and try again.",
  INSTALL_REFUSED_PLATFORM:
    "This TV's software does not accept the app. Update the TV and try again.",
  INSTALL_STAGING_FAILED: "The TV could not take the file. Free some space on the TV and try again."
};

/**
 * What broke the connection, and what to do. Developer Mode was verified a moment before, so
 * these name what changes in between: the TV went to sleep or off the network, the network was
 * too slow, or another client took the TV's one connection.
 */
function connectionLost(code: string, device: Device): string | null {
  const here = thisDevice(device);
  if (code === "SDB_UNREACHABLE") {
    return (
      "The TV stopped answering " +
      here +
      ". Make sure the TV is on and " +
      here +
      " is still on the same network, then try again."
    );
  }
  if (code === "SDB_TIMEOUT") {
    return (
      "The TV took too long to answer. Keep the TV on and try again; if it happens again, bring " +
      here +
      " closer to the Wi-Fi router."
    );
  }
  if (code === "SDB_CLOSED") {
    return "The TV closed the connection. If another app or computer is connected to the TV, such as Tizen Studio or another installer, close it, then try again.";
  }
  return null;
}

function failure(code: string, line: string, device: Device): { code: string; message: string } {
  if (REFUSALS[code]) return { code, message: REFUSALS[code] };
  const lost = connectionLost(code, device);
  if (lost) return { code, message: lost };
  return { code, message: "The TV could not install it" + (line ? ": " + line : "") + "." };
}

/**
 * Whether the TV lists TizenShelf (sdbd's `vd_applist`, one block per app with its
 * `app_tizen_id`). The list has no author, so this alone does not say whose it is; false when the
 * TV does not answer.
 */
async function listed(ctx: Context, host: string): Promise<boolean> {
  try {
    const output = await ctx.deps.sdbShell("0 vd_applist", {
      host,
      timeoutMs: LIST_TIMEOUT_MS,
      attempts: 1
    });
    return new RegExp("app_tizen_id\\s*=\\s*" + PACKAGE_ID + "\\.App\\b").test(output);
  } catch {
    return false;
  }
}

/**
 * Signs the bundled store with the certificate in hand and installs it. True when the TV says it
 * is installed. A TizenShelf already on the TV that this certificate did not install was signed
 * by another author (every certificate here has its own key), and the TV would refuse: the
 * person is asked first, before the wait.
 */
export async function install(ctx: Context, checked = false): Promise<boolean> {
  const { tv, step } = ctx.state();
  const identity = ctx.secret.identity;
  if (step !== "install" || !tv || !identity) return false;
  if (addressMoved(ctx)) return false;
  const host = tv.ip;
  ctx.secret.cancel = false;
  if (!checked && !installedHere(ctx.deps.dir, host)) {
    ctx.set({ busy: LOOKING, problem: null, progress: null });
    const there = await listed(ctx, host);
    if (cancelled(ctx)) {
      ctx.set({ busy: null, problem: { code: "INSTALL_CANCELLED", message: CANCELLED_MESSAGE } });
      return false;
    }
    if (there) {
      ctx.set({
        busy: null,
        problem: { code: "INSTALL_REFUSED_AUTHOR", message: REPLACE_MESSAGE }
      });
      return false;
    }
  }
  let lastTick = 0;
  // Every app can read the shared folder: a fixed name would let one keep a signed store to put back later.
  const staged = SDK_TOOLS + crypto.randomBytes(16).toString("hex") + ".wgt";
  let pushed = false;
  try {
    ctx.set({ busy: SIGNING, problem: null, progress: null });
    const signed = await ctx.deps.signWidget(await ctx.deps.readWidget(), identity);
    stopIfCancelled(ctx);
    ctx.set({ busy: SENDING });
    pushed = true;
    await ctx.deps.sdbPush(signed, staged, {
      host,
      timeoutMs: PUSH_TIMEOUT_MS,
      onProgress: function (sent, total) {
        stopIfCancelled(ctx);
        // The page is told four times a second, and at the end.
        const now = Date.now();
        if (sent < total && now - lastTick < PROGRESS_EVERY_MS) return;
        lastTick = now;
        ctx.set({ progress: { sent, total } });
      }
    });
    stopIfCancelled(ctx);
    // Written before the TV installs: an app killed while the TV installs finds this copy as its own
    // when it is opened again, and installs over it instead of offering to remove it.
    markInstalled(ctx.deps.dir, host);
    ctx.set({ busy: "Installing on the TV", progress: null });
    const result = await ctx.deps.packageCommand("0 vd_appinstall " + PACKAGE_ID + " " + staged, {
      host,
      timeoutMs: INSTALL_TIMEOUT_MS
    });
    if (!result.ok) {
      ctx.set({
        busy: null,
        problem: failure(result.code ?? "INSTALL_FAILED", result.line, ctx.state().device)
      });
      return false;
    }
    ctx.set({ busy: null, problem: null, step: "handoff" });
    return true;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    ctx.set({
      busy: null,
      progress: null,
      problem:
        code === "INSTALL_CANCELLED"
          ? { code, message: CANCELLED_MESSAGE }
          : failure(
              typeof code === "string" ? code : "INSTALL_FAILED",
              error instanceof Error ? error.message : "",
              ctx.state().device
            )
    });
    return false;
  } finally {
    // sdb cannot delete a file, so the copy is overwritten with nothing.
    if (pushed) {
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

/** Removes the TizenShelf another certificate installed, once the person agreed, then installs. */
export async function replace(ctx: Context): Promise<boolean> {
  const { tv, step, problem } = ctx.state();
  if (step !== "install" || !tv || !ctx.secret.identity) return false;
  if (problem?.code !== "INSTALL_REFUSED_AUTHOR" && problem?.code !== "REMOVE_FAILED") return false;
  if (addressMoved(ctx)) return false;
  const host = tv.ip;
  ctx.set({ busy: "Removing the old TizenShelf from the TV", problem: null, progress: null });
  const result = await ctx.deps.packageCommand("0 vd_appuninstall " + PACKAGE_ID, {
    host,
    timeoutMs: INSTALL_TIMEOUT_MS
  });
  // Some TVs answer that it went and keep it listed: the list decides.
  if (!result.ok || (await listed(ctx, host))) {
    const code = result.code ?? "";
    const lost = connectionLost(code, ctx.state().device);
    ctx.set({
      busy: null,
      problem: {
        code: lost ? code : "REMOVE_FAILED",
        message:
          lost ??
          "The TV kept the old TizenShelf" +
            (result.ok ? "" : ": " + result.line) +
            ". Delete it on the TV (Apps, hold OK on TizenShelf), then try again."
      }
    });
    return false;
  }
  return install(ctx, true);
}
