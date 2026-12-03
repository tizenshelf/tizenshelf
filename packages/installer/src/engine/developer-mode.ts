// Step 2: wait until the TV trusts this computer, and say in plain words why not when it does not.
// Written for TizenShelf (GPL-3.0).

import { parseDuid } from "@tizenshelf/core/dist/device";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { thisDevice, type Context, type Device, type Problem, type Row } from "./types";

const PROBE_TIMEOUT_MS = 4000;

/** What to tell the person when the TV's sdb port does not answer this device. */
export function explain(live: Tv | null, hostIp: string, device: Device = "computer"): Problem {
  if (!live) {
    return {
      code: "TV_SILENT",
      message:
        "The TV does not answer. Check that it is on and on the same network as " +
        thisDevice(device) +
        "."
    };
  }
  if (!live.developerMode) {
    return {
      code: "DEVELOPER_MODE_OFF",
      message:
        "Developer Mode is off. Turn it on, enter " +
        hostIp +
        " as the Host PC IP, then restart the TV."
    };
  }
  if (live.developerIp === "127.0.0.1" || live.developerIp === "0.0.0.0") {
    return {
      code: "HOST_IP_LOCAL",
      message:
        "The TV trusts only itself (" +
        live.developerIp +
        "). Change the Host PC IP to " +
        hostIp +
        ", then restart the TV."
    };
  }
  if (live.developerIp && live.developerIp !== hostIp) {
    return {
      code: "HOST_IP_OTHER",
      message:
        "The TV trusts another computer: " +
        live.developerIp +
        ". Change the Host PC IP to " +
        hostIp +
        ", then restart the TV."
    };
  }
  return {
    code: "TV_NOT_RESTARTED",
    message:
      "Developer Mode looks right. Restart the TV (hold the power button until the Samsung logo appears)."
  };
}

function rows(duid: string | null, problem: Problem | null): Row[] {
  if (duid) {
    return [
      { id: "developer-mode", ok: true, detail: "Developer Mode is on" },
      { id: "install-service", ok: true, detail: "The TV's install service answers" }
    ];
  }
  return [
    {
      id: "developer-mode",
      ok: false,
      detail: problem ? problem.message : "Turn on Developer Mode"
    },
    { id: "install-service", ok: false, detail: "Needs Developer Mode first" }
  ];
}

/**
 * Asks the TV for its id over sdb; true when it answered and the next step may start. A `quiet`
 * check (the repeat in the background) shows no busy line and tries once.
 */
export async function checkDeveloperMode(ctx: Context, quiet = false): Promise<boolean> {
  const { tv, hostIp } = ctx.state();
  if (!tv || !hostIp) return false;
  if (!quiet) ctx.set({ busy: "Checking the TV" });
  let duid: string | null = null;
  try {
    duid = parseDuid(
      await ctx.deps.sdbShell("0 getduid", {
        host: tv.ip,
        timeoutMs: PROBE_TIMEOUT_MS,
        ...(quiet ? { attempts: 1 } : {})
      })
    );
  } catch {
    duid = null;
  }
  if (duid) {
    ctx.set({ busy: null, duid, problem: null, rows: rows(duid, null) });
    return true;
  }
  const problem = explain(await ctx.deps.probeTv(tv.ip), hostIp, ctx.state().device);
  ctx.set({ busy: null, duid: null, problem, rows: rows(null, problem) });
  return false;
}
