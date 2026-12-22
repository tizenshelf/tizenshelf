// SPDX-License-Identifier: GPL-3.0-only
// The phone page's server: a second listener on the TV's LAN address, only while the store runs.
// A random path of six digits per start, a 4-character code shown on the TV pairs one phone, the
// phone gets a session cookie. Five wrong paths or codes from one address in a minute lock that
// address for a minute. Twenty wrong codes from all addresses together lock everyone and change the
// code: a wrong code needs the right path, so only someone who knows it can do that. Wrong paths
// from elsewhere never keep the owner's phone out; the code is the guard that counts for everyone.
// Reachable from the phone: browse, install (queued as "phone") and queue events. Undo, remove
// and settings have no route here at all.
// GET /ready needs no path and no code: one boolean for the installer (ready.ts, docs/handoff.md).

import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import type { Socket } from "net";
import * as os from "os";
import { codedError } from "@tizenshelf/core/dist/errors";
import { READY_PATH, READY_PORT } from "@tizenshelf/core/dist/store-ready";
import type { StoreEvent } from "./api";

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
/** An entry file for `tizenshelf preview`: the catalog's largest is under 8 KB. */
const MAX_ENTRY_BYTES = 64 * 1024;
const KEEPALIVE_MS = 15000;
const ENTRY_ID = /^[a-z0-9-]{3,40}$/;
const FILES: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "phone.js": "application/javascript; charset=utf-8",
  "phone.css": "text/css; charset=utf-8",
  "overpass.woff2": "font/woff2"
};
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

export interface PhoneDeps {
  /** The widget's folder; the phone page's files are in `<widgetDir>/phone`. */
  widgetDir: string;
  /** The TV's LAN address; found from the network interfaces when absent. */
  address?: string;
  /** 0 picks a free port (tests). */
  port?: number;
  now(): number;
  /** The store's /state; the phone gets a trimmed copy. */
  state(): unknown;
  subscribe(listener: (event: StoreEvent) => void): () => void;
  emit(event: StoreEvent): void;
  /** Queues an install with reason "phone"; a rejection carries a `code`. */
  install(entryId: string): Promise<void>;
  /** A kept app icon by its SHA-256, or null. */
  icon?(sha256: string): Buffer | null;
  /** `tizenshelf dev` from a paired PC: installs a development app. Left out, the route is 404. */
  devInstall?(body: Record<string, unknown>): Promise<void>;
  /** `tizenshelf preview` from a paired PC: shows an entry file as a preview. */
  devPreview?(entry: unknown): void;
  /** Whether the TV allows a development install now (For developers is open there). */
  devAllowed?(): boolean;
  /** Whether the TV takes the store's own connection, or null when that is not known now (ready.ts). */
  ready(): Promise<boolean | null>;
  log(event: string, detail?: unknown): void;
}

export interface PhoneServer {
  /** `http://<tv-ip>:<port>/<six digits>/`, "" until the listener is up. */
  readonly url: string;
  /** The pairing code now valid (a fresh one once it expired or was used). */
  readonly code: string;
  /** How many phones are paired in this run. */
  readonly paired: number;
  /** What kind of device paired last, for the TV's words: "android", "iphone", "ipad" or "". */
  readonly device: string;
  readonly port: number;
  /** Resolves true once listening, false when the port could not be taken. */
  ready: Promise<boolean>;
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

export function randomCode(): string {
  const bytes = crypto.randomBytes(4);
  let code = "";
  for (let i = 0; i < 4; i += 1) code += ALPHABET.charAt(bytes[i] & 31);
  return code;
}

function readBody(
  request: http.IncomingMessage,
  max = MAX_BODY_BYTES
): Promise<Record<string, unknown>> {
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
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        const value = (text === "" ? {} : JSON.parse(text)) as unknown;
        if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
        resolve(value as Record<string, unknown>);
      } catch {
        reject(codedError("BAD_REQUEST", "The request body is not a JSON object"));
      }
    });
    request.on("error", function () {
      reject(codedError("BAD_REQUEST", "The request could not be read"));
    });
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

function send(response: http.ServerResponse, status: number, value: unknown, extra?: object): void {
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

// A connection that is already gone has no address: it counts as "undefined".
function ipOf(request: http.IncomingMessage): string {
  return String(request.socket.remoteAddress);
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
  /** Whether that address, or everyone, may not guess now. */
  locked(ip: string): boolean;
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
    locked: function (ip) {
      const at = now();
      const entry = failures[ip] as { lockedUntil: number } | undefined;
      return (entry !== undefined && entry.lockedUntil > at) || everyone.lockedUntil > at;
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
  /** "/<six digits>/" */
  base: string;
  /** The session cookies of paired phones. */
  sessions: Record<string, true>;
  pairing: Pairing;
  streams: http.ServerResponse[];
  paired: number;
  device: string;
}

/** Answers 429 and returns true while that address, or everyone, may not guess. */
function refuseWhileLocked(
  run: PhoneRun,
  request: http.IncomingMessage,
  response: http.ServerResponse
): boolean {
  if (!run.pairing.locked(ipOf(request))) return false;
  send(response, 429, { code: "TOO_MANY" }, { "Retry-After": "60" });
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
  const token = crypto.randomBytes(16).toString("hex");
  run.sessions[token] = true;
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
  send(
    response,
    200,
    { ok: true },
    { "Set-Cookie": COOKIE + "=" + token + "; Path=" + run.base + "; HttpOnly; SameSite=Strict" }
  );
}

/** The store's state trimmed to what the phone page shows. */
function phoneView(stateNow: unknown): unknown {
  const state = (stateNow ?? {}) as {
    apps?: { entryId: string; status: string; version: string; updateVersion?: string | null }[];
    queue?: unknown[];
    failures?: Record<string, { code: string }>;
    catalog?: { entries?: unknown[] } | null;
    icons?: Record<string, string>;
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
    icons: state.icons ?? {}
  };
}

/** The queue events, as Server-Sent Events. */
function openStream(run: PhoneRun, response: http.ServerResponse): void {
  response.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    Connection: "keep-alive"
  });
  response.write(": ready\n\n");
  run.streams.push(response);
  const unsubscribe = run.deps.subscribe(function (event) {
    if (event.type !== "queue") return;
    response.write("event: queue\ndata: " + JSON.stringify(event.data) + "\n\n");
  });
  const keepalive = setInterval(function () {
    response.write(": ping\n\n");
  }, KEEPALIVE_MS);
  // `end()` (a stop) emits "finish", not "close": either way nothing may write to it again.
  const release = function (): void {
    clearInterval(keepalive);
    unsubscribe();
    const at = run.streams.indexOf(response);
    if (at >= 0) run.streams.splice(at, 1);
  };
  response.on("close", release);
  response.on("finish", release);
}

/** `name` is one of FILES (the router only sends those). */
function serveFile(widgetDir: string, response: http.ServerResponse, name: string): void {
  let data: Buffer;
  try {
    data = fs.readFileSync(widgetDir + "/phone/" + name);
  } catch {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": FILES[name],
    "Cache-Control": "no-cache",
    "Content-Security-Policy": CSP,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(data);
}

function sendIcon(data: Buffer | null, response: http.ServerResponse): void {
  if (!data) {
    notFound(response);
    return;
  }
  response.writeHead(200, {
    "Content-Type": "image/png",
    "Cache-Control": "max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(data);
}

function install(
  deps: PhoneDeps,
  request: http.IncomingMessage,
  response: http.ServerResponse
): void {
  const queued = readBody(request).then(function (body) {
    const id = body.entryId;
    if (typeof id !== "string" || !ENTRY_ID.test(id)) {
      throw codedError("BAD_REQUEST", "entryId must be a catalog id");
    }
    return deps.install(id);
  });
  answerQueued(deps, response, queued);
}

function devInstall(
  deps: PhoneDeps,
  request: http.IncomingMessage,
  response: http.ServerResponse
): void {
  if (!deps.devInstall) {
    fail(response, 404, "NOT_FOUND");
    return;
  }
  if (deps.devAllowed && !deps.devAllowed()) {
    fail(response, 403, "DEV_CLOSED");
    return;
  }
  const installDev = deps.devInstall.bind(deps);
  // A connection that is already gone matches no devUrl ("undefined" is not an address).
  const remote = String(request.socket.remoteAddress).replace(/^::ffff:/, "");
  const queued = readBody(request).then(function (body) {
    // The dev server must be on the machine that asks: nobody installs a page from elsewhere.
    if (typeof body.devUrl !== "string" || !body.devUrl.startsWith("http://" + remote + ":")) {
      throw codedError("BAD_REQUEST", "devUrl must be on the machine that asks");
    }
    return installDev(body);
  });
  answerQueued(deps, response, queued);
}

function devPreview(
  deps: PhoneDeps,
  request: http.IncomingMessage,
  response: http.ServerResponse
): void {
  const show = deps.devPreview?.bind(deps);
  if (!show) {
    fail(response, 404, "NOT_FOUND");
    return;
  }
  if (deps.devAllowed && !deps.devAllowed()) {
    fail(response, 403, "DEV_CLOSED");
    return;
  }
  readBody(request, MAX_ENTRY_BYTES)
    .then(function (body) {
      show(body.entry);
    })
    .then(
      function () {
        send(response, 200, { ok: true });
      },
      function (error: unknown) {
        // the developer is told which field is wrong
        const coded = error as { code?: unknown; message?: unknown };
        send(response, 400, { code: coded.code, message: String(coded.message) });
      }
    )
    .then(undefined, dropRequest(deps, response));
}

/** What a paired phone may ask, by "<method> <route>". */
function servePaired(
  run: PhoneRun,
  key: string,
  request: http.IncomingMessage,
  response: http.ServerResponse
): void {
  switch (key) {
    case "GET state":
      send(response, 200, phoneView(run.deps.state()));
      return;
    case "GET events":
      openStream(run, response);
      return;
    case "POST install":
      install(run.deps, request, response);
      return;
    case "POST dev/install":
      devInstall(run.deps, request, response);
      return;
    case "POST dev/preview":
      devPreview(run.deps, request, response);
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
  session: boolean
): void {
  if (request.method === "GET" && (route === "" || has(FILES, route))) {
    serveFile(run.deps.widgetDir, response, route === "" ? "index.html" : route);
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
  if (!session) {
    fail(response, 401, "NOT_PAIRED");
    return;
  }
  const icon = /^icon\/([0-9a-f]{64})$/.exec(route);
  if (request.method === "GET" && icon) {
    sendIcon(run.deps.icon ? run.deps.icon(icon[1]) : null, response);
    return;
  }
  servePaired(run, String(request.method) + " " + route, request, response);
}

/** A path outside the base: the address without its last slash, or a guess. */
function outsideBase(
  run: PhoneRun,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  path: string
): void {
  if (path === run.base.slice(0, -1)) {
    // the address as the TV shows it, without the last slash
    response.writeHead(301, { Location: run.base });
    response.end();
    return;
  }
  // a path of digits is a guess at this one (a browser's own asks, like the icon, are not)
  if (/^\/[0-9]/.test(path)) run.pairing.wrong(ipOf(request), false);
  notFound(response);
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
    // digits type on a phone's keyboard next to the address's own; a million of them, at most five
    // guesses a minute from one address
    base: "/" + sixDigits() + "/",
    sessions: {},
    pairing: createPairing(
      function () {
        return deps.now();
      },
      function () {
        deps.emit({ type: "catalog", data: { phone: true } });
      }
    ),
    streams: [],
    paired: 0,
    device: ""
  };
  // "<address>:<port>" while the server listens, else "". Kept as text: a server that was closed has
  // no address, and a connection that is still open can ask it after that.
  let host = "";
  let closed = false;
  let settle!: (ok: boolean) => void;
  const sockets: Socket[] = [];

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
    // A paired phone goes on; anyone else is locked out as for wrong codes, the right path or not.
    const inBase = path.startsWith(run.base);
    const session = has(run.sessions, cookieOf(request));
    if (!(session && inBase) && refuseWhileLocked(run, request, response)) return;
    if (inBase) serveRoute(run, request, response, path.substring(run.base.length), session);
    else outsideBase(run, request, response, path);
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
    get url() {
      return host === "" ? "" : "http://" + host + run.base;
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
        const socket = stream.socket;
        stream.end(function () {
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
