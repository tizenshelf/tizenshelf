// SPDX-License-Identifier: GPL-3.0-only
// The phone page's server: a second listener on the TV's LAN address, only while the store runs.
// Six digits in the path, a 4-character code shown on the TV pairs one phone, the phone gets a
// cookie for 30 days, of which the TV keeps the hash (phones.ts). Five wrong paths or codes from one address in a minute lock that
// address for a minute. Twenty wrong codes from all addresses together lock everyone and change the
// code: a wrong code needs the right path, so only someone who knows it can do that. Wrong paths
// from elsewhere never keep the owner's phone out; the code is the guard that counts for everyone.
// Reachable from a phone that is in: browse, install (queued as "phone"; an app that asks first needs
// the person's yes), stop the download it started, words for the TV's Search, and events. Undo,
// remove and settings have no route here at all.
// Under /computer, with a secret of its own, a computer sends apps to try (computer-routes.ts).
// GET /ready needs no path and no code: one boolean for the installer (ready.ts, docs/handoff.md).

import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import type { Socket } from "net";
import * as os from "os";
import { codedError } from "@tizenshelf/core/dist/errors";
import { READY_PATH, READY_PORT } from "@tizenshelf/core/dist/store-ready";
import { LETTERS_MAX, type StoreEvent } from "./api";
import type { ComputerRoutes } from "./computer-routes";
import type { Phones } from "./phones";
import { REMEMBER_MS, type Device } from "./remembered";
import { plain } from "./util";

// Not 2712: other TV apps serve their own phone pages there (Nuvio's certificate sign-in does).
export const PHONE_PORT = READY_PORT;
export const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_WRONG = 5;
const WINDOW_MS = 60 * 1000;
/** Wrong codes from all addresses together in a minute before pairing stops for everyone. */
const MAX_WRONG_ALL = 20;
const COOKIE = "os_phone";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols: no I and O, no 0 and 1
const MAX_BODY_BYTES = 2048;
/** A sign of life: the page says that the TV does not answer when two of them are missing. */
const ALIVE_MS = 1000;
/** The most event streams at once; the oldest ends for a new one. */
const MAX_STREAMS = 16;
// Every stream, and the pictures of a few phones at once (a browser opens six). Without an end, any
// device in the network could take the file handles that the whole store works with.
const CONNECTIONS_MAX = 64;
/** Texts for Search in a second, from all phones. */
const MAX_TEXTS = 10;
const ENTRY_ID = /^[a-z0-9-]{3,40}$/;
const FILES: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "phone.js": "application/javascript; charset=utf-8",
  "phone.css": "text/css; charset=utf-8",
  "overpass.woff2": "font/woff2",
  "overpass-vi.woff2": "font/woff2"
};
const PACKED = "phone.js";
/** The page for an address typed wrong; the TV's own address always has six digits. */
const WRONG_ADDRESS = "/0/";
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface PhoneDeps {
  /** The widget's folder; the phone page's files are in `<widgetDir>/phone`. */
  widgetDir: string;
  /** The TV's LAN address; found from the network interfaces when absent. */
  address?: string;
  /** 0 picks a free port (tests). */
  port?: number;
  now(): number;
  /** The phones that are in, and the address's digits. */
  phones: Phones;
  /** The store's /state, only with apps for the phone; the phone gets a trimmed copy. */
  state(): unknown;
  tv(): PhoneTv;
  /** Whether the store shows Home or Search, where words that are typed on a phone may go. */
  takesLetters(): boolean;
  subscribe(listener: (event: StoreEvent) => void): () => void;
  emit(event: StoreEvent): void;
  /** Queues an install with reason "phone"; a rejection carries a `code`. */
  install(entryId: string, agreed: boolean): Promise<void>;
  /** Stops a download that a phone started. */
  stop(entryId: string): boolean;
  /** A kept app icon or screenshot by its SHA-256, or null. */
  icon?(sha256: string): Buffer | null;
  /** What a computer may ask, under /computer (computer-routes.ts). */
  computer?: ComputerRoutes;
  /** Whether the TV takes the store's own connection, or null when that is not known now (ready.ts). */
  ready(): Promise<boolean | null>;
  log(event: string, detail?: unknown): void;
}

export interface PhoneTv {
  /** The TV's name, "" while it has none. */
  name: string;
}

export interface PhoneServer {
  /** The TV's address that it listens on. */
  readonly address: string;
  /** `http://<tv-ip>:<port>/<six digits>/`, "" until the listener is up. */
  readonly url: string;
  /** The pairing code now valid (a fresh one once it expired or was used). */
  readonly code: string;
  /** How many phones paired in this run. */
  readonly paired: number;
  /** What kind of device paired last, for the TV's words: "android", "iphone", "ipad" or "". */
  readonly device: string;
  /** The kinds of the phones that have the page open now. */
  readonly here: string[];
  /** The kinds of all phones that were let in. */
  readonly known: string[];
  readonly port: number;
  /** Resolves true once listening, false when the port could not be taken. */
  ready: Promise<boolean>;
  /** The TV's name is known: the phones hear it. */
  tvChanged(): void;
  /** Ends every phone; the page has a new address at once. */
  forget(): void;
  close(): void;
}

/** The first non-internal IPv4 address, or null when the TV has no network. */
export function lanAddress(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): string | null {
  const names = Object.keys(interfaces);
  for (let i = 0; i < names.length; i += 1) {
    const list = interfaces[names[i]] ?? [];
    for (let j = 0; j < list.length; j += 1) {
      const info = list[j];
      // Node 18 reports the family as "IPv4", older ones as it always did.
      if (!info.internal && (info.family === "IPv4" || (info.family as unknown) === 4))
        return info.address;
    }
  }
  return null;
}

/**
 * Six random digits, each as likely: the decimal digits of random hex, the letters left out.
 * `bytes` gives random bytes (tests pass their own).
 */
export function sixDigits(bytes: (n: number) => Buffer = crypto.randomBytes): string {
  let digits = "";
  while (digits.length < 6) digits += bytes(8).toString("hex").replace(/[a-f]/g, "");
  return digits.slice(0, 6);
}

/** Four characters that nobody reads as another. */
export function randomCode(): string {
  const bytes = crypto.randomBytes(4);
  let code = "";
  for (let i = 0; i < 4; i += 1) code += ALPHABET.charAt(bytes[i] & 31);
  return code;
}

/** The bytes of a request, at most `max`. */
export function readBytes(request: http.IncomingMessage, max: number): Promise<Buffer> {
  return new Promise(function (resolve, reject) {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", function (chunk: Buffer) {
      size += chunk.length;
      if (size > max) {
        reject(codedError("BAD_REQUEST", "The request body is too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", function () {
      resolve(Buffer.concat(chunks));
    });
    const broken = function (): void {
      reject(codedError("BAD_REQUEST", "The request could not be read"));
    };
    request.on("error", broken);
    // (Node 4 tells a connection that dropped in the middle only this way)
    request.on("aborted", broken);
  });
}

export function readBody(
  request: http.IncomingMessage,
  max = MAX_BODY_BYTES
): Promise<Record<string, unknown>> {
  return readBytes(request, max).then(function (data) {
    try {
      const text = data.toString("utf8");
      const value = (text === "" ? {} : JSON.parse(text)) as unknown;
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
      return value as Record<string, unknown>;
    } catch {
      throw codedError("BAD_REQUEST", "The request body is not a JSON object");
    }
  });
}

function cookieOf(request: http.IncomingMessage): string {
  const parts = (request.headers.cookie ?? "").split(";");
  for (let i = 0; i < parts.length; i += 1) {
    const pair = parts[i].trim();
    if (pair.startsWith(COOKIE + "=")) return pair.substring(COOKIE.length + 1);
  }
  return "";
}

export function send(
  response: http.ServerResponse,
  status: number,
  value: unknown,
  extra?: object
): void {
  response.writeHead(
    status,
    Object.assign(
      {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      },
      extra
    )
  );
  response.end(JSON.stringify(value));
}

function fail(response: http.ServerResponse, status: number, code: string): void {
  send(response, status, { code: code });
}

function notFound(response: http.ServerResponse): void {
  response.writeHead(404);
  response.end();
}

function has(table: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(table, key);
}

/** For a request whose work failed in a way nobody foresaw: logged, and its connection dropped. */
function dropRequest(deps: PhoneDeps, response: http.ServerResponse): (error: unknown) => void {
  // read now: an answer that ended has no socket any more
  const socket = response.socket;
  return function (error) {
    deps.log("phone-request-failed", String(error));
    if (socket) socket.destroy();
  };
}

/** Answers a request that queues a job: 409 while another runs, 500 for the unexpected, else 400. */
function answerQueued(deps: PhoneDeps, response: http.ServerResponse, queued: Promise<void>): void {
  const answered = queued.then(
    function () {
      send(response, 200, { ok: true });
    },
    function (error: unknown) {
      const known = (error as { code?: unknown }).code;
      const text = typeof known === "string" ? known : "INTERNAL";
      const status = text === "JOB_RUNNING" ? 409 : text === "INTERNAL" ? 500 : 400;
      fail(response, status, text);
    }
  );
  answered.then(undefined, dropRequest(deps, response));
}

/** Who asks, as an IPv4 address; a connection that is already gone counts as "undefined". */
export function ipOf(request: http.IncomingMessage): string {
  return String(request.socket.remoteAddress).replace(/^::ffff:/, "");
}

function within(times: number[], now: number): number[] {
  return times
    .filter(function (time) {
      return now - time < WINDOW_MS;
    })
    .concat([now]);
}

/** The pairing code the TV shows, and the count of wrong codes and paths that locks guessers out. */
interface Pairing {
  /** The code now valid: a fresh one once the last expired. */
  code(): string;
  /** A fresh code: the last one was used or expired, or too many were wrong. */
  renew(now: number): void;
  /**
   * Counts a wrong code or path; the fifth inside a minute locks that address for a minute. The
   * twentieth wrong code from all addresses together locks pairing for everyone.
   */
  wrong(ip: string, isCode: boolean): void;
  /** For how many seconds that address, or everyone, may not guess now; 0 when it may. */
  rest(ip: string): number;
  /** Stops the expiry timer. */
  stop(): void;
}

/** `renewed` tells the TV page to show the new code: the page reads it only now and then. */
function createPairing(now: () => number, renewed: () => void): Pairing {
  const failures: Record<string, { times: number[]; lockedUntil: number }> = {};
  // Every address together: a network that claims many addresses still gets few codes.
  const everyone = { times: [] as number[], lockedUntil: 0 };
  let code = randomCode();
  let codeAt = now();
  const expire = function (): void {
    pairing.renew(now());
  };
  const arm = function (): ReturnType<typeof setTimeout> {
    // (a server that never listened is not closed: its timer must not keep the service alive)
    return setTimeout(expire, CODE_TTL_MS).unref();
  };
  let expiry = arm();

  const pairing: Pairing = {
    // (the store's clock set forward expires a code before its timer does)
    code: function () {
      if (now() - codeAt >= CODE_TTL_MS) pairing.renew(now());
      return code;
    },
    renew: function (at) {
      code = randomCode();
      codeAt = at;
      clearTimeout(expiry);
      expiry = arm();
      renewed();
    },
    wrong: function (ip, isCode) {
      const at = now();
      const entry = failures[ip] ?? { times: [], lockedUntil: 0 };
      entry.times = within(entry.times, at);
      if (entry.times.length >= MAX_WRONG) {
        entry.lockedUntil = at + WINDOW_MS;
        entry.times = [];
      }
      failures[ip] = entry;
      if (!isCode) return;
      everyone.times = within(everyone.times, at);
      if (everyone.times.length >= MAX_WRONG_ALL) {
        // Pairing stops for a minute and the code changes, so nothing learnt about it is worth keeping.
        everyone.lockedUntil = at + WINDOW_MS;
        everyone.times = [];
        pairing.renew(at);
      }
    },
    rest: function (ip) {
      const entry = failures[ip] as { lockedUntil: number } | undefined;
      const until = Math.max(entry?.lockedUntil ?? 0, everyone.lockedUntil);
      return Math.max(0, Math.ceil((until - now()) / 1000));
    },
    stop: function () {
      clearTimeout(expiry);
    }
  };
  return pairing;
}

/** What one start of the phone server keeps. */
interface PhoneRun {
  deps: PhoneDeps;
  pairing: Pairing;
  streams: { phone: string; response: http.ServerResponse }[];
  /** Entry id to the phone that started its install. */
  started: Record<string, string>;
  /** When the last texts for Search came. */
  texts: number[];
  paired: number;
  device: string;
  /** What the TV was last told of the phones that are there. */
  hereTold: string;
}

/** The kinds of the phones that have the page open now: "android", "iphone", "ipad" or "phone". */
function here(run: PhoneRun): string[] {
  return run.deps.phones
    .list()
    .filter(function (phone) {
      return run.streams.some(function (stream) {
        return stream.phone === phone.id;
      });
    })
    .map(function (phone) {
      return phone.name;
    });
}

/** The TV shows who is there, and hears when that changes; the other phones do not. */
function tellHere(run: PhoneRun): void {
  const now = here(run).join();
  if (now === run.hereTold) return;
  run.hereTold = now;
  run.deps.emit({ type: "phone", data: {} });
}

/** "/<six digits>/" */
function baseOf(run: PhoneRun): string {
  return "/" + run.deps.phones.digits() + "/";
}

function cookieFor(run: PhoneRun, secret: string): object {
  const seconds = secret === "" ? 0 : REMEMBER_MS / 1000;
  return {
    "Set-Cookie":
      COOKIE +
      "=" +
      secret +
      "; Path=" +
      baseOf(run) +
      "; Max-Age=" +
      String(seconds) +
      "; HttpOnly; SameSite=Strict"
  };
}

function tell(response: http.ServerResponse, event: string, data: unknown): void {
  response.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
}

/** Ends the streams of phones that are not in any more, however they went. */
function endForgotten(run: PhoneRun): void {
  const known = run.deps.phones.list();
  run.streams.slice().forEach(function (stream) {
    const isIn = known.some(function (phone) {
      return phone.id === stream.phone;
    });
    if (isIn) return;
    tell(stream.response, "forgotten", {});
    stream.response.end();
  });
}

/** Answers 429 and returns true while that address, or everyone, may not guess. */
function refuseWhileLocked(
  run: PhoneRun,
  request: http.IncomingMessage,
  response: http.ServerResponse
): boolean {
  const seconds = run.pairing.rest(ipOf(request));
  if (seconds === 0) return false;
  send(response, 429, { code: "TOO_MANY", seconds: seconds }, { "Retry-After": String(seconds) });
  return true;
}

function pair(
  run: PhoneRun,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  body: Record<string, unknown>
): void {
  const now = run.deps.now();
  if (refuseWhileLocked(run, request, response)) return;
  const given = typeof body.code === "string" ? body.code.toUpperCase() : "";
  if (given.length !== 4 || given !== run.pairing.code()) {
    run.pairing.wrong(ipOf(request), true);
    fail(response, 403, "BAD_CODE");
    return;
  }
  // One pairing per code: the next phone needs the code the TV shows after this one.
  run.pairing.renew(now);
  run.paired += 1;
  // (a browser on Android sends no model over plain http, only that it is Android)
  const agent = String(request.headers["user-agent"]);
  run.device = agent.includes("iPad")
    ? "ipad"
    : agent.includes("iPhone")
      ? "iphone"
      : agent.includes("Android")
        ? "android"
        : "";
  run.deps.log("phone-paired", run.paired);
  const secret = run.deps.phones.add(run.device || "phone");
  // (the ninth phone took the place of one)
  endForgotten(run);
  send(response, 200, { ok: true }, cookieFor(run, secret));
}

/** The store's state trimmed to what the phone page shows. */
function phoneView(run: PhoneRun, phone: Device): unknown {
  const state = (run.deps.state() ?? {}) as {
    apps?: { entryId: string; status: string; version: string; updateVersion?: string | null }[];
    queue?: unknown[];
    failures?: Record<string, { code: string }>;
    catalog?: { entries?: unknown[] } | null;
    icons?: Record<string, string>;
    screenshots?: Record<string, string[]>;
  };
  const failures = state.failures ?? {};
  const codes: Record<string, string> = {};
  Object.keys(failures).forEach(function (id) {
    codes[id] = failures[id].code;
  });
  return {
    apps: (state.apps ?? []).map(function (app) {
      return {
        entryId: app.entryId,
        status: app.status,
        version: app.version,
        updateVersion: app.updateVersion ?? null
      };
    }),
    queue: state.queue ?? [],
    failures: codes,
    catalog: state.catalog ? { entries: state.catalog.entries ?? [] } : null,
    icons: state.icons ?? {},
    screenshots: state.screenshots ?? {},
    tv: run.deps.tv(),
    // what this phone started, and so may stop
    mine: Object.keys(run.started).filter(function (id) {
      return run.started[id] === phone.id;
    })
  };
}

/**
 * What happens on the TV, as Server-Sent Events: "queue" (a job's step), "state" (read it again),
 * "tv" (its name), "alive", and as the last one "closed" or "forgotten".
 */
function openStream(run: PhoneRun, response: http.ServerResponse, phone: Device): void {
  response.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    Connection: "keep-alive"
  });
  tell(response, "alive", {});
  const stream = { phone: phone.id, response: response };
  run.streams.push(stream);
  tellHere(run);
  if (run.streams.length > MAX_STREAMS) run.streams[0].response.end();
  const unsubscribe = run.deps.subscribe(function (event) {
    if (event.type === "queue") tell(response, "queue", event.data);
    if (event.type === "catalog") tell(response, "state", {});
  });
  const alive = setInterval(function () {
    tell(response, "alive", {});
    // (a phone's 30 days can end while its page is open)
    endForgotten(run);
  }, ALIVE_MS);
  // `end()` (a stop) emits "finish", not "close": either way nothing may write to it again.
  const release = function (): void {
    clearInterval(alive);
    unsubscribe();
    const at = run.streams.indexOf(stream);
    if (at >= 0) run.streams.splice(at, 1);
    tellHere(run);
  };
  response.on("close", release);
  response.on("finish", release);
}

/**
 * `name` is one of FILES (the router only sends those). The script is packed by the build. A browser
 * that has the file already (its hash is the ETag) does not get it again.
 */
function serveFile(
  widgetDir: string,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  name: string
): void {
  const packed = name === PACKED;
  let data: Buffer;
  try {
    data = fs.readFileSync(widgetDir + "/phone/" + name + (packed ? ".gz" : ""));
  } catch {
    notFound(response);
    return;
  }
  const tag = '"' + crypto.createHash("sha256").update(data).digest("hex") + '"';
  const headers: http.OutgoingHttpHeaders = {
    "Content-Type": FILES[name],
    "Cache-Control": "no-cache",
    ETag: tag,
    "Content-Security-Policy": CSP,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff"
  };
  if (packed) headers["Content-Encoding"] = "gzip";
  const known = request.headers["if-none-match"] === tag;
  response.writeHead(known ? 304 : 200, headers);
  response.end(known ? undefined : data);
}

function sendIcon(data: Buffer | null, response: http.ServerResponse): void {
  if (!data) {
    notFound(response);
    return;
  }
  response.writeHead(200, {
    "Content-Type": data[0] === 0xff ? "image/jpeg" : "image/png",
    "Cache-Control": "max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(data);
}

function entryIdOf(body: Record<string, unknown>): string {
  const id = body.entryId;
  if (typeof id !== "string" || !ENTRY_ID.test(id)) {
    throw codedError("BAD_REQUEST", "entryId must be a catalog id");
  }
  return id;
}

function install(run: PhoneRun, phone: Device, body: Record<string, unknown>): Promise<void> {
  const id = entryIdOf(body);
  return run.deps.install(id, body.agreed === true).then(function () {
    run.started[id] = phone.id;
  });
}

/** Stops only what this phone started; a job past its download goes on. */
function stop(run: PhoneRun, phone: Device, body: Record<string, unknown>): void {
  const id = entryIdOf(body);
  if (!has(run.started, id) || run.started[id] !== phone.id || !run.deps.stop(id)) {
    throw codedError("NOT_STOPPED", "There is no download of this phone to stop");
  }
}

/** Words for the TV's Search: only while the store shows Home or Search. */
function search(run: PhoneRun, body: Record<string, unknown>): void {
  if (typeof body.text !== "string") throw codedError("BAD_REQUEST", "text must be a text");
  const now = run.deps.now();
  run.texts = run.texts.filter(function (at) {
    return now - at < 1000;
  });
  if (run.texts.length >= MAX_TEXTS) throw codedError("TOO_FAST", "Too many texts in a second");
  run.texts.push(now);
  if (!run.deps.takesLetters()) return;
  run.deps.emit({ type: "phone", data: { search: plain(body.text, LETTERS_MAX) } });
}

/** The phone leaves by itself. */
function leave(run: PhoneRun, phone: Device, response: http.ServerResponse): void {
  run.deps.phones.drop(phone.id);
  endForgotten(run);
  send(response, 200, { ok: true }, cookieFor(run, ""));
}

/** What a paired phone may ask, by "<method> <route>". */
function servePaired(
  run: PhoneRun,
  key: string,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  phone: Device
): void {
  const withBody = function (work: (body: Record<string, unknown>) => void | Promise<void>): void {
    answerQueued(run.deps, response, readBody(request).then(work));
  };
  switch (key) {
    case "GET state":
      // used: its 30 days start again, on the TV and in the browser
      send(
        response,
        200,
        phoneView(run, phone),
        run.deps.phones.used(phone.id) ? cookieFor(run, cookieOf(request)) : undefined
      );
      return;
    case "GET events":
      openStream(run, response, phone);
      return;
    case "POST install":
      withBody(function (body) {
        return install(run, phone, body);
      });
      return;
    case "POST stop":
      withBody(function (body) {
        stop(run, phone, body);
      });
      return;
    case "POST search":
      withBody(function (body) {
        search(run, body);
      });
      return;
    case "POST leave":
      leave(run, phone, response);
      return;
    default:
      fail(response, 404, "NOT_FOUND");
  }
}

/** `route` is the path after the base. */
function serveRoute(
  run: PhoneRun,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  route: string,
  phone: Device | null
): void {
  if (request.method === "GET" && (route === "" || has(FILES, route))) {
    serveFile(run.deps.widgetDir, request, response, route === "" ? "index.html" : route);
    return;
  }
  if (request.method === "POST" && route === "pair") {
    readBody(request)
      .then(
        function (body) {
          pair(run, request, response, body);
        },
        function () {
          fail(response, 400, "BAD_REQUEST");
        }
      )
      .then(undefined, dropRequest(run.deps, response));
    return;
  }
  if (!phone) {
    fail(response, 401, "NOT_PAIRED");
    return;
  }
  const icon = /^icon\/([0-9a-f]{64})$/.exec(route);
  if (request.method === "GET" && icon) {
    sendIcon(run.deps.icon ? run.deps.icon(icon[1]) : null, response);
    return;
  }
  servePaired(run, String(request.method) + " " + route, request, response, phone);
}

/**
 * An address that a person typed: with the space that the TV shows in its digits, without its last
 * slash, or wrong. Each wrong one leads to the same page, which says nothing about the right one.
 */
function openTyped(
  run: PhoneRun,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  digits: string
): void {
  const ip = ipOf(request);
  // (locked out, any six digits get the page that says how long to wait, the right ones or not)
  const locked = run.pairing.rest(ip) > 0;
  const found = locked ? digits.length === 6 : "/" + digits + "/" === baseOf(run);
  if (!locked && !found && digits !== "") run.pairing.wrong(ip, false);
  // (not for good: "Forget phones" ends an address)
  response.writeHead(302, { Location: found ? "/" + digits + "/" : WRONG_ADDRESS });
  response.end();
}

/** The one answer for anybody on the network: a boolean, or 503 while nothing sure is known. */
function serveReady(
  deps: PhoneDeps,
  request: http.IncomingMessage,
  response: http.ServerResponse
): void {
  if (request.method !== "GET") {
    notFound(response);
    return;
  }
  deps
    .ready()
    .then(function (tv) {
      if (tv === null) fail(response, 503, "NOT_KNOWN");
      else send(response, 200, { v: 1, tv: tv });
    })
    .then(undefined, dropRequest(deps, response));
}

/** Whether the request is for this host and, when it says, from this page's origin. */
function fromThisPage(request: http.IncomingMessage, host: string): boolean {
  const origin = request.headers.origin;
  return request.headers.host === host && (origin === undefined || origin === "http://" + host);
}

export function startPhoneServer(deps: PhoneDeps): PhoneServer | null {
  const address = deps.address ?? lanAddress();
  if (address === null) {
    deps.log("phone-no-network");
    return null;
  }
  const run: PhoneRun = {
    deps: deps,
    pairing: createPairing(
      function () {
        return deps.now();
      },
      function () {
        deps.emit({ type: "catalog", data: { phone: true } });
      }
    ),
    streams: [],
    started: {},
    texts: [],
    paired: 0,
    device: "",
    hereTold: ""
  };
  // "<address>:<port>" while the server listens, else "". Kept as text: a server that was closed has
  // no address, and a connection that is still open can ask it after that.
  let host = "";
  let closed = false;
  let settle!: (ok: boolean) => void;
  const sockets: Socket[] = [];

  const codeIsRight = function (request: http.IncomingMessage, code: string): boolean {
    const right =
      run.pairing.rest(ipOf(request)) === 0 && code.toUpperCase() === run.pairing.code();
    // One computer or phone per code: the next needs the one the TV shows after it.
    if (right) run.pairing.renew(deps.now());
    else run.pairing.wrong(ipOf(request), true);
    return right;
  };
  const answer = function (request: http.IncomingMessage, response: http.ServerResponse): void {
    const path = String(request.url).split("?")[0];
    // A page from another origin, or for another host: nothing to see.
    if (!fromThisPage(request, host)) {
      notFound(response);
      return;
    }
    // Before the lockout: it is no guess at the path, and a locked address may still ask it.
    if (request.url === READY_PATH) {
      serveReady(deps, request, response);
      return;
    }
    // (it has its own limits, computers.ts: a phone's wrong path does not stop a computer)
    if (deps.computer && /^\/computer(\/|$)/.test(path)) {
      deps.computer(request, response, codeIsRight).then(undefined, dropRequest(deps, response));
      return;
    }
    // A paired phone goes on; anyone else is locked out as for wrong codes, the right path or not.
    const base = baseOf(run);
    const inBase = path.startsWith(base);
    const known = inBase ? deps.phones.find(cookieOf(request)) : null;
    // (the page itself says how long to wait. It comes for any six digits, so it tells nobody
    // whether a guess was right)
    const file = /^(\/(?:0|[0-9]{6})\/)([a-z0-9.]*)$/.exec(path);
    const isPage = request.method === "GET" && file && (file[2] === "" || has(FILES, file[2]));
    if (isPage && (file[1] === WRONG_ADDRESS || run.pairing.rest(ipOf(request)) > 0)) {
      serveFile(deps.widgetDir, request, response, file[2] || "index.html");
      return;
    }
    const typed = /^\/([0-9]*)\/?$/.exec(path.replace(/%20/g, ""));
    if (request.method === "GET" && typed && !inBase) {
      openTyped(run, request, response, typed[1]);
      return;
    }
    if (!known && refuseWhileLocked(run, request, response)) return;
    if (inBase) serveRoute(run, request, response, path.substring(base.length), known);
    else {
      // a path of digits is a guess at this one (a browser's own asks, like the icon, are not)
      if (/^\/[0-9]/.test(path)) run.pairing.wrong(ipOf(request), false);
      notFound(response);
    }
  };
  const server = http.createServer(function (request, response) {
    if (closed) {
      request.socket.destroy();
      return;
    }
    // Whatever a request does, it ends here: thrown further, it would end the store's whole service.
    try {
      answer(request, response);
    } catch (error) {
      dropRequest(deps, response)(error);
    }
  });
  server.maxConnections = CONNECTIONS_MAX;
  server.on("connection", function (socket: Socket) {
    if (closed) {
      socket.destroy();
      return;
    }
    sockets.push(socket);
    socket.on("close", function () {
      sockets.splice(sockets.indexOf(socket), 1);
    });
  });

  const phone: PhoneServer = {
    address: address,
    get url() {
      return host === "" ? "" : "http://" + host + baseOf(run);
    },
    get code() {
      return run.pairing.code();
    },
    get paired() {
      return run.paired;
    },
    get device() {
      return run.device;
    },
    get here() {
      return here(run);
    },
    get known() {
      return deps.phones.list().map(function (phone) {
        return phone.name;
      });
    },
    get port() {
      return (server.address() as { port: number } | null)?.port ?? 0;
    },
    ready: new Promise<boolean>(function (resolve) {
      settle = resolve;
      server.on("error", function (error: unknown) {
        // A listen error always carries its errno code (EADDRINUSE, EADDRNOTAVAIL, ...).
        deps.log("phone-server-failed", String((error as { code?: unknown }).code));
        resolve(false);
      });
      server.listen(deps.port ?? PHONE_PORT, address, function () {
        // Closed while the address was looked up: Node 18 (the TV's) still listens then, newer
        // Nodes drop the listen. Its CI job runs the test for this.
        /* c8 ignore next 4 -- reached on Node 18 only; coverage is measured on Node 22 */
        if (closed) {
          server.close();
          return;
        }
        host = address + ":" + String((server.address() as { port: number }).port);
        resolve(true);
      });
    }),
    tvChanged: function () {
      const tv = deps.tv();
      run.streams.forEach(function (stream) {
        tell(stream.response, "tv", tv);
      });
    },
    forget: function () {
      deps.phones.forget();
      run.pairing.renew(deps.now());
      endForgotten(run);
    },
    close: function () {
      closed = true;
      run.pairing.stop();
      // Not listening yet: ready answers false now.
      settle(false);
      host = "";
      server.close();
      // The event streams end as a phone expects; every other connection is dropped (Node 4 has no
      // closeAllConnections). A stream that does not end is refused at its next request.
      const ending = run.streams.map(function (stream) {
        const socket = stream.response.socket;
        // (a TV that is switched off sends no such word: the page then says that it does not answer)
        tell(stream.response, "closed", {});
        stream.response.end(function () {
          if (socket) socket.destroy();
        });
        return socket;
      });
      sockets.slice().forEach(function (socket) {
        const isEnding = ending.some(function (one) {
          return one === socket;
        });
        if (!isEnding) socket.destroy();
      });
    }
  };
  return phone;
}
