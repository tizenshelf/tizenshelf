// SPDX-License-Identifier: GPL-3.0-only
// The store on a TV as a computer talks to it: finds it, asks once whether it may send apps, and
// remembers the answer. The TV answers on port 2792 while the store is open there. Other ways to
// find a TV (its Samsung port 8001, SSDP) name TVs without the store, so they are not used.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { homedir, hostname, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { READY_PORT } from "@tizenshelf/core/dist/store-ready.js";
import { lanPrefixes, parseTv } from "@tizenshelf/core/dist/tv-discovery.js";
import { CliError } from "./flags.js";

const FIND_MS = 1500;
const FIND_AT_ONCE = 64;
const ANSWER_MS = 15000;
/** A large app over a slow Wi-Fi. */
const UPLOAD_MS = 10 * 60 * 1000;
const POLL_MS = 1000;
/** Answers that may be lost in a row while the computer waits for the TV. */
const LOST_ANSWERS = 5;

export interface Reply {
  status: number;
  body: Record<string, unknown>;
  /** This computer's address, as the TV sees it. */
  from: string;
}
export type Send = (
  method: "GET" | "POST",
  url: string,
  options?: { headers?: Record<string, string>; body?: object | Buffer; timeoutMs?: number }
) => Promise<Reply>;

export interface TvDeps {
  send?: Send;
  /** Where the secrets are kept. Default: <cache folder>/tizenshelf/tvs.json. */
  secretsFile?: string;
  /** The addresses to look for a TV at; default every address of this computer's networks. */
  addresses?: () => string[];
  sleep?: (ms: number) => Promise<void>;
}

export interface Tv {
  /** `<ip>:<port>` */
  address: string;
  /** This computer's address, as the TV sees it. */
  from: string;
  /** Sends one request with this computer's secret; a refusal is an error in words. */
  ask: (method: "GET" | "POST", path: string, body?: object | Buffer) => Promise<Reply["body"]>;
  /** Waits until the TV installed the app, telling `out` its steps; a failure is an error in words. */
  installed: (id: string, out: (line: string) => void) => Promise<Reply["body"]>;
}

const WHERE = "Open Testing > From a computer in the store on the TV, then run this again";

/** What a refusal of the TV means here; the TV's own page says the same in the person's language. */
const WORDS: Record<string, string> = {
  TESTING_OFF: "Testing is off on the TV: turn it on in Settings > For developers",
  COMPUTER_CLOSED: WHERE,
  TOO_MANY: "Too many tries. " + WHERE,
  COMPUTER_BUSY: "Another computer asks at the moment: answer it on the TV first",
  BAD_CODE: "The TV does not know that code: use the one it shows now",
  JOB_RUNNING: "The TV is busy with that app: wait until it is done",
  BUSY_APP_RUNNING: "The app on the TV does not close: close it with the remote",
  NO_IDENTITY: "The TV has no certificate to sign apps with: open the store on the TV",
  INSTALL_STAGING_FAILED: "The TV could not take the file: free some space on it",
  INSTALL_REFUSED_AUTHOR:
    "The TV has this app signed with another certificate: delete it there first",
  INSTALL_UNCONFIRMED: "The TV took the app and did not say that it installed it",
  SDB_CLOSED: "The TV refuses the store's connection: open Settings > Store health on the TV"
};

function failure(body: Record<string, unknown>, status: number): CliError {
  const code = typeof body.code === "string" ? body.code : `HTTP ${String(status)}`;
  const args = (body.args ?? {}) as { address?: string };
  if (code === "DEV_URL_OTHER") {
    return new CliError(
      `The TV sees this computer at ${String(args.address)}`,
      `Give --host ${String(args.address)}`
    );
  }
  if (Object.hasOwn(WORDS, code)) return new CliError(WORDS[code]);
  const message = typeof body.message === "string" && body.message ? `: ${body.message}` : "";
  return new CliError(`The TV refused (${code})${message}`);
}

export const defaultSend: Send = (method, url, options = {}) =>
  new Promise((done, fail) => {
    const raw = Buffer.isBuffer(options.body);
    const data = raw
      ? (options.body as Buffer)
      : Buffer.from(options.body ? JSON.stringify(options.body) : "");
    let from = "";
    const request = httpRequest(
      url,
      {
        method,
        timeout: options.timeoutMs ?? ANSWER_MS,
        headers: {
          ...options.headers,
          "Content-Type": raw ? "application/octet-stream" : "application/json",
          "Content-Length": data.length
        }
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", fail);
        response.on("end", () => {
          let body: unknown = null;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            // An empty body, or not the store.
          }
          done({ status: response.statusCode ?? 0, body: Object(body) as Reply["body"], from });
        });
      }
    );
    request.on("socket", (socket) => {
      const connected = (): void => {
        from = (socket.localAddress ?? "").replace(/^::ffff:/, "");
      };
      // (a kept connection is connected already)
      if (socket.connecting) socket.once("connect", connected);
      else connected();
    });
    request.on("timeout", () => request.destroy(new Error("The TV did not answer")));
    request.on("error", fail);
    request.end(data);
  });

function everyAddress(): string[] {
  return lanPrefixes(networkInterfaces()).flatMap((prefix) =>
    Array.from({ length: 254 }, (_, i) => `${prefix}.${String(i + 1)}`)
  );
}

/** `<ip>:<port>` from --tv: with or without the port, and with the path a phone's address has. */
export function tvAddress(tv: string): string {
  const match = /^(?:http:\/\/)?((?:\d{1,3}\.){3}\d{1,3})(?::(\d{1,5}))?(?:\/[0-9]*\/?)?$/.exec(tv);
  if (!match) throw new CliError("--tv needs the TV's address, such as 192.0.2.7");
  return `${match[1]}:${match[2] || String(READY_PORT)}`;
}

/** The TVs whose store is open now. */
async function openStores(send: Send, addresses: string[]): Promise<string[]> {
  const found: string[] = [];
  const left = addresses.slice();
  const worker = async (): Promise<void> => {
    for (let ip = left.shift(); ip !== undefined; ip = left.shift()) {
      const address = `${ip}:${String(READY_PORT)}`;
      const reply = await send("GET", `http://${address}/computer`, { timeoutMs: FIND_MS }).catch(
        () => null
      );
      if (reply?.status === 200 && reply.body.v === 1) found.push(address);
    }
  };
  await Promise.all(Array.from({ length: FIND_AT_ONCE }, worker));
  return found;
}

function readSecrets(file: string): Record<string, string | undefined> {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, string | undefined>;
  } catch {
    return {};
  }
}

function defaultSecretsFile(): string {
  const cache = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  return join(cache, "tizenshelf", "tvs.json");
}

/**
 * Asks again each `ms` until `read` returns a value. A lost answer is asked again; an answer that
 * `read` refuses ends at once.
 */
async function poll<T>(
  ms: number,
  sleep: (ms: number) => Promise<void>,
  ask: () => Promise<Reply>,
  read: (reply: Reply) => T | undefined
): Promise<T> {
  let lost = 0;
  for (;;) {
    let failed: unknown;
    const reply = await ask().catch((error: unknown) => {
      failed = error;
      return undefined;
    });
    if (reply) {
      lost = 0;
      const value = read(reply);
      if (value !== undefined) return value;
    } else if (++lost > LOST_ANSWERS) throw failed;
    await sleep(ms);
  }
}

/**
 * What the TV at `ip` calls itself. The router can give its address to another device, which must
 * not get the secret of this one.
 */
async function identityOf(send: Send, ip: string): Promise<string | undefined> {
  const reply = await send("GET", `http://${ip}:8001/api/v2/`).catch(() => null);
  const tv = reply && parseTv(ip, JSON.stringify(reply.body));
  return tv?.id ?? tv?.wifiMac;
}

/** Finds the TV, or takes `tv`, and gets its yes when it does not know this computer yet. */
export async function connectTv(
  options: { tv?: string; code?: string },
  out: (line: string) => void,
  deps: TvDeps = {}
): Promise<Tv> {
  const send = deps.send ?? defaultSend;
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  let address: string;
  if (options.tv === undefined) {
    const found = await openStores(send, (deps.addresses ?? everyAddress)());
    if (found.length === 0) {
      throw new CliError(
        "No TV with the store open was found in this network",
        `${WHERE}, or give --tv ADDRESS`
      );
    }
    if (found.length > 1) {
      throw new CliError(
        `More than one TV has the store open: ${found.sort().join(", ")}`,
        "Give the one you mean with --tv ADDRESS"
      );
    }
    address = found[0];
  } else address = tvAddress(options.tv);
  const base = `http://${address}`;
  const hello = await send("GET", `${base}/computer`).catch(() => null);
  if (hello?.status !== 200) {
    throw new CliError(`No store answers at ${address}`, "Open the store on the TV");
  }
  if (hello.body.testing !== true) throw failure({ code: "TESTING_OFF" }, 403);

  const file = deps.secretsFile ?? defaultSecretsFile();
  const headers = (secret: string) => ({ Authorization: `TizenShelf ${secret}` });
  const pair = async (): Promise<string> => {
    const name = hostname();
    const asked = await send("POST", `${base}/computer`, {
      body: options.code ? { name, code: options.code } : { name }
    });
    if (asked.status !== 200) throw failure(asked.body, asked.status);
    if (typeof asked.body.secret === "string") return asked.body.secret;
    out(`The TV asks about this computer. Allow it there if it shows ${String(asked.body.code)}`);
    await sleep(POLL_MS);
    return poll(
      POLL_MS,
      sleep,
      () =>
        send("GET", `${base}/computer/ask`, {
          headers: { "X-TizenShelf-Ask": String(asked.body.ask) }
        }),
      (now) => {
        if (now.status !== 200) throw failure(now.body, now.status);
        if (now.body.state === "allowed") return String(now.body.secret);
        if (now.body.state === "refused") throw new CliError("The TV said no to this computer");
        if (now.body.state === "gone") throw new CliError("Nobody answered on the TV", WHERE);
        return undefined;
      }
    );
  };
  const secrets = readSecrets(file);
  const identity = await identityOf(send, address.split(":")[0]);
  let secret = identity === undefined ? undefined : secrets[identity];
  // (an app of no name: it only says whether the TV still knows this computer)
  const known =
    secret !== undefined &&
    (await send("GET", `${base}/computer/job?id=dev-none`, { headers: headers(secret) })).status ===
      200;
  if (!known) {
    secret = await pair();
    if (identity !== undefined) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ ...secrets, [identity]: secret }), { mode: 0o600 });
    }
  }
  const request = (method: "GET" | "POST", path: string, body?: object | Buffer): Promise<Reply> =>
    send(method, base + path, {
      headers: headers(String(secret)),
      body,
      timeoutMs: Buffer.isBuffer(body) ? UPLOAD_MS : undefined
    });
  const accepted = (reply: Reply): Reply["body"] => {
    if (reply.status !== 200) throw failure(reply.body, reply.status);
    return reply.body;
  };
  return {
    address,
    from: hello.from,
    ask: async (method, path, body) => accepted(await request(method, path, body)),
    installed: async (id, out) => {
      let last = "";
      return poll(
        POLL_MS / 2,
        sleep,
        () => request("GET", `/computer/job?id=${id}`),
        (reply) => {
          const job = accepted(reply);
          if (job.state === "done") return job;
          if (job.state === "failed") throw failure(job, 200);
          if (job.state === "gone") throw new CliError("The app was removed on the TV");
          const step = typeof job.step === "string" ? job.step : "waiting";
          if (step !== last) out(`${step}...`);
          last = step;
          return undefined;
        }
      );
    }
  };
}
