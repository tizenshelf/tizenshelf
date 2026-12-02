// Step 4: sign the store with the certificate, send it to the TV and install it.
// Written for TizenShelf (GPL-3.0).

import * as crypto from "node:crypto";
import { finish, SDK_TOOLS } from "./handoff";
import type { Context } from "./types";

export const PACKAGE_ID = "TizenShelf";
const PUSH_TIMEOUT_MS = 30000;
const INSTALL_TIMEOUT_MS = 180000;
const PROGRESS_EVERY_MS = 250;

const REFUSALS: Record<string, string> = {
  INSTALL_REFUSED_AUTHOR:
    "The TV already has TizenShelf signed with another certificate. Delete TizenShelf on the TV (Apps, hold OK on it), then try again.",
  INSTALL_REFUSED_CERT:
    "The TV refused the certificate. It may have run out or belong to another TV: choose a new certificate and try again.",
  INSTALL_REFUSED_PLATFORM:
    "This TV's software does not accept the app. Update the TV and try again.",
  INSTALL_STAGING_FAILED: "The TV could not take the file. Free some space on the TV and try again."
};

function failure(code: string, line: string): { code: string; message: string } {
  if (REFUSALS[code]) return { code, message: REFUSALS[code] };
  if (code.startsWith("SDB_")) {
    return {
      code,
      message:
        "The connection to the TV broke. Check that Developer Mode is still on, then try again."
    };
  }
  return { code, message: "The TV could not install it" + (line ? ": " + line : "") + "." };
}

/** Signs the bundled store with the certificate in hand and installs it. True when the TV says it is installed. */
export async function install(ctx: Context): Promise<boolean> {
  const { tv, step } = ctx.state();
  const identity = ctx.secret.identity;
  if (step !== "install" || !tv || !identity) return false;
  const host = tv.ip;
  let lastTick = 0;
  // Every app can read the shared folder: a fixed name would let one keep a signed store to put back later.
  const staged = SDK_TOOLS + crypto.randomBytes(16).toString("hex") + ".wgt";
  let pushed = false;
  try {
    ctx.set({ busy: "Signing TizenShelf for your TV", problem: null, progress: null });
    const signed = await ctx.deps.signWidget(await ctx.deps.readWidget(), identity);
    ctx.set({ busy: "Sending TizenShelf to the TV" });
    pushed = true;
    await ctx.deps.sdbPush(signed, staged, {
      host,
      timeoutMs: PUSH_TIMEOUT_MS,
      onProgress: function (sent, total) {
        // A chunk is about 4 KiB: the page is told four times a second, and at the end.
        const now = Date.now();
        if (sent < total && now - lastTick < PROGRESS_EVERY_MS) return;
        lastTick = now;
        ctx.set({ progress: { sent, total } });
      }
    });
    ctx.set({ busy: "Installing on the TV", progress: null });
    const result = await ctx.deps.packageCommand("0 vd_appinstall " + PACKAGE_ID + " " + staged, {
      host,
      timeoutMs: INSTALL_TIMEOUT_MS
    });
    if (!result.ok) {
      ctx.set({ busy: null, problem: failure(result.code ?? "INSTALL_FAILED", result.line) });
      return false;
    }
    if (ctx.state().identity?.source === "new")
      ctx.set({ busy: null, problem: null, step: "handoff" });
    else finish(ctx);
    return true;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    ctx.set({
      busy: null,
      progress: null,
      problem: failure(
        typeof code === "string" ? code : "INSTALL_FAILED",
        error instanceof Error ? error.message : ""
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
