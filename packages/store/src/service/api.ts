// SPDX-License-Identifier: GPL-3.0-only
// The store's local API: loopback only, one token, JSON in and out, Server-Sent Events for progress.

import * as crypto from "crypto";
import * as http from "http";
import * as urlModule from "url";
import { codedError, type CodedError } from "@tizenshelf/core/dist/errors";
import { MADE_MAX } from "./icons";
import { QR_MAX, qrPath } from "./qr";
import { contains, plain } from "./util";

export const API_PORT = 2790;
export type Policy = "auto" | "ask" | "manual";

export interface StoreEvent {
  /**
   * "preview": an entry to preview arrived (`open`: from a computer, so the page shows it).
   * "testing": /testing changed; `what` is "list", "answer", "computer" or "adopted" (then `from`
   * and `id` are the app's old and new entry id).
   * "phone": somebody types on a phone (`search` is all of the text), or, without it, a phone
   * opened or left the page: read the state again.
   * "tv": the TV takes the store's own connection, or not any more; `data` is `tv` of the state.
   * "handoff": `compare` of the state changed.
   */
  type: "queue" | "catalog" | "notice" | "preview" | "testing" | "phone" | "tv" | "handoff";
  data: unknown;
}

/** What the store's page has on the screen, so that a phone can draw it. */
export interface Showing {
  page: "home" | "search" | "app" | "apps" | "settings" | "other";
  /** The app in front, or "". */
  app: string;
  /** The text in Search. */
  letters: string;
}

/** What the routes do; the controller implements it. A rejection carries a `code`. */
export interface StoreActions {
  install(entryId: string): Promise<void>;
  /** `replace`: the person agreed that a copy signed with another key is removed first. */
  update(entryId: string, replace?: boolean): Promise<void>;
  /** Stops the app's download; a job past its download goes on. */
  cancel(entryId: string): Promise<void>;
  /** The person was asked about the app's update. */
  asked(entryId: string): Promise<void>;
  /** The page has drawn the number that the person compares with the installer's. */
  numberDrawn(number: string): Promise<void>;
  undo(entryId: string): Promise<void>;
  remove(entryId: string): Promise<void>;
  setPolicy(entryId: string, policy: Policy): Promise<void>;
  setSettings(patch: Record<string, unknown>): Promise<void>;
  refreshCatalog(): Promise<void>;
  /** Looks whether the store's apps are still on the TV: while the store was away, some can be gone. */
  look(): Promise<void>;
  health(): Promise<unknown>;
  /** Tries whether the TV takes the store's own connection now; null when it does not say. */
  tv(): Promise<unknown>;
  open(entryId: string): Promise<void>;
  /** An app opened and looks for its update; `packageId` is "" when the TV does not name it. */
  opened(packageId: string): Promise<void>;
  certRemoveShared(): Promise<{ removed: boolean }>;
  /** Development apps and tried ones: remove them all, DevTools per app. */
  devRemoveAll(): Promise<void>;
  setDevtools(entryId: string, on: boolean): Promise<{ port?: number }>;
  /** The place "Testing" (testing.ts). */
  testing(): unknown;
  testingRefresh(): Promise<void>;
  testingOpen(pull: number): Promise<{ id: string }>;
  testingClose(): Promise<void>;
  testingKeep(entryId: string): Promise<void>;
  testingComputer(open: boolean): Promise<void>;
  testingAnswer(id: string, allow: boolean): Promise<void>;
  testingForget(): Promise<void>;
  /** The page shows something else now. */
  showing(view: Showing): Promise<void>;
  /** Ends every phone that was let in, and makes a new address. */
  forgetPhones(): Promise<void>;
}

export interface ApiDeps {
  /** 0 picks a free port (tests). */
  port: number;
  /** The token every request must carry; read on each request. */
  token(): string;
  state(): unknown;
  subscribe(listener: (event: StoreEvent) => void): () => void;
  actions: StoreActions;
  /** A kept app icon or screenshot by its SHA-256, or a drawing of one by its name, or null. */
  icon?(sha256: string): Buffer | null;
  /** Keeps the page's drawing of a kept picture (icons.ts); false when it is not one. */
  keepMade?: (name: string, data: Buffer) => boolean;
}

export interface RunningApi {
  /** The port in use once `ready` has resolved. */
  port: number;
  ready: Promise<void>;
  close(): void;
}

const MAX_BODY_BYTES = 16 * 1024;
const KEEPALIVE_MS = 15000;
// (the "_" of an app that is only tried is in no id of the catalog)
const ENTRY_ID = /^[a-z0-9_-]{3,48}$/;
const POLICIES = ["auto", "ask", "manual"];
const PAGES = ["home", "search", "app", "apps", "settings", "other"];
/** The longest text of Search that goes between the TV and a phone. */
export const LETTERS_MAX = 40;
const CONFLICTS = [
  "BUSY_APP_RUNNING",
  "UNDO_EXPIRED",
  "UNDO_REVOKED",
  "HASH_MISMATCH",
  "JOB_RUNNING",
  "NOT_INSTALLED",
  "NOT_AVAILABLE",
  "SDB_CLOSED",
  "SDB_UNREACHABLE",
  "NO_IDENTITY",
  "IDENTITY_OTHER_TV",
  "IDENTITY_EXPIRED",
  "UNSUPPORTED_IDENTITY_FORMAT",
  "BAD_PASSWORD",
  "PULL_NOT_ENTRY",
  "PULL_NOT_SCANNED",
  "TESTING_OFF",
  "TRIAL_BLOCKED",
  "TRIAL_GONE",
  "TRIAL_NEEDS_TIZEN",
  "TRIAL_VIRUS",
  "TRIAL_WITHDRAWN",
  "COMPUTER_GONE",
  "DEVTOOLS_FAILED",
  "GITHUB_UNREACHABLE"
];
const BAD_REQUESTS = ["UNKNOWN_ENTRY", "BAD_REQUEST", "PREVIEW_INVALID"];

type Body = Record<string, unknown>;

function sameSecret(expected: string, given: string): boolean {
  // Node 4 has no crypto.timingSafeEqual; an empty secret never matches.
  let difference = expected.length ^ given.length;
  for (let i = 0; i < expected.length; i += 1) {
    difference |= expected.charCodeAt(i) ^ given.charCodeAt(i % Math.max(given.length, 1));
  }
  return expected.length > 0 && difference === 0;
}

/** What the service answers to a nonce: only whoever holds the token can compute it. */
export function proveToken(token: string, nonce: string): string {
  return crypto.createHmac("sha256", token).update(nonce).digest("hex");
}

/**
 * Asks whoever listens on `port` to prove it holds `token`: true for a twin of this service, false
 * for any other program, which cannot compute the answer. Sends only a random nonce, never the token.
 */
export function probePort(port: number, token: string): Promise<boolean> {
  return new Promise<boolean>(function (resolve) {
    const nonce = crypto.randomBytes(16).toString("hex");
    const request = http.get(
      { host: "127.0.0.1", port: port, path: "/whoami?nonce=" + nonce },
      function (response) {
        const chunks: Buffer[] = [];
        response.on("data", function (chunk: Buffer) {
          if (chunks.length < 16) chunks.push(chunk);
        });
        response.on("end", function () {
          try {
            const proof = (
              JSON.parse(Buffer.concat(chunks).toString("utf8")) as { proof?: unknown }
            ).proof;
            resolve(typeof proof === "string" && sameSecret(proveToken(token, nonce), proof));
          } catch {
            resolve(false);
          }
        });
        response.on("error", function () {
          resolve(false);
        });
      }
    );
    request.setTimeout(3000, function () {
      request.abort();
      resolve(false);
    });
    request.on("error", function () {
      resolve(false);
    });
  });
}

function allowedOrigin(origin: string): boolean {
  return origin === "null" || origin.startsWith("file://");
}

function allowedHost(host: string, port: number): boolean {
  return host === "127.0.0.1:" + String(port) || host === "localhost:" + String(port);
}

function statusFor(code: string | undefined): number {
  if (code !== undefined && contains(CONFLICTS, code)) return 409;
  if (code !== undefined && contains(BAD_REQUESTS, code)) return 400;
  return 500;
}

function readBody(request: http.IncomingMessage): Promise<Body> {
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
      const text = Buffer.concat(chunks).toString("utf8");
      if (text === "") {
        resolve({});
        return;
      }
      try {
        const value = JSON.parse(text) as unknown;
        if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
        resolve(value as Body);
      } catch {
        reject(codedError("BAD_REQUEST", "The request body is not a JSON object"));
      }
    });
    request.on("error", function () {
      reject(codedError("BAD_REQUEST", "The request could not be read"));
    });
  });
}

function entryIdOf(body: Body): string {
  const id = body.entryId;
  if (typeof id !== "string" || !ENTRY_ID.test(id)) {
    throw codedError("BAD_REQUEST", "entryId must be a catalog id");
  }
  return id;
}

/** The routes about one app: each reads its entryId and calls one action. */
function appRoute(actions: StoreActions, route: string, body: Body): Promise<unknown> | null {
  switch (route) {
    case "/install":
      return actions.install(entryIdOf(body));
    case "/update":
      return actions.update(entryIdOf(body), body.replace === true);
    case "/cancel":
      return actions.cancel(entryIdOf(body));
    case "/asked":
      return actions.asked(entryIdOf(body));
    case "/number-drawn":
      return actions.numberDrawn(String(body.number));
    case "/undo":
      return actions.undo(entryIdOf(body));
    case "/remove":
      return actions.remove(entryIdOf(body));
    case "/policy": {
      const id = entryIdOf(body);
      if (typeof body.policy !== "string" || !contains(POLICIES, body.policy)) {
        throw codedError("BAD_REQUEST", "policy must be auto, ask or manual");
      }
      return actions.setPolicy(id, body.policy as Policy);
    }
    case "/open":
      return actions.open(entryIdOf(body));
    case "/dev/devtools":
      return actions.setDevtools(entryIdOf(body), flag(body, "on"));
    default:
      return null;
  }
}

/** The routes about the store itself: its updates, certificate, settings and development apps. */
function storeRoute(actions: StoreActions, route: string, body: Body): Promise<unknown> | null {
  switch (route) {
    case "/certificate/remove-shared":
      return actions.certRemoveShared();
    case "/settings":
      return actions.setSettings(body);
    case "/catalog/refresh":
      return actions.refreshCatalog();
    case "/look":
      return actions.look();
    case "/opened":
      return actions.opened(typeof body.packageId === "string" ? body.packageId : "");
    case "/dev/remove-all":
      return actions.devRemoveAll();
    case "/showing":
      if (typeof body.page !== "string" || !contains(PAGES, body.page)) {
        throw codedError("BAD_REQUEST", "page must be one of " + PAGES.join(", "));
      }
      return actions.showing({
        page: body.page as Showing["page"],
        app: body.app === undefined || body.app === "" ? "" : entryIdOf({ entryId: body.app }),
        letters: body.letters === undefined ? "" : plain(body.letters, LETTERS_MAX)
      });
    case "/phones/forget":
      return actions.forgetPhones();
    case "/qr": {
      const text = body.text;
      if (typeof text !== "string" || text.length < 1 || text.length > QR_MAX) {
        throw codedError("BAD_REQUEST", "text must have 1 to " + String(QR_MAX) + " characters");
      }
      return Promise.resolve(qrPath(text));
    }
    default:
      return null;
  }
}

function flag(body: Body, name: string): boolean {
  const value = body[name];
  if (typeof value !== "boolean") throw codedError("BAD_REQUEST", name + " must be true or false");
  return value;
}

/** The routes of the place "Testing". */
function testingRoute(actions: StoreActions, route: string, body: Body): Promise<unknown> | null {
  switch (route) {
    case "/testing/refresh":
      return actions.testingRefresh();
    case "/testing/open":
      if (typeof body.pull !== "number" || !(body.pull > 0 && body.pull % 1 === 0)) {
        throw codedError("BAD_REQUEST", "pull must be a pull request number");
      }
      return actions.testingOpen(body.pull);
    case "/testing/close":
      return actions.testingClose();
    case "/testing/keep":
      return actions.testingKeep(entryIdOf(body));
    case "/testing/computer":
      return actions.testingComputer(flag(body, "open"));
    case "/testing/answer":
      if (typeof body.id !== "string") throw codedError("BAD_REQUEST", "id must be a question's");
      return actions.testingAnswer(body.id, flag(body, "allow"));
    case "/testing/forget":
      return actions.testingForget();
    default:
      return null;
  }
}

/** The routes that change something: each reads the body and calls one action. */
function postRoute(actions: StoreActions, route: string, body: Body): Promise<unknown> | null {
  return (
    appRoute(actions, route, body) ??
    storeRoute(actions, route, body) ??
    testingRoute(actions, route, body)
  );
}

/** An icon or screenshot by its hash, or a drawing of one by its name. */
const ICON_ROUTE = /^\/icon\/([0-9a-f]{64}(?:\.[a-z0-9-]{1,24}\.(?:png|jpg))?)$/;

type Headers = Record<string, string>;

function send(response: http.ServerResponse, status: number, value: unknown, extra?: object): void {
  response.writeHead(
    status,
    Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, extra)
  );
  response.end(JSON.stringify(value));
}

function fail(response: http.ServerResponse, error: unknown, headers: object): void {
  const coded = error as Partial<CodedError>;
  const code = typeof coded.code === "string" ? coded.code : "INTERNAL";
  const status = statusFor(code);
  const message = status === 500 ? "The store could not do that" : String(coded.message);
  // (what the page's words for the code need)
  const args = (error as { args?: unknown }).args;
  send(response, status, { code: code, message: message, args: args }, headers);
}

/** The parts of the address, or null for one that Node's parser throws for ("http://%@a/"). */
function addressOf(request: http.IncomingMessage): urlModule.UrlWithParsedQuery | null {
  try {
    return urlModule.parse(String(request.url), true);
  } catch {
    return null;
  }
}

function notFound(response: http.ServerResponse, cors: Headers): void {
  send(response, 404, { code: "NOT_FOUND", message: "No such route" }, cors);
}

function denied(response: http.ServerResponse): void {
  response.writeHead(403);
  response.end();
}

/** Only the store page (a file: or null origin) on this TV's loopback may call. */
function fromStorePage(request: http.IncomingMessage, port: number): boolean {
  const origin = request.headers.origin;
  return (
    (origin === undefined || allowedOrigin(origin)) && allowedHost(request.headers.host ?? "", port)
  );
}

function corsHeaders(origin: string | undefined): Headers {
  if (origin === undefined) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "X-TizenShelf-Token, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin"
  };
}

/**
 * The page asks this before it sends the token anywhere: an impostor that took the port first has
 * no token, so it cannot answer.
 */
function answerWhoami(
  token: string,
  response: http.ServerResponse,
  nonce: unknown,
  cors: Headers
): void {
  if (typeof nonce !== "string" || !/^[0-9a-f]{16,64}$/.test(nonce)) {
    send(
      response,
      400,
      { code: "BAD_REQUEST", message: "nonce must be 16 to 64 hex digits" },
      cors
    );
    return;
  }
  send(response, 200, { proof: proveToken(token, nonce) }, cors);
}

/**
 * An <img> cannot send the token. An icon or screenshot is public catalog art, checked against its
 * pin and named by its hash, so it is served without one; nothing here downloads anything.
 */
function serveIcon(
  data: Buffer | null,
  name: string,
  response: http.ServerResponse,
  cors: Headers
): void {
  if (!data) {
    response.writeHead(404, cors);
    response.end();
    return;
  }
  // a kept picture is a PNG or, for a screenshot, a JPEG (checked when it was kept); a drawing is
  // what its name says (also checked when it was kept)
  const jpeg = name.length > 64 ? name.endsWith(".jpg") : data[0] === 0xff;
  response.writeHead(
    200,
    Object.assign(
      {
        "Content-Type": jpeg ? "image/jpeg" : "image/png",
        "Cache-Control": "max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff"
      },
      cors
    )
  );
  response.end(data);
}

/** EventSource cannot set headers, so the event stream also takes the token as a query. */
function carriesToken(
  token: string,
  request: http.IncomingMessage,
  route: string,
  query: urlModule.UrlWithParsedQuery["query"]
): boolean {
  const queryToken = route === "/events" ? query.token : undefined;
  const given = request.headers["x-tizenshelf-token"] ?? queryToken;
  return typeof given === "string" && sameSecret(token, given);
}

/** A drawing the page made of a kept picture, as it is (not JSON): kept for the next start. */
function keepDrawing(
  keep: (name: string, data: Buffer) => boolean,
  name: string,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  cors: Headers
): void {
  const chunks: Buffer[] = [];
  let size = 0;
  request.on("data", function (chunk: Buffer) {
    // (past the cap the rest is read and dropped: only the token's holder can send one)
    size += chunk.length;
    if (size <= MADE_MAX) chunks.push(chunk);
  });
  request.on("end", function () {
    if (size > MADE_MAX) {
      send(response, 413, { code: "BAD_REQUEST", message: "The drawing is too large" }, cors);
      return;
    }
    const ok = keep(name, Buffer.concat(chunks));
    send(response, ok ? 200 : 400, { ok: ok }, cors);
  });
}

function answerPost(
  actions: StoreActions,
  route: string,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  cors: Headers
): void {
  readBody(request)
    .then(function (body) {
      const done = postRoute(actions, route, body);
      if (done === null) {
        notFound(response, cors);
        return;
      }
      return done.then(function (result) {
        const extra = typeof result === "object" && result !== null ? result : {};
        send(response, 200, Object.assign({ ok: true }, extra), cors);
      });
    })
    .catch(function (error: unknown) {
      fail(response, error, cors);
    });
}

function answerLater(response: http.ServerResponse, work: Promise<unknown>, cors: Headers): void {
  work.then(
    function (value) {
      send(response, 200, value, cors);
    },
    function (error: unknown) {
      fail(response, error, cors);
    }
  );
}

export function startApi(deps: ApiDeps): RunningApi {
  const streams: http.ServerResponse[] = [];

  function openStream(response: http.ServerResponse, headers: object): void {
    response.writeHead(
      200,
      Object.assign(
        {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          Connection: "keep-alive"
        },
        headers
      )
    );
    response.write(": ready\n\n");
    streams.push(response);
    const unsubscribe = deps.subscribe(function (event) {
      response.write("event: " + event.type + "\ndata: " + JSON.stringify(event.data) + "\n\n");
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
  }

  /** The routes behind the token. */
  function serveWithToken(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    route: string,
    icon: RegExpExecArray | null,
    cors: Headers
  ): void {
    if (request.method === "POST" && icon && deps.keepMade) {
      keepDrawing(deps.keepMade, icon[1], request, response, cors);
      return;
    }
    if (request.method === "POST") {
      answerPost(deps.actions, route, request, response, cors);
      return;
    }
    if (request.method !== "GET") {
      notFound(response, cors);
      return;
    }
    switch (route) {
      case "/state":
        send(response, 200, deps.state(), cors);
        return;
      case "/testing":
        send(response, 200, deps.actions.testing(), cors);
        return;
      case "/events":
        openStream(response, cors);
        return;
      case "/health":
        answerLater(response, deps.actions.health(), cors);
        return;
      case "/tv":
        answerLater(response, deps.actions.tv(), cors);
        return;
      default:
        notFound(response, cors);
    }
  }

  const server = http.createServer(function (request, response) {
    const parsed = addressOf(request);
    if (!parsed || !fromStorePage(request, api.port)) {
      denied(response);
      return;
    }
    // Node's parser only lets through a path, "*" or an absolute URL: there is always a path name.
    const route = String(parsed.pathname);
    const cors = corsHeaders(request.headers.origin);
    if (request.method === "OPTIONS") {
      response.writeHead(204, cors);
      response.end();
      return;
    }
    if (route === "/whoami" && request.method === "GET") {
      answerWhoami(deps.token(), response, parsed.query.nonce, cors);
      return;
    }
    const icon = ICON_ROUTE.exec(route);
    if (icon && request.method === "GET") {
      serveIcon(deps.icon ? deps.icon(icon[1]) : null, icon[1], response, cors);
      return;
    }
    if (!carriesToken(deps.token(), request, route, parsed.query)) {
      denied(response);
      return;
    }
    serveWithToken(request, response, route, icon, cors);
  });

  const api: RunningApi = {
    port: deps.port,
    ready: new Promise<void>(function (resolve, reject) {
      server.once("error", reject);
      server.listen(deps.port, "127.0.0.1", function () {
        api.port = (server.address() as { port: number }).port;
        resolve();
      });
    }),
    close: function () {
      streams.forEach(function (stream) {
        stream.end();
      });
      server.close();
    }
  };
  return api;
}
