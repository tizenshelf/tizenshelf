// SPDX-License-Identifier: GPL-3.0-only
// Takes the certificate the installer hands over at the first start: pointer, descriptor, one fetch, one acknowledgement.

// The installer leaves two small files in the shared staging folder:
//   tizenshelf-handoff.json   {"v":1,"file":"<32 hex>.json"}                 (the pointer)
//   <32 hex>.json            {"v":1,"serveId","url","ack","key"}            (the descriptor)
// A descriptor with "want":"csr" asks for the store's certificate request instead, so that a renewed
// certificate keeps the author key: the store posts the request (nothing, without a certificate) to
// <url>/csr/<HMAC-SHA256(key, "csr" + serveId + request)> and fetches nothing.
// The store polls for the pointer for two minutes after its first start (a store that has a
// certificate looks once: the installer leaves a renewal before it opens the store), deletes both files
// at once, fetches the sealed certificate once over HTTP from a private LAN address, opens it
// with the key (AES-256-GCM, no AAD), keeps it in its private folder and posts
// {"mac": HMAC-SHA256(key, "ack" + serveId)} so the installer knows it arrived.
// A descriptor with "v":2 holds no secret, only the hash of the installer's one-time public key
// (takeAgreed): both sides then work out the key and a number that the person may have to compare.
// Everything in the shared folder and everything off the network is untrusted input.

import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import * as urlModule from "url";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { codedError, type CodedError } from "@tizenshelf/core/dist/errors";
import { httpFetch } from "@tizenshelf/core/dist/fetch";
import {
  EXCHANGE_CURVE,
  EXCHANGE_KEY_BYTES,
  exchangeSecrets,
  hmacSha256
} from "@tizenshelf/core/dist/handoff-exchange";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import type { HealthRow } from "./health";
import type { StoreEvent } from "./api";
import type { IdentityStore } from "./identity-store";
import { readUntrusted } from "./state";
import type { StatusMirror } from "./test-status";
import type { TizenFacade } from "./tizen-facade";

export const HANDOFF_POINTER = "tizenshelf-handoff.json";
const POLL_MS = 200;
// Tizen 4.0, as major * 100 + minor: the oldest version measured to compare the author key.
const RENEWAL_FROM = 400;
const POINTER_SETTLE_MS = 1000;
const WINDOW_MS = 2 * 60 * 1000;
const MAX_DESCRIPTOR_BYTES = 4 * 1024;
const MAX_SEALED_BYTES = 64 * 1024;
const NETWORK_TIMEOUT_MS = 10000;
// The second exchange: how often the installer is asked, how long it may be out of reach meanwhile, and
// how long the person has to compare the number.
const ASK_MS = 1000;
const LOST_MS = 30000;
const COMPARE_MS = 10 * 60 * 1000;
// How long the next look waits after a second exchange that failed: twice as long after each in a row.
const RETRY_FIRST_MS = 2000;
const RETRY_MOST_MS = 60000;

export interface HandoffResult {
  /** "asked": the installer asked for the certificate request and got it. */
  state: "none" | "asked" | "ok" | "failed";
  code?: string;
  message?: string;
  /** The certificate was taken but the installer could not be told. */
  ackFailed?: boolean;
}

/**
 * Whether a TV with this Tizen version takes an update signed with a new certificate on the same
 * author key. A TV below RENEWAL_FROM compares the certificate itself (Tizen 3.0 refuses with "Package
 * with the same id and different certificate has been already installed"): a renewal there would
 * stop every update, so the store gives no certificate request. Also false for an unknown version.
 */
export function renewalKeepsApps(platformVersion: string | null): boolean {
  const found = /^(\d+)\.(\d+)/.exec(platformVersion ?? "");
  if (!found) return false;
  return Number(found[1]) * 100 + Number(found[2]) >= RENEWAL_FROM;
}

export interface HandoffDeps {
  /** `/home/owner/share/tmp/sdk_tools`. */
  dir: string;
  identity: IdentityStore;
  /** The TV's Tizen version, for renewalKeepsApps. */
  platformVersion: () => string | null;
  get?: (url: string, maxBytes: number, timeoutMs: number) => Promise<Buffer | null>;
  post?: (url: string, body: string, timeoutMs: number) => Promise<void>;
  /** One request of the second exchange: any status is an answer. */
  request?: (method: "GET" | "POST", url: string, body: string) => Promise<Answer>;
  /** Called as a second exchange starts. */
  agreeing?: () => void;
  /** The number that the person compares with the installer's, and null once that is over: true when the page shows it. */
  compare?: (number: string | null) => boolean;
  sleep?: (ms: number) => Promise<void>;
  /** For the two minutes; Date.now by default. */
  clock?: () => number;
  pollMs?: number;
  windowMs?: number;
  /** True once the service is stopping: the polling ends. */
  cancelled?: () => boolean;
  /** Which addresses the installer may serve from; docs/handoff.md has the rule (tests widen it). */
  privateHost?: (host: string) => boolean;
}

interface Answer {
  status: number;
  body: Buffer;
}

interface Descriptor {
  wantsCsr: boolean;
  serveId: string;
  url: string;
  ack: string;
  key: Buffer;
}

/** What the installer leaves for the second exchange: nothing in it is a secret. */
interface OpenDescriptor {
  serveId: string;
  url: string;
  /** SHA-256 of the installer's one-time public key, hex. */
  commit: string;
}

function fail(code: string, message: string): CodedError {
  return codedError(code, message);
}

function privateLan(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !(n >= 0 && n <= 255))) return false;
  return (
    parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168)
  );
}

function addressOf(
  url: string,
  expectedPath: RegExp,
  lan: (host: string) => boolean
): { host: string; port: string } {
  const match = /^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})(\/[0-9a-z/]*)$/.exec(url);
  if (!match || !expectedPath.test(match[3]) || !lan(match[1])) {
    throw fail("HANDOFF_BAD_DESCRIPTOR", "The handoff address is not a private network address");
  }
  return { host: match[1], port: match[2] };
}

function parseJson(raw: Buffer): Record<string, unknown> {
  try {
    return JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  } catch {
    throw fail("HANDOFF_BAD_DESCRIPTOR", "The handoff descriptor is not JSON");
  }
}

function isHex(value: unknown, bytes: number): value is string {
  return typeof value === "string" && value.length === 2 * bytes && /^[0-9a-f]*$/.test(value);
}

function parseOpenDescriptor(
  value: Record<string, unknown>,
  lan: (host: string) => boolean
): OpenDescriptor {
  const { serveId, url, commit } = value;
  if (!isHex(serveId, 16) || !isHex(commit, 32) || typeof url !== "string") {
    throw fail("HANDOFF_BAD_DESCRIPTOR", "The handoff descriptor is not what the installer writes");
  }
  addressOf(url, new RegExp("^/handoff/" + serveId + "$"), lan);
  return { serveId: serveId, url: url, commit: commit };
}

function parseDescriptor(
  value: Record<string, unknown>,
  lan: (host: string) => boolean
): Descriptor {
  const serveId = value.serveId;
  const key = value.key;
  if (
    value.v !== 1 ||
    !isHex(serveId, 16) ||
    !isHex(key, 32) ||
    typeof value.url !== "string" ||
    typeof value.ack !== "string"
  ) {
    throw fail("HANDOFF_BAD_DESCRIPTOR", "The handoff descriptor is not what the installer writes");
  }
  const where = addressOf(value.url, new RegExp("^/handoff/" + serveId + "$"), lan);
  const back = addressOf(value.ack, new RegExp("^/handoff/" + serveId + "/ack$"), lan);
  if (where.host !== back.host || where.port !== back.port) {
    throw fail(
      "HANDOFF_BAD_DESCRIPTOR",
      "The handoff and its acknowledgement go to different places"
    );
  }
  return {
    wantsCsr: value.want === "csr",
    serveId: serveId,
    url: value.url,
    ack: value.ack,
    key: fromString(key, "hex")
  };
}

function defaultGet(url: string, maxBytes: number, timeoutMs: number): Promise<Buffer | null> {
  // No redirect: the descriptor's address was checked to be on the LAN, and a redirect could
  // send the request anywhere (the TV itself, the internet).
  return httpFetch(url, maxBytes, { timeoutMs: timeoutMs, maxRedirects: 0 });
}

function defaultRequest(method: "GET" | "POST", url: string, body: string): Promise<Answer> {
  return new Promise<Answer>(function (resolve, reject) {
    const parsed = urlModule.parse(url);
    const request = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path,
        method: method,
        headers:
          method === "POST"
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
            : {}
      },
      function (response) {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", function (chunk: Buffer) {
          size += chunk.length;
          if (size > MAX_SEALED_BYTES) {
            request.abort();
            reject(new Error("The installer's answer is too long"));
          } else chunks.push(chunk);
        });
        response.on("aborted", function () {
          reject(new Error("The installer's answer was cut off"));
        });
        response.on("end", function () {
          resolve({ status: Number(response.statusCode), body: Buffer.concat(chunks) });
        });
      }
    );
    request.setTimeout(NETWORK_TIMEOUT_MS, function () {
      request.abort();
      reject(new Error("The installer did not answer in time"));
    });
    request.on("error", reject);
    request.end(body);
  });
}

function defaultPost(url: string, body: string): Promise<void> {
  return defaultRequest("POST", url, body).then(function (answer) {
    if (answer.status < 200 || answer.status >= 300) {
      throw new Error("The installer answered " + String(answer.status));
    }
  });
}

function removeQuietly(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
}

interface Tools {
  sleep: (ms: number) => Promise<void>;
  clock: () => number;
}

const TAKEN: HandoffResult = { state: "ok" };
const TAKEN_UNHEARD: HandoffResult = {
  state: "ok",
  ackFailed: true,
  message: "The certificate was taken, but the installer did not hear about it"
};

/**
 * The second exchange. The installer committed to its public key in the descriptor, so it could not
 * choose one that fits the store's: whoever sits between the two gets another number on each side. The
 * store says which certificate it has, and the installer sends only what is missing.
 */
function takeAgreed(
  descriptor: OpenDescriptor,
  deps: HandoffDeps,
  tools: Tools
): Promise<HandoffResult> {
  const request = deps.request ?? defaultRequest;
  const compare =
    deps.compare ??
    function (): boolean {
      return false;
    };
  const cancelled = function (): boolean {
    return deps.cancelled?.() === true;
  };
  const had = deps.identity.loadIdentity();
  const ecdh = crypto.createECDH(EXCHANGE_CURVE);
  const own = ecdh.generateKeys();

  // A request that got no answer is sent again: each may be repeated, and a home network has gaps.
  const insist = function (method: "GET" | "POST", url: string, body: string): Promise<Answer> {
    const deadline = tools.clock() + LOST_MS;
    const attempt = function (): Promise<Answer> {
      return request(method, url, body).catch(function (error: unknown) {
        if (tools.clock() >= deadline || cancelled()) throw error;
        return tools.sleep(ASK_MS).then(attempt);
      });
    };
    return attempt();
  };

  const agree = function (answer: Answer): { seal: Buffer; number: string } {
    let theirs: unknown;
    try {
      theirs = (JSON.parse(answer.body.toString("utf8")) as { pub?: unknown }).pub;
    } catch {
      theirs = undefined;
    }
    const pub = isHex(theirs, EXCHANGE_KEY_BYTES) ? fromString(theirs, "hex") : null;
    if (answer.status !== 200 || pub === null || sha256Hex(pub) !== descriptor.commit) {
      throw fail("HANDOFF_OTHER_KEY", "The installer's key is not the one that it announced");
    }
    return exchangeSecrets(descriptor.serveId, ecdh.computeSecret(pub), pub, own);
  };

  const keep = function (sealed: Buffer, key: Buffer): Promise<HandoffResult> {
    deps.identity.importFromHandoff(sealed, key);
    const mac = hmacSha256(key, ["ack" + descriptor.serveId]).toString("hex");
    return insist("POST", descriptor.url + "/ack", JSON.stringify({ mac: mac })).then(
      function (answer) {
        return answer.status === 204 ? TAKEN : TAKEN_UNHEARD;
      },
      function () {
        return TAKEN_UNHEARD;
      }
    );
  };

  const has = had ? had.author.chain[0].toString("base64") : "";
  return insist(
    "POST",
    descriptor.url,
    JSON.stringify({ pub: own.toString("hex"), has: has })
  ).then(function (answer) {
    const agreed = agree(answer);
    const deadline = tools.clock() + COMPARE_MS;
    let told = false;
    const next = function (): Promise<HandoffResult> {
      return insist("GET", descriptor.url, "").then(function (reply) {
        switch (reply.status) {
          case 200:
            compare(null);
            return keep(reply.body, agreed.seal);
          case 202:
            if (tools.clock() >= deadline || cancelled()) {
              throw fail("HANDOFF_NOT_COMPARED", "Nobody compared the number");
            }
            // The installer asks the person only once this page shows it too.
            if (compare(agreed.number) && !told) {
              told = true;
              return insist("POST", descriptor.url + "/shown", "").then(next);
            }
            return tools.sleep(ASK_MS).then(next);
          case 204:
            if (had) return TAKEN;
            throw fail("HANDOFF_FETCH_FAILED", "The installer gave no certificate");
          case 410:
            throw fail("HANDOFF_REFUSED", "The installer gave no certificate to this TV");
          default:
            throw fail("HANDOFF_FETCH_FAILED", "The installer no longer has the certificate");
        }
      });
    };
    return next().then(
      function (result) {
        compare(null);
        return result;
      },
      function (error: unknown) {
        compare(null);
        throw error;
      }
    );
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise<void>(function (resolve) {
    setTimeout(resolve, ms);
  });
}

/** Monotonic: a real clock set back must not stretch a wait. */
function defaultClock(): number {
  const time = process.hrtime();
  return time[0] * 1000 + time[1] / 1e6;
}

/**
 * Waits up to two minutes for the installer's pointer, then takes the certificate. Never throws:
 * every failure is a result the health check shows. A store that has a certificate looks once and does not wait.
 */
export function takeHandoff(deps: HandoffDeps): Promise<HandoffResult> {
  const sleep = deps.sleep ?? defaultSleep;
  const clock = deps.clock ?? defaultClock;
  const get = deps.get ?? defaultGet;
  const post = deps.post ?? defaultPost;
  const pointerFile = deps.dir + "/" + HANDOFF_POINTER;
  const deadline = deps.identity.status().present
    ? clock()
    : clock() + (deps.windowMs ?? WINDOW_MS);

  const waitForPointer = function (): Promise<Buffer | null> {
    const raw = readUntrusted(pointerFile, MAX_DESCRIPTOR_BYTES);
    if (raw !== null) {
      return Promise.resolve(raw);
    }
    if (clock() >= deadline || deps.cancelled?.() === true) return Promise.resolve(null);
    return sleep(deps.pollMs ?? POLL_MS).then(waitForPointer);
  };

  const take = function (pointer: Buffer): Promise<HandoffResult> {
    // The files go first: whatever happens next, nobody else can read them from now on.
    removeQuietly(pointerFile);
    let name: unknown;
    try {
      name = (JSON.parse(pointer.toString("utf8")) as { v?: unknown; file?: unknown }).file;
    } catch {
      name = undefined;
    }
    if (typeof name !== "string" || !/^[0-9a-f]{32}\.json$/.test(name)) {
      return Promise.reject(
        fail("HANDOFF_BAD_DESCRIPTOR", "The handoff pointer is not what the installer writes")
      );
    }
    const descriptorFile = deps.dir + "/" + name;
    const raw = readUntrusted(descriptorFile, MAX_DESCRIPTOR_BYTES);
    removeQuietly(descriptorFile);
    if (raw === null) {
      return Promise.reject(
        fail(
          "HANDOFF_BAD_DESCRIPTOR",
          "The handoff descriptor is missing or not a small plain file"
        )
      );
    }
    const lan = deps.privateHost ?? privateLan;
    const value = parseJson(raw);
    if (value.v === 2) {
      const descriptor = parseOpenDescriptor(value, lan);
      deps.agreeing?.();
      return takeAgreed(descriptor, deps, { sleep: sleep, clock: clock });
    }
    const descriptor = parseDescriptor(value, lan);
    const macOf = function (word: string, text = ""): string {
      return crypto
        .createHmac("sha256", descriptor.key)
        .update(word + descriptor.serveId + text)
        .digest("hex");
    };
    if (descriptor.wantsCsr) {
      const csr = (renewalKeepsApps(deps.platformVersion()) && deps.identity.authorCsr()) || "";
      return post(descriptor.url + "/csr/" + macOf("csr", csr), csr, NETWORK_TIMEOUT_MS).then(
        function (): HandoffResult {
          return { state: "asked" };
        }
      );
    }
    return get(descriptor.url, MAX_SEALED_BYTES, NETWORK_TIMEOUT_MS).then(function (sealed) {
      if (sealed === null)
        throw fail("HANDOFF_FETCH_FAILED", "The installer no longer has the certificate");
      const had = deps.identity.status().present;
      try {
        deps.identity.importFromHandoff(sealed, descriptor.key);
      } catch (error) {
        // A renewal for another key is refused aloud. Anything else a store with a certificate
        // does not need: a certificate it has is replaced only by a renewal on its own key.
        if (!had || (error as Partial<CodedError>).code === "IDENTITY_NOT_OURS") throw error;
        // Said to the installer too, so it reports "not needed" and not "someone else took it".
        return post(descriptor.ack, JSON.stringify({ mac: macOf("notneeded") }), NETWORK_TIMEOUT_MS)
          .catch(function () {
            return undefined;
          })
          .then(function (): HandoffResult {
            throw fail("HANDOFF_NOT_NEEDED", "The store already has a certificate");
          });
      }
      return post(descriptor.ack, JSON.stringify({ mac: macOf("ack") }), NETWORK_TIMEOUT_MS).then(
        function () {
          return TAKEN;
        },
        function () {
          return TAKEN_UNHEARD;
        }
      );
    });
  };

  return waitForPointer().then(function (pointer) {
    if (pointer === null) return { state: "none" };
    return Promise.resolve()
      .then(function () {
        return take(pointer);
      })
      .catch(function (error: unknown): HandoffResult {
        const coded = error as Partial<CodedError>;
        return {
          state: "failed",
          code: typeof coded.code === "string" ? coded.code : "HANDOFF_FAILED",
          message: typeof coded.message === "string" ? coded.message : "The handoff failed"
        };
      });
  });
}

/** The number that the person compares with the installer's, and an event for the page when it changes. */
export function createCompared(emit: (event: StoreEvent) => void): {
  number: () => string | null;
  /** True once the page has drawn this number. */
  show: (number: string | null) => boolean;
  drawn: (number: string) => void;
} {
  let wanted: string | null = null;
  let drawn: string | null = null;
  return {
    number: function () {
      return wanted;
    },
    show: function (number) {
      if (number !== wanted) {
        wanted = number;
        drawn = null;
        emit({ type: "handoff", data: null });
      }
      return wanted !== null && drawn === wanted;
    },
    drawn: function (number) {
      drawn = number;
    }
  };
}

export interface HandoffWatchDeps {
  take: Omit<HandoffDeps, "agreeing" | "cancelled" | "compare" | "platformVersion">;
  tizen: Pick<TizenFacade, "platformVersion">;
  /** True once the service is stopping. */
  stopped: () => boolean;
  log: (event: string, detail?: unknown) => void;
  mirror: StatusMirror;
  /** Shows the number of the second exchange, or takes it away: true when the page shows it. */
  compare: (number: string | null) => boolean;
  /** The health rows the service keeps: "handoff" is set here, and cleared by a handoff that worked. */
  notes: Record<string, HealthRow | undefined>;
}

/**
 * The look for the installer's handoff (files only, no sdb), once at start and again whenever the
 * page starts the service, so a retry of the installer finds it. One look at a time.
 *
 * Somebody between the TV and the installer who has the installer's number already can start one second
 * exchange after another, until the TV works out the same number. So each that fails makes the next wait.
 */
export function createHandoffWatch(d: HandoffWatchDeps): () => void {
  let looking = false;
  // The installer left something new while the last exchange still ran.
  let again = false;
  const clock = d.take.clock ?? defaultClock;
  const sleep = d.take.sleep ?? defaultSleep;
  let agreed = false;
  let retryMs = RETRY_FIRST_MS;
  let notBefore = 0;
  const noteResult = function (result: HandoffResult): void {
    looking = false;
    d.log("handoff", { state: result.state, code: result.code ?? null });
    d.mirror("handoff", { state: result.state, code: result.code ?? null });
    if (result.state === "failed" || result.ackFailed) {
      // a failed or unacknowledged handoff always says why
      d.notes.handoff = {
        id: "handoff",
        ok: false,
        code: "handoff",
        args: { why: String(result.message) }
      };
    } else {
      // A later handoff that worked answers the earlier failure.
      delete d.notes.handoff;
    }
    if (agreed) {
      const failed = result.state === "failed";
      notBefore = failed ? clock() + retryMs : 0;
      retryMs = failed ? Math.min(retryMs * 2, RETRY_MOST_MS) : RETRY_FIRST_MS;
      agreed = false;
    }
    const missed = again && result.state !== "none";
    again = false;
    if (missed) look();
  };
  const look = function (): void {
    if (d.stopped()) return;
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    const take = function (): Promise<HandoffResult> {
      return takeHandoff({
        ...d.take,
        agreeing: function () {
          agreed = true;
        },
        compare: d.compare,
        cancelled: d.stopped,
        platformVersion: function () {
          return d.tizen.platformVersion();
        }
      });
    };
    const waitMs = notBefore - clock();
    const waited = function (): HandoffResult | Promise<HandoffResult> {
      return d.stopped() ? { state: "none" } : take();
    };
    void (waitMs > 0 ? sleep(waitMs).then(waited) : take()).then(noteResult);
  };
  return look;
}

/**
 * Calls `look` when the installer's pointer is written into `dir`. A renewal comes while the
 * store runs, and then nothing starts the service again. The look waits until sdbd has written
 * the file. Returns what ends the watch.
 */
export function watchPointer(dir: string, look: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let watcher: fs.FSWatcher;
  try {
    watcher = fs.watch(dir, function (_event, name) {
      if (String(name) !== HANDOFF_POINTER || timer) return;
      timer = setTimeout(function () {
        timer = null;
        look();
      }, POINTER_SETTLE_MS);
    });
  } catch {
    // No such folder yet: the look at the next start of the service finds the pointer.
    return function () {
      // Nothing is watched.
    };
  }
  const close = function (): void {
    if (timer) clearTimeout(timer);
    watcher.close();
  };
  watcher.on("error", close);
  return close;
}
