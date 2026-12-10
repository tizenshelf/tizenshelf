// SPDX-License-Identifier: GPL-3.0-only
// The phone page's server: a second listener on the TV's LAN address, only while the store runs.
// A random path of six digits per start, a 4-character code shown on the TV pairs one phone, the
// phone gets a session cookie. Five wrong paths or codes from one address in a minute lock that
// address for a minute. Twenty wrong codes from all addresses together lock everyone and change the
// code: a wrong code needs the right path, so only someone who knows it can do that. Wrong paths
// from elsewhere never keep the owner's phone out; the code is the guard that counts for everyone.
// Reachable from the phone: browse, install (queued as "phone"), queue events and the one-shot
// certificate backup. Undo, remove and settings have no route here at all.

import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { StoreEvent } from "./api";

// Not 2712: other TV apps serve their own phone pages there (Nuvio's certificate sign-in does).
export const PHONE_PORT = 2792;
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_WRONG = 5;
export const WINDOW_MS = 60 * 1000;
/** Wrong codes from all addresses together in a minute before pairing stops for everyone. */
export const MAX_WRONG_ALL = 20;
const COOKIE = "os_phone";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols: no I and O, no 0 and 1
const MAX_BODY_BYTES = 2048;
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
  /** Queues an install with reason "phone"; a rejection carries a `code`. */
  install(entryId: string): Promise<void>;
  /** A kept app icon by its SHA-256, or null. */
  icon?(sha256: string): Buffer | null;
  /** `tizenshelf dev` from a paired PC: installs a development app. Left out, the route is 404. */
  devInstall?(body: Record<string, unknown>): Promise<void>;
  /** Whether the TV allows a development install now (For developers is open there). */
  devAllowed?(): boolean;
  log(event: string, detail?: unknown): void;
}

export interface PhoneServer {
  /** `http://<tv-ip>:<port>/<six digits>/`, "" until the listener is up. */
  readonly url: string;
  /** The pairing code now valid (a fresh one once it expired or was used). */
  readonly code: string;
  /** How many phones are paired in this run. */
  readonly paired: number;
  readonly port: number;
  /** Resolves true once listening, false when the port could not be taken. */
  ready: Promise<boolean>;
  close(): void;
  /** The phone may download this once (the TV's "Back up to your phone"); then it is gone. */
  armBackup(blob: Buffer): void;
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

function randomCode(): string {
  const bytes = crypto.randomBytes(4);
  let code = "";
  for (let i = 0; i < 4; i += 1) code += ALPHABET.charAt(bytes[i] & 31);
  return code;
}

function readBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise(function (resolve, reject) {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", function (chunk: Buffer) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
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

/** Answers a request that queues a job: 409 while another runs, 500 for the unexpected, else 400. */
function answerQueued(response: http.ServerResponse, queued: Promise<void>): void {
  queued.then(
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
}

export function startPhoneServer(deps: PhoneDeps): PhoneServer | null {
  const address = deps.address ?? lanAddress();
  if (address === null) {
    deps.log("phone-no-network");
    return null;
  }
  // digits type on a phone's keyboard next to the address's own; a million of them, at most five
  // guesses a minute from one address
  const base = "/" + sixDigits() + "/";
  const sessions: Record<string, true> = {};
  const failures: Record<string, { times: number[]; lockedUntil: number }> = {};
  // Every address together: a network that claims many addresses still gets few codes.
  const everyone = { times: [] as number[], lockedUntil: 0 };
  const streams: http.ServerResponse[] = [];
  let paired = 0;
  let code = randomCode();
  let codeAt = deps.now();
  let backup: Buffer | null = null;
  let listening = false;
  let closed = false;
  let settle!: (ok: boolean) => void;

  const currentCode = function (): string {
    if (deps.now() - codeAt >= CODE_TTL_MS) {
      code = randomCode();
      codeAt = deps.now();
    }
    return code;
  };
  const hostHeader = function (): string {
    // Only asked while the server listens (a request, or the url once listening).
    return address + ":" + String((server.address() as { port: number }).port);
  };
  /**
   * Counts a wrong code or path; the fifth inside a minute locks that address for a minute. The
   * twentieth wrong code from all addresses together locks pairing for everyone.
   */
  const wrong = function (ip: string, isCode: boolean): void {
    const now = deps.now();
    const entry = failures[ip] ?? { times: [], lockedUntil: 0 };
    entry.times = entry.times
      .filter(function (time) {
        return now - time < WINDOW_MS;
      })
      .concat([now]);
    if (entry.times.length >= MAX_WRONG) {
      entry.lockedUntil = now + WINDOW_MS;
      entry.times = [];
    }
    failures[ip] = entry;
    if (!isCode) return;
    everyone.times = everyone.times
      .filter(function (time) {
        return now - time < WINDOW_MS;
      })
      .concat([now]);
    if (everyone.times.length >= MAX_WRONG_ALL) {
      // Pairing stops for a minute and the code changes, so nothing learnt about it is worth keeping.
      everyone.lockedUntil = now + WINDOW_MS;
      everyone.times = [];
      code = randomCode();
      codeAt = now;
    }
  };

  // A connection that is already gone has no address: it counts as "undefined".
  const ipOf = function (request: http.IncomingMessage): string {
    return String(request.socket.remoteAddress);
  };
  /** Answers 429 and returns true while that address, or everyone, may not guess. */
  const locked = function (request: http.IncomingMessage, response: http.ServerResponse): boolean {
    const now = deps.now();
    const entry = failures[ipOf(request)] as { lockedUntil: number } | undefined;
    if (!((entry && entry.lockedUntil > now) || everyone.lockedUntil > now)) return false;
    send(response, 429, { code: "TOO_MANY" }, { "Retry-After": "60" });
    return true;
  };

  const pair = function (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    body: Record<string, unknown>
  ): void {
    const ip = ipOf(request);
    const now = deps.now();
    if (locked(request, response)) return;
    const given = typeof body.code === "string" ? body.code.toUpperCase() : "";
    if (given.length !== 4 || given !== currentCode()) {
      wrong(ip, true);
      fail(response, 403, "BAD_CODE");
      return;
    }
    // One pairing per code: the next phone needs the code the TV shows after this one.
    code = randomCode();
    codeAt = now;
    const token = crypto.randomBytes(16).toString("hex");
    sessions[token] = true;
    paired += 1;
    deps.log("phone-paired", paired);
    send(
      response,
      200,
      { ok: true },
      { "Set-Cookie": COOKIE + "=" + token + "; Path=" + base + "; HttpOnly; SameSite=Strict" }
    );
  };

  const view = function (): unknown {
    const state = (deps.state() ?? {}) as {
      apps?: { entryId: string; status: string; version: string; updateVersion?: string | null }[];
      queue?: unknown[];
      catalog?: { entries?: unknown[] } | null;
      icons?: Record<string, string>;
    };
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
      catalog: state.catalog ? { entries: state.catalog.entries ?? [] } : null,
      icons: state.icons ?? {},
      backup: backup !== null
    };
  };

  const openStream = function (response: http.ServerResponse): void {
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive"
    });
    response.write(": ready\n\n");
    streams.push(response);
    const unsubscribe = deps.subscribe(function (event) {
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
      const at = streams.indexOf(response);
      if (at >= 0) streams.splice(at, 1);
    };
    response.on("close", release);
    response.on("finish", release);
  };

  /** `name` is one of FILES (the router only sends those). */
  const serveFile = function (response: http.ServerResponse, name: string): void {
    let data: Buffer;
    try {
      data = fs.readFileSync(deps.widgetDir + "/phone/" + name);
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
  };

  const sendIcon = function (response: http.ServerResponse, sha256: string): void {
    const data = deps.icon ? deps.icon(sha256) : null;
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
  };

  /** The certificate backup the TV armed, once; then it is gone. */
  const sendBackup = function (response: http.ServerResponse): void {
    if (backup === null) {
      fail(response, 404, "NO_BACKUP");
      return;
    }
    const blob = backup;
    backup = null;
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="tizenshelf-certificate-backup.json"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(blob);
  };

  const install = function (request: http.IncomingMessage, response: http.ServerResponse): void {
    const queued = readBody(request).then(function (body) {
      const id = body.entryId;
      if (typeof id !== "string" || !ENTRY_ID.test(id)) {
        throw codedError("BAD_REQUEST", "entryId must be a catalog id");
      }
      return deps.install(id);
    });
    answerQueued(response, queued);
  };

  const devInstall = function (request: http.IncomingMessage, response: http.ServerResponse): void {
    if (!deps.devInstall) {
      fail(response, 404, "NOT_FOUND");
      return;
    }
    if (deps.devAllowed && !deps.devAllowed()) {
      fail(response, 403, "DEV_CLOSED");
      return;
    }
    const devInstall = deps.devInstall.bind(deps);
    // A connection that is already gone matches no devUrl ("undefined" is not an address).
    const remote = String(request.socket.remoteAddress).replace(/^::ffff:/, "");
    const queued = readBody(request).then(function (body) {
      // The dev server must be on the machine that asks: nobody installs a page from elsewhere.
      if (typeof body.devUrl !== "string" || !body.devUrl.startsWith("http://" + remote + ":")) {
        throw codedError("BAD_REQUEST", "devUrl must be on the machine that asks");
      }
      return devInstall(body);
    });
    answerQueued(response, queued);
  };

  // What a paired phone may ask, by "<method> <route>".
  const servePaired = function (
    key: string,
    request: http.IncomingMessage,
    response: http.ServerResponse
  ): void {
    switch (key) {
      case "GET state":
        send(response, 200, view());
        return;
      case "GET events":
        openStream(response);
        return;
      case "GET backup":
        sendBackup(response);
        return;
      case "POST install":
        install(request, response);
        return;
      case "POST dev/install":
        devInstall(request, response);
        return;
      default:
        fail(response, 404, "NOT_FOUND");
    }
  };

  /** `route` is the path after the base. */
  const serveRoute = function (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    route: string,
    session: boolean
  ): void {
    if (request.method === "GET" && (route === "" || has(FILES, route))) {
      serveFile(response, route === "" ? "index.html" : route);
      return;
    }
    if (request.method === "POST" && route === "pair") {
      readBody(request).then(
        function (body) {
          pair(request, response, body);
        },
        function () {
          fail(response, 400, "BAD_REQUEST");
        }
      );
      return;
    }
    if (!session) {
      fail(response, 401, "NOT_PAIRED");
      return;
    }
    const icon = /^icon\/([0-9a-f]{64})$/.exec(route);
    if (request.method === "GET" && icon) {
      sendIcon(response, icon[1]);
      return;
    }
    servePaired(String(request.method) + " " + route, request, response);
  };

  /** A path outside the base: the address without its last slash, or a guess. */
  const outsideBase = function (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    path: string
  ): void {
    if (path === base.slice(0, -1)) {
      // the address as the TV shows it, without the last slash
      response.writeHead(301, { Location: base });
      response.end();
      return;
    }
    // a path of digits is a guess at this one (a browser's own asks, like the icon, are not)
    if (/^\/[0-9]/.test(path)) wrong(ipOf(request), false);
    notFound(response);
  };

  /** Whether the request is for this host and, when it says, from this page's origin. */
  const fromThisPage = function (request: http.IncomingMessage): boolean {
    const origin = request.headers.origin;
    return (
      request.headers.host === hostHeader() &&
      (origin === undefined || origin === "http://" + hostHeader())
    );
  };

  const server = http.createServer(function (request, response) {
    const path = String(request.url).split("?")[0];
    // A page from another origin, or for another host: nothing to see.
    if (!fromThisPage(request)) {
      notFound(response);
      return;
    }
    // A paired phone goes on; anyone else is locked out as for wrong codes, the right path or not.
    const session = has(sessions, cookieOf(request));
    if (!(session && path.startsWith(base)) && locked(request, response)) return;
    if (path.startsWith(base)) serveRoute(request, response, path.substring(base.length), session);
    else outsideBase(request, response, path);
  });

  const phone: PhoneServer = {
    get url() {
      return listening ? "http://" + hostHeader() + base : "";
    },
    get code() {
      return currentCode();
    },
    get paired() {
      return paired;
    },
    get port() {
      return (server.address() as { port: number } | null)?.port ?? 0;
    },
    ready: new Promise<boolean>(function (resolve) {
      settle = resolve;
      server.once("error", function (error: unknown) {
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
        listening = true;
        resolve(true);
      });
    }),
    close: function () {
      closed = true;
      // Not listening yet: ready answers false now.
      settle(false);
      listening = false;
      backup = null;
      streams.forEach(function (stream) {
        stream.end();
      });
      server.close();
    },
    armBackup: function (blob) {
      backup = blob;
    }
  };
  return phone;
}
