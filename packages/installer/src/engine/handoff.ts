// SPDX-License-Identifier: GPL-3.0-only
// Step 5: hand the new certificate to the store on the TV, once, over the local network, with proof.

// docs/handoff.md has the exchange. In short: the store is installed first; then the installer serves the sealed
// certificate on this computer, leaves a pointer and a descriptor in the TV's share folder (owner-only mode),
// starts (or reopens) the store, which looks for the pointer whenever its page starts the service, and the store fetches the certificate and acknowledges with an HMAC under the key. Only that
// acknowledgement ends the installation. A foreign fetch, a second fetch, a bad acknowledgement or a missing
// one means someone else may have the certificate: it is dropped and a new one is needed.

import * as crypto from "node:crypto";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { addressMoved } from "./developer-mode";
import { privateLan } from "./lan";
import { certificateLost } from "./sign-in";
import { forgetIdentity, isRenewal, keepKey, toHandoff } from "./store";
import { words, type Context, type HandoffServer } from "./types";

export const SDK_TOOLS = "/home/owner/share/tmp/sdk_tools/";
export const POINTER_PATH = SDK_TOOLS + "tizenshelf-handoff.json";
const STORE_APP_ID = "TizenShelf.App";
const PUSH_TIMEOUT_MS = 30000;
const LAUNCH_TIMEOUT_MS = 30000;
const HEX_ID_BYTES = 16;
const PUSH_ATTEMPTS = 4;
const CSR_WAIT_MS = 30000;

// The store installs and updates through the TV's own sdbd at 127.0.0.1, which answers only when the Host PC IP
// is 127.0.0.1 (the store's health check says the same). Until then the store cannot install anything.

/** The store has its certificate: it leaves the temp folder, and Developer Mode goes back to the TV (lock.ts). */
export function finish(ctx: Context): void {
  const tv = ctx.state().tv;
  if (tv) forgetIdentity(ctx.deps.dir, tv.ip);
  ctx.secret.identity = null;
  ctx.set({ busy: null, problem: null, step: "lock" });
}

/**
 * The store answered. True when it still needs the certificate as a renewal: it was on the TV all along,
 * with the one that ran out, and on its own key it takes nothing else.
 */
async function settle(
  ctx: Context,
  identity: SigningIdentity,
  answer: "acked" | "notneeded"
): Promise<boolean> {
  if (answer === "notneeded" && ctx.secret.keptKey && !isRenewal(identity)) {
    ctx.secret.identity = { ...identity, author: { ...identity.author, keyPem: "" } };
    return true;
  }
  if (answer === "acked" && isRenewal(identity)) await keepKey(ctx, identity);
  finish(ctx);
  return false;
}

/** AES-256-GCM under a fresh key, no AAD, in the shape the store's identity store reads. */
export function seal(plain: string, key: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.from(
    JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64")
    })
  );
}

/**
 * Asks the TizenShelf on the TV for a certificate request on its kept author key, over the
 * handoff's own channel: a descriptor with "want":"csr", and the store posts the request here.
 * Null when there is none to start, it does not answer in time (an older store), has no certificate, or this
 * device has no home-network address: the certificate then gets a new key.
 */
export async function askCsr(ctx: Context): Promise<string | null> {
  const { tv, hostIp } = ctx.state();
  if (!tv || !hostIp || !(ctx.deps.allowHost ?? privateLan)(hostIp)) return null;
  const host = tv.ip;
  const key = crypto.randomBytes(32);
  const serveId = crypto.randomBytes(HEX_ID_BYTES).toString("hex");
  const descriptorPath = SDK_TOOLS + crypto.randomBytes(HEX_ID_BYTES).toString("hex") + ".json";
  const push = (data: object, remote: string): Promise<void> =>
    ctx.deps.sdbPush(Buffer.from(JSON.stringify(data)), remote, {
      host,
      timeoutMs: PUSH_TIMEOUT_MS,
      mode: 0o600,
      onProgress: () => undefined
    });
  let server: HandoffServer | null = null;
  let csr: string | null = null;
  ctx.set({ busy: words("handoff_asking_csr") });
  try {
    server = await ctx.deps.serveHandoff({
      host: hostIp,
      tvIp: tv.ip,
      serveId,
      key,
      body: Buffer.alloc(0),
      ackWaitMs: ctx.deps.handoffAckMs
    });
    const base = "http://" + hostIp + ":" + String(server.port) + "/handoff/" + serveId;
    await push(
      { v: 1, want: "csr", serveId, url: base, ack: base + "/ack", key: key.toString("hex") },
      descriptorPath
    );
    await push({ v: 1, file: descriptorPath.slice(SDK_TOOLS.length) }, POINTER_PATH);
    const launched = await ctx.deps.packageCommand("0 was_execute " + STORE_APP_ID, {
      host,
      timeoutMs: LAUNCH_TIMEOUT_MS
    });
    // A TV without TizenShelf cannot start it: nobody will answer.
    if (launched.ok) {
      const timer: { id?: ReturnType<typeof setTimeout> } = {};
      csr = await Promise.race([
        server.csr,
        new Promise<null>((resolve) => {
          timer.id = setTimeout(() => {
            resolve(null);
          }, ctx.deps.csrWaitMs ?? CSR_WAIT_MS);
        })
      ]);
      clearTimeout(timer.id);
    }
    // A store that did not take the files must not find them later.
    if (csr === null) await neutralise(push, descriptorPath);
  } catch {
    csr = null;
  } finally {
    if (server) await server.close();
    ctx.set({ busy: null });
  }
  return csr === "" ? null : csr;
}

/** Serves the certificate to the TV and waits for the store's acknowledgement. */
export async function handoff(ctx: Context): Promise<void> {
  const { tv, hostIp, step } = ctx.state();
  const identity = ctx.secret.identity;
  if (step !== "handoff") return;
  if (!tv || !hostIp || !identity) {
    ctx.set({ busy: null });
    return;
  }
  if (addressMoved(ctx)) return;
  const host = tv.ip;
  const key = crypto.randomBytes(32);
  const serveId = crypto.randomBytes(HEX_ID_BYTES).toString("hex");
  const descriptorPath = SDK_TOOLS + crypto.randomBytes(HEX_ID_BYTES).toString("hex") + ".json";
  const push = (data: object, remote: string): Promise<void> =>
    ctx.deps.sdbPush(Buffer.from(JSON.stringify(data)), remote, {
      host,
      timeoutMs: PUSH_TIMEOUT_MS,
      mode: 0o600,
      onProgress: () => undefined
    });
  let server: HandoffServer | null = null;
  let pushed = false;
  let again = false;
  // sdbd serves one session at a time and the store may be using it: a push that fails is tried again.
  const pushSure = async (data: object, remote: string): Promise<void> => {
    let wait = ctx.deps.pushRetryMs ?? 1000;
    for (let attempt = 1; ; attempt += 1) {
      try {
        await push(data, remote);
        return;
      } catch (error) {
        if (attempt >= PUSH_ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
        wait *= 2;
      }
    }
  };
  if (!(ctx.deps.allowHost ?? privateLan)(hostIp)) {
    ctx.set({
      busy: null,
      problem: { code: "HANDOFF_ADDRESS", words: words("fail_handoff_address") }
    });
    return;
  }
  try {
    ctx.set({ busy: words("handoff_sending"), problem: null });
    server = await ctx.deps.serveHandoff({
      host: hostIp,
      tvIp: tv.ip,
      serveId,
      key,
      body: seal(JSON.stringify(toHandoff(identity)), key),
      ackWaitMs: ctx.deps.handoffAckMs
    });
    // The files go first, then the store is started or reopened: it looks for the pointer whenever its page
    // starts the service, so a retry finds it too, and it never races the installer's sdb session.
    const base = "http://" + hostIp + ":" + String(server.port) + "/handoff/" + serveId;
    pushed = true;
    await pushSure(
      { v: 1, serveId, url: base, ack: base + "/ack", key: key.toString("hex") },
      descriptorPath
    );
    await pushSure({ v: 1, file: descriptorPath.slice(SDK_TOOLS.length) }, POINTER_PATH);
    ctx.set({ busy: words("handoff_starting") });
    const launched = await ctx.deps.packageCommand("0 was_execute " + STORE_APP_ID, {
      host,
      timeoutMs: LAUNCH_TIMEOUT_MS
    });
    ctx.set({
      busy: words(launched.ok ? "handoff_waiting" : "handoff_waiting_open")
    });
    const timer: { id?: ReturnType<typeof setTimeout> } = {};
    const settled = [
      server.acked.then(() => "acked" as const),
      server.contested.then(() => "contested" as const),
      server.notNeeded.then(() => "notneeded" as const)
    ];
    let outcome = await Promise.race([
      ...settled,
      new Promise<"timeout">((resolve) => {
        timer.id = setTimeout(() => {
          resolve("timeout");
        }, ctx.deps.handoffWaitMs);
      })
    ]);
    clearTimeout(timer.id);
    // A fetch that finished is settled by the acknowledgement or by its own timer, not by this wait.
    if (outcome === "timeout" && server.fetched()) {
      const last: { id?: ReturnType<typeof setTimeout> } = {};
      outcome = await Promise.race([
        ...settled,
        new Promise<"contested">((resolve) => {
          last.id = setTimeout(() => {
            resolve("contested");
          }, ctx.deps.handoffAckMs + 15000);
        })
      ]);
      clearTimeout(last.id);
    }
    if (outcome === "acked" || outcome === "notneeded") {
      again = await settle(ctx, identity, outcome);
    } else if (outcome === "contested" || server.fetched()) {
      certificateLost(
        ctx,
        isRenewal(identity)
          ? { code: "RENEWAL_REFUSED", words: words("renew_refused_body") }
          : { code: "HANDOFF_CONTESTED", words: words("fail_contested_body") }
      );
    } else {
      ctx.set({
        busy: null,
        problem: { code: "HANDOFF_TIMEOUT", words: words("fail_handoff_never") }
      });
    }
    if (outcome !== "acked" && outcome !== "notneeded") await neutralise(push, descriptorPath);
  } catch {
    if (pushed) await neutralise(push, descriptorPath);
    ctx.set({
      busy: null,
      problem: { code: "HANDOFF_FAILED", words: words("fail_handoff_body") }
    });
  } finally {
    if (server) await server.close();
  }
  if (again) await handoff(ctx);
}

// The TV cannot be asked to delete a file over sdb's file service, so a descriptor that did not work is
// overwritten with an empty object: it no longer holds the key.
async function neutralise(
  push: (data: object, remote: string) => Promise<void>,
  descriptorPath: string
): Promise<void> {
  for (const remote of [descriptorPath, POINTER_PATH]) {
    try {
      await push({}, remote);
    } catch {
      // the TV is gone; nothing more can be done from here
    }
  }
}
