// The page's local server: 127.0.0.1 on a random port, every address behind a random token.
// Written for TizenShelf (GPL-3.0).

import * as http from "node:http";
import type { Action, Engine } from "../engine/index";
import { CALLBACK_PORT, callbackPath } from "../engine/sign-in";
import { CLIENT_SCRIPT, renderPage, renderView, stylesheet, type ViewExtras } from "./page";

export interface UiServer {
  /** The address to open in the browser. */
  url: string;
  close(): Promise<void>;
}

export interface UiOptions {
  engine: Engine;
  /** The random part of every address; only the opened page knows it. */
  token: string;
  /** The Overpass font as a data address, or null. */
  fontUrl: string | null;
  update(): ViewExtras["update"];
  port?: number;
}

const MAX_BODY_BYTES = 16 * 1024;
const MAX_ANSWER_CHARS = 8192;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** The action in a request body, or null when it is not one the page can send. */
export function parseAction(text: string): Action | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const body = value as { type?: unknown; ip?: unknown; text?: unknown };
  switch (body.type) {
    case "scan":
    case "check":
    case "install":
    case "handoff":
    case "new-certificate":
      return { type: body.type };
    case "choose":
      return typeof body.ip === "string" && IPV4.test(body.ip)
        ? { type: "choose", ip: body.ip }
        : null;
    case "answer":
      return typeof body.text === "string" && body.text.length <= MAX_ANSWER_CHARS
        ? { type: "answer", text: body.text }
        : null;
    default:
      return null;
  }
}

function send(response: http.ServerResponse, status: number, type: string, body: string): void {
  response.writeHead(status, {
    "content-type": type + "; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-security-policy":
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src data:; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
  });
  response.end(body);
}

export function startUiServer(options: UiOptions): Promise<UiServer> {
  const prefix = "/" + options.token + "/";
  let port = 0;
  // The listener is on the loopback; a page of another site could still reach it, by name
  // (DNS rebinding) or by a form post, so the Host and the Origin must be this server's own.
  const ownHosts = (): string[] => ["127.0.0.1:" + String(port), "localhost:" + String(port)];
  const server = http.createServer(function (request, response) {
    const extras = (): ViewExtras => ({ update: options.update() });
    if (!ownHosts().includes(request.headers.host ?? "")) {
      send(response, 403, "text/plain", "forbidden");
      return;
    }
    const url = request.url ?? "";
    if (!url.startsWith(prefix)) {
      send(response, 404, "text/plain", "not found");
      return;
    }
    const route = url.slice(prefix.length).split("?")[0];
    if (request.method === "GET") {
      const state = options.engine.state();
      if (route === "") send(response, 200, "text/html", renderPage(state, extras()));
      else if (route === "view") send(response, 200, "text/html", renderView(state, extras()));
      else if (route === "state") send(response, 200, "application/json", JSON.stringify(state));
      else if (route === "style.css") send(response, 200, "text/css", stylesheet(options.fontUrl));
      else if (route === "app.js") send(response, 200, "text/javascript", CLIENT_SCRIPT);
      else send(response, 404, "text/plain", "not found");
      return;
    }
    if (request.method === "POST" && route === "act") {
      const origin = request.headers.origin;
      if (origin !== undefined && !ownHosts().includes(origin.replace(/^http:\/\//, ""))) {
        send(response, 403, "text/plain", "forbidden");
        return;
      }
      let body = "";
      let tooBig = false;
      request.setEncoding("utf8");
      request.on("data", function (piece: string) {
        body += piece;
        if (body.length > MAX_BODY_BYTES && !tooBig) {
          tooBig = true;
          send(response, 413, "text/plain", "too large");
          request.destroy();
        }
      });
      request.on("end", function () {
        if (tooBig) return;
        const action = parseAction(body);
        if (!action) {
          send(response, 400, "text/plain", "bad request");
          return;
        }
        // The work runs on; the page asks for the state again.
        void options.engine.act(action);
        send(response, 202, "text/plain", "accepted");
      });
      return;
    }
    send(response, 405, "text/plain", "method not allowed");
  });
  return new Promise<UiServer>(function (resolve, reject) {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: options.port ?? 0 }, function () {
      const address = server.address();
      port = typeof address === "object" && address ? address.port : 0;
      resolve({
        url: "http://127.0.0.1:" + String(port) + prefix,
        close: function () {
          return new Promise<void>(function (done) {
            server.close(function () {
              done();
            });
            server.closeAllConnections();
          });
        }
      });
    });
  });
}

const PASTE_PAGE =
  "<!doctype html><meta charset=utf-8><title>Samsung sign-in</title><p>Paste Samsung's whole answer here, or into the installer page.</p>" +
  '<form method="post"><textarea name="code" rows="6" cols="60"></textarea><p><button>Send</button></p></form>';

/**
 * Catches Samsung's sign-in redirect for as long as the sign-in step waits, and for one answer only.
 * Samsung hands the answer back as a form post (`code=<JSON>`, as for TizenBrew Installer); a plain address
 * with the answer in its query is taken too. The address carries a nonce that only the opened Samsung page
 * knows, so a page of another site cannot feed the installer an answer of its own. Both loopback addresses
 * are served, since `localhost` may name either. Where the port is taken the person pastes the answer instead.
 */
export function watchSignIn(
  engine: Engine,
  port = CALLBACK_PORT
): { close(): Promise<void>; port(): number | null } {
  let servers: http.Server[] = [];
  let path = "";
  // The port the listeners are on: with 0 (the tests), the one the first listener was given.
  let bound = port;
  const stop = (): Promise<void> => {
    const closing = servers;
    servers = [];
    path = "";
    return Promise.all(
      closing.map(
        (one) =>
          new Promise<void>(function (done) {
            one.close(function () {
              done();
            });
            one.closeAllConnections();
          })
      )
    ).then(() => undefined);
  };
  const answer = function (response: http.ServerResponse, text: string): void {
    // One answer only: refuse any other at once, but close the servers once this reply is out,
    // or the browser gets a reset connection instead of the page.
    path = "";
    response.on("finish", function () {
      void stop();
    });
    send(
      response,
      200,
      "text/html",
      "<!doctype html><title>Signed in</title><p>Signed in. You can close this tab and go back to the TizenShelf installer.</p>"
    );
    void engine.act({ type: "answer", text });
  };
  const start = function (nonce: string): void {
    path = callbackPath(nonce);
    const handle = function (request: http.IncomingMessage, response: http.ServerResponse): void {
      const host = request.headers.host ?? "";
      const own =
        host === "localhost:" + String(bound) ||
        host === "127.0.0.1:" + String(bound) ||
        host === "[::1]:" + String(bound);
      const url = request.url ?? "";
      if (!own || !path || url.split("?")[0] !== path) {
        send(response, 404, "text/plain", "not found");
        return;
      }
      if (request.method === "GET" && url.includes("?")) {
        answer(response, "http://localhost:" + String(bound) + url);
      } else if (request.method === "GET") {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; form-action 'self'; base-uri 'none'"
        });
        response.end(PASTE_PAGE);
      } else if (request.method === "POST") {
        let body = "";
        let tooBig = false;
        request.setEncoding("utf8");
        request.on("data", function (piece: string) {
          body += piece;
          if (body.length > MAX_ANSWER_CHARS && !tooBig) {
            tooBig = true;
            send(response, 413, "text/plain", "too large");
            request.destroy();
          }
        });
        request.on("end", function () {
          if (tooBig) return;
          const code = new URLSearchParams(body).get("code");
          if (code) answer(response, code);
          else send(response, 400, "text/plain", "bad request");
        });
      } else {
        send(response, 405, "text/plain", "method not allowed");
      }
    };
    const listen = function (host: string, at: number): http.Server {
      const one = http.createServer(handle);
      servers.push(one);
      one.once("error", function () {
        servers = servers.filter((other) => other !== one);
      });
      one.listen({ host, port: at });
      return one;
    };
    bound = port;
    const first = listen("127.0.0.1", port);
    if (port) listen("::1", port);
    else
      first.once("listening", function () {
        const address = first.address();
        bound = typeof address === "object" && address ? address.port : 0;
        if (servers.includes(first)) listen("::1", bound);
      });
  };
  const follow = function (): void {
    const state = engine.state();
    const nonce = /\/signin\/callback\/([0-9a-f]{32})/.exec(state.signInUrl ?? "");
    if (state.step === "sign-in" && nonce && !servers.length && !state.busy) start(nonce[1]);
    else if (state.step !== "sign-in" && servers.length) void stop();
  };
  const unsubscribe = engine.subscribe(follow);
  follow();
  return {
    close: function () {
      unsubscribe();
      return stop();
    },
    port: function () {
      return bound && servers.some((one) => one.listening) ? bound : null;
    }
  };
}
