// SPDX-License-Identifier: GPL-3.0-only
// Step 2: wait until the TV trusts this computer, and say in plain words why not when it does not.

import { parseDuid } from "@tizenshelf/core/dist/device";
import type { Tv } from "@tizenshelf/core/dist/tv-discovery";
import { followTv, NO_ADDRESS } from "./find";
import { afterKeys, hasAddress, OWN_ADDRESSES, restartedInStep } from "./lock";
import { fromTheStart } from "./remote";
import { words, type Context, type Problem, type Row } from "./types";

/** How long the TV may take to say its id: it does so at once where it trusts this device. */
export const PROBE_TIMEOUT_MS = 4000;
/** What the TV started with is not what the steps ask for. */
const STARTED_WRONG = ["DEVELOPER_MODE_OFF", "HOST_IP_LOCAL", "HOST_IP_OTHER"];
const NO_ANSWER: Problem = { code: "TV_NO_ANSWER", words: words("problem_network_body") };

/**
 * What to tell the person when the TV's sdb port does not answer this device, after a restart in
 * this step: from the TV's REST answer and how the connection failed (`failure`, the core's error
 * code). The value of an address problem is the Host PC IP the TV has.
 */
function explain(live: Tv | null, hostIp: string, failure: string | null = null): Problem {
  if (!live) return { code: "TV_SILENT", words: words("dev_waiting_restart") };
  if (!live.developerMode) return { code: "DEVELOPER_MODE_OFF", words: words("dev_title") };
  const own = live.developerIp ?? "";
  if (own === "0.0.0.0" || OWN_ADDRESSES.includes(own)) {
    return { code: "HOST_IP_LOCAL", words: words("problem_address_has", "127.0.0.1") };
  }
  // Also what a phone sees after it changed network: the TV still has its old address.
  if (live.developerIp && !hasAddress(live, hostIp)) {
    return { code: "HOST_IP_OTHER", words: words("problem_address_has", live.developerIp) };
  }
  // The TV accepts the connection and closes it at once: it does not trust this address yet, or
  // it still holds an earlier connection.
  if (failure === "SDB_CLOSED") return { code: "TV_CLOSES", words: words("dev_step_restart") };
  if (failure === "SDB_TIMEOUT") return NO_ANSWER;
  return { code: "TV_NOT_RESTARTED", words: words("dev_step_restart") };
}

function rows(duid: string | null): Row[] {
  return [
    { id: "developer-mode", ok: !!duid },
    { id: "install-service", ok: !!duid }
  ];
}

/**
 * Asks the TV for its id over sdb; true when it answered and the next step may start. A `quiet`
 * check (the repeat in the background) shows no busy line and tries once.
 */
export async function checkDeveloperMode(ctx: Context, quiet = false): Promise<boolean> {
  const { tv } = ctx.state();
  if (!tv) return false;
  if (!quiet) ctx.set({ busy: words("dev_checking") });
  // The TV's REST answer and its sdb port are asked together: a TV that is gone is known from the
  // first one in 2 s, and shown then, while the sdb try still ends by itself.
  const asked: Promise<{ duid: string | null; failure: string | null }> = ctx.deps
    .sdbShell("0 getduid", {
      host: tv.ip,
      timeoutMs: PROBE_TIMEOUT_MS,
      ...(quiet ? { attempts: 1 } : {})
    })
    .then(
      (text) => ({ duid: parseDuid(text), failure: null }),
      (error: unknown) => {
        const code = (error as { code?: unknown }).code;
        return { duid: null, failure: typeof code === "string" ? code : null };
      }
    );
  const live = await ctx.deps.probeTv(tv.ip);
  // Asked at every check: a phone that changed network has another address than the one typed in.
  const hostIp = ctx.deps.hostIpFor(tv.ip);
  if (!hostIp) {
    ctx.set({ busy: null, duid: null, problem: NO_ADDRESS, rows: rows(null) });
    return false;
  }
  if (live) await followTv(ctx, true);
  else {
    ctx.set({
      busy: null,
      hostIp,
      duid: null,
      // Just after keys a real TV's REST is silent for a while: nothing to say then.
      problem: afterKeys(ctx) ? null : explain(null, hostIp),
      rows: rows(null)
    });
  }
  const restarted = restartedInStep(ctx, live);
  const { duid, failure } = await asked;
  // Let in is the proof, with or without a restart: Tizen 9 trusts a new address at OK, while its
  // REST answer still gives the one it started with.
  if (duid && live) {
    ctx.secret.duid = duid;
    ctx.set({ busy: null, hostIp, duid, problem: null, rows: rows(duid) });
    return true;
  }
  if (!live) {
    await followTv(ctx);
    return false;
  }
  // After a restart during the step, what the TV says is what it started with after the person's
  // change. Before that the steps are shown, and only a network that fails is said.
  const said = restarted
    ? explain(live, hostIp, failure)
    : failure === "SDB_TIMEOUT"
      ? NO_ANSWER
      : null;
  // Off, and nobody turned it on yet: that is what the step begins with, and its title says it.
  const problem = said?.code === "DEVELOPER_MODE_OFF" && !ctx.secret.boot?.asked ? null : said;
  const wrong = problem !== null && STARTED_WRONG.includes(problem.code);
  ctx.set({
    busy: null,
    hostIp,
    duid: null,
    problem,
    rows: rows(null),
    ...(wrong ? fromTheStart(ctx) : {})
  });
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
    problem: now ? null : NO_ADDRESS
  });
  return true;
}
