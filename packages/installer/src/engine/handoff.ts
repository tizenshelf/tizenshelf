// SPDX-License-Identifier: GPL-3.0-only
// Step 5: hand the new certificate to the store on the TV, once, over the local network, with proof.

// docs/handoff.md has both exchanges. A certificate with its author key goes in the second (exchange.ts).
// Here is the first, for what holds no author key: the store's certificate request, and the renewal that
// Samsung made for it. The installer serves the renewal on this device, sealed, leaves a pointer and a
// descriptor in the TV's share folder (owner-only mode) and starts (or reopens) the store, which looks for the
// pointer whenever its page starts the service. Only an acknowledgement with an HMAC under the key ends it.

import * as crypto from "node:crypto";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { addressMoved } from "./developer-mode";
import { giveCertificate } from "./exchange";
import { privateLan } from "./lan";
import { certificateLost } from "./sign-in";
import { clearSecrets, forgetIdentity, isRenewal, keepKey, rememberTv, toHandoff } from "./store";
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
  if (tv) {
    forgetIdentity(ctx.deps.dir, tv.ip);
    rememberTv(ctx.deps.dir, tv);
  }
  clearSecrets(ctx);
  ctx.set({ busy: null, progress: null, problem: null, step: "lock" });
}

/** AES-256-GCM, no AAD, in the shape the store's identity store reads. */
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
 * The two files that tell the store where to ask, owner-only: a descriptor under a random name, then the
 * pointer to it. sdbd serves one session at a time and the store may be using it: a push that fails is
 * tried again.
 */
export function leaveOnTv(
  ctx: Context,
  host: string,
  attempts = PUSH_ATTEMPTS
): {
  leave(descriptor: object): Promise<void>;
  /** Starts or reopens the store; false when the TV did not say that it did. */
  start(): Promise<boolean>;
  /** Empties both: sdb cannot delete a file, and a later store must not find them. */
  clear(): Promise<void>;
} {
  const descriptorPath = SDK_TOOLS + crypto.randomBytes(HEX_ID_BYTES).toString("hex") + ".json";
  const push = (data: object, remote: string): Promise<void> =>
    ctx.deps.sdbPush(Buffer.from(JSON.stringify(data)), remote, {
      host,
      timeoutMs: PUSH_TIMEOUT_MS,
      mode: 0o600,
      onProgress: () => undefined
    });
  const pushSure = async (data: object, remote: string): Promise<void> => {
    let wait = ctx.deps.pushRetryMs ?? 1000;
    for (let attempt = 1; ; attempt += 1) {
      try {
        await push(data, remote);
        return;
      } catch (error) {
        if (attempt >= attempts) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
        wait *= 2;
      }
    }
  };
  return {
    leave: async (descriptor) => {
      await pushSure(descriptor, descriptorPath);
      await pushSure({ v: 1, file: descriptorPath.slice(SDK_TOOLS.length) }, POINTER_PATH);
    },
    start: async () => {
      const launched = await ctx.deps.packageCommand("0 was_execute " + STORE_APP_ID, {
        host,
        timeoutMs: LAUNCH_TIMEOUT_MS
      });
      return launched.ok;
    },
    clear: async () => {
      for (const remote of [descriptorPath, POINTER_PATH]) {
        try {
          await push({}, remote);
        } catch {
          // the TV is gone; nothing more can be done from here
        }
      }
    }
  };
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
  const key = crypto.randomBytes(32);
  const serveId = crypto.randomBytes(HEX_ID_BYTES).toString("hex");
  const files = leaveOnTv(ctx, tv.ip, 1);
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
    await files.leave({
      v: 1,
      want: "csr",
      serveId,
      url: base,
      ack: base + "/ack",
      key: key.toString("hex")
    });
    // A TV without TizenShelf cannot start it: nobody will answer.
    if (await files.start()) {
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
    if (csr === null) await files.clear();
  } catch {
    csr = null;
  } finally {
    if (server) await server.close();
    ctx.set({ busy: null, progress: null });
  }
  return csr === "" ? null : csr;
}

/** Gives the store on the TV the certificate in hand. */
export async function handoff(ctx: Context): Promise<void> {
  const { tv, hostIp, step } = ctx.state();
  const identity = ctx.secret.identity;
  if (step !== "handoff") return;
  if (!tv || !hostIp || !identity) {
    ctx.set({ busy: null, progress: null });
    return;
  }
  if (addressMoved(ctx)) return;
  if (!(ctx.deps.allowHost ?? privateLan)(hostIp)) {
    ctx.set({
      busy: null,
      progress: null,
      problem: { code: "HANDOFF_ADDRESS", words: words("fail_handoff_address") }
    });
    return;
  }
  await (isRenewal(identity) ? giveRenewal : giveCertificate)(ctx, tv.ip, hostIp, identity);
}

/** Serves the renewal to the TV and waits for the store's acknowledgement. */
async function giveRenewal(
  ctx: Context,
  host: string,
  hostIp: string,
  identity: SigningIdentity
): Promise<void> {
  const key = crypto.randomBytes(32);
  const serveId = crypto.randomBytes(HEX_ID_BYTES).toString("hex");
  const files = leaveOnTv(ctx, host);
  let server: HandoffServer | null = null;
  try {
    ctx.set({ busy: words("handoff_sending"), problem: null });
    server = await ctx.deps.serveHandoff({
      host: hostIp,
      tvIp: host,
      serveId,
      key,
      body: seal(JSON.stringify(toHandoff(identity)), key),
      ackWaitMs: ctx.deps.handoffAckMs
    });
    const base = "http://" + hostIp + ":" + String(server.port) + "/handoff/" + serveId;
    await files.leave({ v: 1, serveId, url: base, ack: base + "/ack", key: key.toString("hex") });
    ctx.set({ busy: words("handoff_starting") });
    const launched = await files.start();
    ctx.set({ busy: words(launched ? "handoff_waiting" : "handoff_waiting_open") });
    // A fetch that ends in the last moment has its time for the acknowledgement still.
    const timer: { id?: ReturnType<typeof setTimeout> } = {};
    const outcome = await Promise.race([
      server.acked.then(() => "acked" as const),
      server.contested.then(() => "contested" as const),
      server.notNeeded.then(() => "notneeded" as const),
      new Promise<"timeout">((resolve) => {
        timer.id = setTimeout(() => {
          resolve("timeout");
        }, ctx.deps.handoffWaitMs + ctx.deps.handoffAckMs);
      })
    ]);
    clearTimeout(timer.id);
    if (outcome === "acked" || outcome === "notneeded") {
      if (outcome === "acked") await keepKey(ctx, identity);
      finish(ctx);
      return;
    }
    if (outcome === "contested" || server.fetched()) {
      certificateLost(ctx, { code: "RENEWAL_REFUSED", words: words("renew_refused_body") });
    } else {
      ctx.set({
        busy: null,
        progress: null,
        problem: { code: "HANDOFF_TIMEOUT", words: words("fail_handoff_never") }
      });
    }
    await files.clear();
  } catch {
    await files.clear();
    ctx.set({
      busy: null,
      progress: null,
      problem: { code: "HANDOFF_FAILED", words: words("fail_handoff_body") }
    });
  } finally {
    if (server) await server.close();
  }
}
