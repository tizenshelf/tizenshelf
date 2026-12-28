// SPDX-License-Identifier: GPL-3.0-only
// The second handoff exchange (docs/handoff.md): how a certificate with its author key gets to the store.
// No secret is left on the TV. Both sides send a one-time public key and work out the key that seals the
// certificate, and a number that is the same on both screens only when nobody sits between them. What the
// store has already is not sent; a key kept from an earlier set-up is sent after the person compared the
// number. Once a certificate with its author key went out, only the store's acknowledgement proves that
// nobody else has it.

import * as crypto from "node:crypto";
import {
  EXCHANGE_CURVE,
  exchangeSecrets,
  hmacSha256,
  type ExchangeSecrets
} from "@tizenshelf/core/dist/handoff-exchange";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { parseCertificate } from "@tizenshelf/core/dist/x509";
import { finish, leaveOnTv, seal } from "./handoff";
import { comparesKey } from "./repair";
import { certificateLost } from "./sign-in";
import { authorKey, clearGiven, forgetIdentity, leftGiven, noteGiven, toHandoff } from "./store";
import {
  words,
  type Context,
  type Deps,
  type ExchangeAnswer,
  type ExchangeServer,
  type Problem
} from "./types";

/** How long the person may take to compare the number: the store's page shows it as long. */
const COMPARE_MS = 10 * 60 * 1000;

const NEVER: Problem = { code: "HANDOFF_TIMEOUT", words: words("fail_handoff_never") };
const FAILED: Problem = { code: "HANDOFF_FAILED", words: words("fail_handoff_body") };
const CONTESTED: Problem = { code: "HANDOFF_CONTESTED", words: words("fail_contested_body") };
const NOT_SAME: Problem = { code: "HANDOFF_NOT_SAME", words: words("compare_differs_body") };
const OTHER: Problem = { code: "HANDOFF_OTHER_CERT", words: words("fail_other_store_body") };

/** The first of these to happen; "late" when none did in `ms`. */
async function first<T>(ms: number, ends: Promise<T>[]): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => {
      resolve("late");
    }, ms);
  });
  try {
    return await Promise.race([...ends, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the store still needs, by the author certificate that it says it has: "nothing", a "renewal" for
 * the key that it has, or "all" where it has none. "other": it has the certificate of another author.
 */
function missing(ctx: Context, identity: SigningIdentity, has: string): string {
  if (has === "") return "all";
  const theirs = Buffer.from(has, "base64");
  if (theirs.equals(identity.author.chain[0])) return "nothing";
  try {
    const same = parseCertificate(theirs).publicKey.equals(authorKey(identity));
    return same && comparesKey(ctx) ? "renewal" : "other";
  } catch {
    return "other";
  }
}

/**
 * Shows the number once the TV shows it, and waits for the person: true when they said that both are the
 * same. A TV that opens the store for the first time takes seconds to show anything.
 */
async function compared(
  ctx: Context,
  server: ExchangeServer,
  number: string
): Promise<boolean | Problem> {
  const said = new Promise<boolean>((resolve) => (ctx.secret.compared = resolve));
  const contested = server.contested.then(() => FAILED);
  await server.answer({ status: 202 });
  const onTv = await first<Problem | null>(ctx.deps.handoffWaitMs, [
    server.shown.then(() => null),
    contested
  ]);
  if (onTv !== null) return onTv === "late" ? NEVER : onTv;
  ctx.set({ busy: words("handoff_waiting"), compare: number });
  const end = await first<boolean | Problem>(COMPARE_MS, [said, contested]);
  ctx.secret.compared = undefined;
  ctx.set({ compare: null, busy: words("handoff_sending") });
  return end === "late" ? NEVER : end;
}

type Said = { type: "same" } | { type: "not-same" };

/** Takes the person's word on the number; false when the action is another one. */
export function sayCompared(ctx: Context, action: { type: string }): action is Said {
  if (action.type !== "same" && action.type !== "not-same") return false;
  ctx.secret.compared?.(action.type === "same");
  return true;
}

function sealed(plain: object, { seal: key }: ExchangeSecrets, serveId: string): ExchangeAnswer {
  return {
    status: 200,
    body: seal(JSON.stringify(plain), key).toString("utf8"),
    ack: hmacSha256(key, ["ack" + serveId]).toString("hex")
  };
}

interface Exchange {
  /** The TV's address. */
  host: string;
  server: ExchangeServer;
  serveId: string;
  /** This device's one-time key. */
  own: crypto.ECDH;
  identity: SigningIdentity;
  /** The certificate with its author key was given to the server. */
  given: boolean;
}

/** From the store's question to its acknowledgement: null when the store has its certificate, or why not. */
async function answerStore(ctx: Context, exchange: Exchange): Promise<Problem | null> {
  const { server, serveId, own, identity } = exchange;
  const waitMs = ctx.deps.handoffWaitMs;
  const contested = server.contested.then(() => FAILED);
  const asked = await first<{ pub: string; has: string } | Problem>(waitMs, [
    server.asked,
    contested
  ]);
  if (asked === "late") return NEVER;
  if ("code" in asked) return asked;
  const theirs = Buffer.from(asked.pub, "hex");
  const secrets = exchangeSecrets(serveId, own.computeSecret(theirs), own.getPublicKey(), theirs);
  // Said and heard, or the store finds nobody any more: nothing was given either way.
  const refuse = async (status: 204 | 410): Promise<void> => {
    await server.answer({ status });
    await first<unknown>(ctx.deps.handoffAckMs, [server.told, contested]);
  };

  const needs = missing(ctx, identity, asked.has);
  if (needs === "nothing") {
    await refuse(204);
    return null;
  }
  if (needs === "other") {
    await refuse(410);
    return OTHER;
  }
  let plain = toHandoff(identity);
  if (needs === "renewal") {
    plain = toHandoff({ ...identity, author: { ...identity.author, keyPem: "" } });
  } else {
    // A key made in this set-up opens nothing yet. Any other one opens the apps of a TV.
    if (identity !== ctx.secret.madeHere) {
      const same = await compared(ctx, server, secrets.number);
      if (typeof same === "object") return same;
      if (!same) {
        // The person reads it now; the TV hears it with its next question.
        ctx.set({ problem: NOT_SAME });
        await refuse(410);
        return NOT_SAME;
      }
    }
    // First written down: an installer that is ended now cannot know later who read it.
    const noted = noteGiven(ctx.deps.dir, exchange.host, ctx.secret.duid ?? "");
    if (!noted && ctx.deps.keys) return FAILED;
    exchange.given = true;
  }
  await server.answer(sealed(plain, secrets, serveId));
  // A fetch that ends in the last moment has its time for the acknowledgement still.
  const end = await first<Problem | null>(waitMs + ctx.deps.handoffAckMs, [
    server.acked.then(() => null),
    contested
  ]);
  return end === "late" ? NEVER : end;
}

/** Gives the store on the TV the certificate with its author key, or what is missing of it. */
export async function giveCertificate(
  ctx: Context,
  host: string,
  hostIp: string,
  identity: SigningIdentity
): Promise<void> {
  const serveId = crypto.randomBytes(16).toString("hex");
  const own = crypto.createECDH(EXCHANGE_CURVE);
  const pub = own.generateKeys();
  const files = leaveOnTv(ctx, host);
  let exchange: Exchange | null = null;
  let problem: Problem | null;
  try {
    ctx.set({ busy: words("handoff_sending"), problem: null });
    const server = await ctx.deps.serveExchange({
      host: hostIp,
      tvIp: host,
      serveId,
      pub: pub.toString("hex"),
      ackWaitMs: ctx.deps.handoffAckMs
    });
    exchange = { host, server, serveId, own, identity, given: false };
    await files.leave({
      v: 2,
      serveId,
      url: "http://" + hostIp + ":" + String(server.port) + "/handoff/" + serveId,
      commit: crypto.createHash("sha256").update(pub).digest("hex")
    });
    ctx.set({ busy: words("handoff_starting") });
    const launched = await files.start();
    ctx.set({ busy: words(launched ? "handoff_waiting" : "handoff_waiting_open") });
    problem = await answerStore(ctx, exchange);
  } catch {
    problem = FAILED;
  }
  // Closed first: what was not fetched by now never is.
  const fetched = exchange ? await exchange.server.close() : false;
  if (problem === null) {
    finish(ctx);
    clearGiven(ctx.deps.dir, host);
    return;
  }
  await files.clear();
  if (exchange?.given && fetched) certificateLost(ctx, CONTESTED);
  else ctx.set({ busy: null, problem });
  clearGiven(ctx.deps.dir, host);
}

/**
 * An installer that was ended while a TV could read its certificate does not know who has it: the key goes
 * at the next start. The note stays until the person is at that TV again and is told (startIdentity).
 */
export function dropGiven(deps: Deps): void {
  for (const { ip, duid } of leftGiven(deps.dir)) {
    deps.keys?.forget(duid);
    forgetIdentity(deps.dir, ip);
  }
}

/** Tells the person why the certificate of this TV is gone; false when nothing was left open. */
export function sayGiven(ctx: Context): boolean {
  const left = leftGiven(ctx.deps.dir).filter(({ duid }) => duid === ctx.secret.duid);
  if (!left.length) return false;
  certificateLost(ctx, CONTESTED);
  for (const { ip } of left) clearGiven(ctx.deps.dir, ip);
  return true;
}
