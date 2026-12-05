// SPDX-License-Identifier: GPL-3.0-only
// Step 2: wait until the TV trusts this computer, and say in plain words why not when it does not.

import { parseDuid } from "@tizenshelf/core/dist/device";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { noAddressMessage } from "./find";
import { OWN_ADDRESSES } from "./lock";
import { RESTART, thisDevice, type Context, type Device, type Problem, type Row } from "./types";

const PROBE_TIMEOUT_MS = 4000;

/**
 * What to tell the person when the TV's sdb port does not answer this device: from the TV's REST
 * answer and how the connection failed (`failure`, the core's error code).
 */
export function explain(
  live: Tv | null,
  hostIp: string,
  device: Device = "computer",
  failure: string | null = null
): Problem {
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
        "Developer mode is off. Turn it on and enter " + hostIp + " as the Host PC IP. " + RESTART
    };
  }
  const own = live.developerIp ?? "";
  if (own === "0.0.0.0" || OWN_ADDRESSES.includes(own)) {
    return {
      code: "HOST_IP_LOCAL",
      message:
        "The TV trusts only itself (" +
        own +
        "). Change the Host PC IP to " +
        hostIp +
        ". " +
        RESTART
    };
  }
  if (live.developerIp && live.developerIp !== hostIp) {
    return {
      code: "HOST_IP_OTHER",
      message:
        // Also what a phone sees after it changed network: the TV still has its old address.
        "The TV trusts another address: " +
        live.developerIp +
        ". The address of " +
        thisDevice(device) +
        " is " +
        hostIp +
        ". Change the Host PC IP to " +
        hostIp +
        ". " +
        RESTART
    };
  }
  // The TV accepts the connection and closes it at once: it does not trust this address yet, or
  // it still holds an earlier connection.
  if (failure === "SDB_CLOSED") {
    return {
      code: "TV_CLOSES",
      message:
        "The TV trusts " +
        thisDevice(device) +
        " but does not let it connect yet. " +
        RESTART +
        " Make sure no other app or computer is connected to the TV, such as another installer or Tizen Studio."
    };
  }
  if (failure === "SDB_TIMEOUT") {
    return {
      code: "TV_NO_ANSWER",
      message:
        "The TV trusts " +
        thisDevice(device) +
        " but does not answer it. Check that both are on the same network and not on a guest network, then try again."
    };
  }
  return {
    code: "TV_NOT_RESTARTED",
    message: "Developer mode looks right. " + RESTART
  };
}

function rows(duid: string | null, problem: Problem | null): Row[] {
  if (duid) {
    return [
      { id: "developer-mode", ok: true, detail: "Developer mode is on" },
      { id: "install-service", ok: true, detail: "The TV's install service answers" }
    ];
  }
  return [
    {
      id: "developer-mode",
      ok: false,
      detail: problem ? problem.message : "Turn on Developer mode"
    },
    { id: "install-service", ok: false, detail: "Needs Developer mode first" }
  ];
}

/**
 * Asks the TV for its id over sdb; true when it answered and the next step may start. A `quiet`
 * check (the repeat in the background) shows no busy line and tries once.
 */
export async function checkDeveloperMode(ctx: Context, quiet = false): Promise<boolean> {
  const { tv } = ctx.state();
  if (!tv) return false;
  if (!quiet) ctx.set({ busy: "Checking the TV" });
  let duid: string | null = null;
  let failure: string | null = null;
  try {
    duid = parseDuid(
      await ctx.deps.sdbShell("0 getduid", {
        host: tv.ip,
        timeoutMs: PROBE_TIMEOUT_MS,
        ...(quiet ? { attempts: 1 } : {})
      })
    );
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    failure = typeof code === "string" ? code : null;
  }
  // Asked at every check: a phone that changed network has another address than the one typed in.
  const hostIp = ctx.deps.hostIpFor(tv.ip);
  if (!hostIp) {
    const problem = { code: "NO_HOST_IP", message: noAddressMessage(ctx.state().device) };
    ctx.set({ busy: null, duid: null, problem, rows: rows(null, problem) });
    return false;
  }
  if (duid) {
    ctx.set({ busy: null, hostIp, duid, problem: null, rows: rows(duid, null) });
    return true;
  }
  const live = await ctx.deps.probeTv(tv.ip);
  const problem = explain(live, hostIp, ctx.state().device, failure);
  ctx.set({ busy: null, hostIp, duid: null, problem, rows: rows(null, problem) });
  return false;
}

/**
 * Whether this device's address on the TV's network changed since Developer Mode was set (a phone
 * that switched Wi-Fi, a new lease). The TV trusts only the address it was given, so the person is
 * taken back to Developer Mode with the new one; the certificate in hand is kept.
 */
export function addressMoved(ctx: Context): boolean {
  const { tv, hostIp } = ctx.state();
  if (!tv) return false;
  const now = ctx.deps.hostIpFor(tv.ip);
  if (now === hostIp) return false;
  ctx.set({
    step: "developer-mode",
    busy: null,
    progress: null,
    duid: null,
    hostIp: now ?? hostIp,
    problem: now ? null : { code: "NO_HOST_IP", message: noAddressMessage(ctx.state().device) }
  });
  return true;
}
