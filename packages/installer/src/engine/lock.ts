// Step 6: Developer Mode back to the TV itself. The store installs and updates through the TV's own sdbd at
// 127.0.0.1, which takes connections only from the Host PC IP the TV read when it last started. Until the
// Host PC IP is 127.0.0.1 again and the TV restarted, the store cannot install anything.
// Written for TizenShelf (GPL-3.0).

import { RESTART, thisDevice, type Context } from "./types";

const PROBE_TIMEOUT_MS = 4000;

// The TV's REST answer may give this address in either byte order; Nuvio's self-update, which reads the same
// field on real TVs, accepts both.
export const OWN_ADDRESSES = ["127.0.0.1", "1.0.0.127"];

/** Said when the person moves on without this device seeing the TV take the address. */
export const UNSEEN_NOTICE =
  "The installer did not see the TV take 127.0.0.1. TizenShelf checks it too: if it cannot install, Settings, Health check on the TV says what to do.";

/**
 * Looks at the TV: its REST answer says which Host PC IP it has, and a restart shows as this device losing
 * the sdb connection it had (the TV reads the address only when it starts). Moves to done once both say so.
 * A `quiet` check (the repeat in the background) shows no busy line.
 */
export async function checkLocked(ctx: Context, quiet = false): Promise<void> {
  const { tv, step } = ctx.state();
  if (step !== "lock" || !tv) return;
  if (!quiet) ctx.set({ busy: "Checking the TV" });
  const live = await ctx.deps.probeTv(tv.ip);
  if (!live) {
    ctx.set({
      busy: null,
      problem: {
        code: "LOCK_SILENT",
        message: "The TV does not answer. That is normal while it restarts."
      }
    });
    return;
  }
  const tvNow = { ...tv, developerMode: live.developerMode, developerIp: live.developerIp };
  if (!live.developerMode) {
    ctx.set({
      busy: null,
      tv: tvNow,
      problem: {
        code: "LOCK_OFF",
        message:
          "Developer mode is off, and TizenShelf installs apps through it. Turn it back on with Host PC IP 127.0.0.1. " +
          RESTART
      }
    });
    return;
  }
  if (!live.developerIp || !OWN_ADDRESSES.includes(live.developerIp)) {
    ctx.set({
      busy: null,
      tv: tvNow,
      problem: {
        code: "LOCK_NOT_SET",
        message:
          "The TV's Host PC IP is still " +
          (live.developerIp ?? "another address") +
          ". Set it to 127.0.0.1. " +
          RESTART
      }
    });
    return;
  }
  try {
    await ctx.deps.sdbShell("0 getduid", {
      host: tv.ip,
      timeoutMs: PROBE_TIMEOUT_MS,
      attempts: 1
    });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    // Refused or closed: the TV no longer takes this device, so it started with 127.0.0.1.
    if (code === "SDB_CLOSED" || code === "SDB_UNREACHABLE") {
      ctx.set({ busy: null, tv: tvNow, problem: null, step: "done" });
      return;
    }
    ctx.set({
      busy: null,
      tv: tvNow,
      problem: {
        code: "LOCK_SILENT",
        message: "The TV does not answer. That is normal while it restarts."
      }
    });
    return;
  }
  ctx.set({
    busy: null,
    tv: tvNow,
    problem: {
      code: "LOCK_NOT_RESTARTED",
      message:
        "The TV has 127.0.0.1 and still takes " + thisDevice(ctx.state().device) + ". " + RESTART
    }
  });
}

/** The person says the TV is set and restarted, when this device could not see it. */
export function lockedByHand(ctx: Context): void {
  if (ctx.state().step !== "lock") return;
  ctx.set({
    busy: null,
    problem: null,
    step: "done",
    notices: [...ctx.state().notices, UNSEEN_NOTICE]
  });
}
