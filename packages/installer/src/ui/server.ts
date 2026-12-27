// SPDX-License-Identifier: GPL-3.0-only
// The page's local server: 127.0.0.1 on a random port, every address behind a random token.

import * as http from "node:http";
import { installerText, type InstallerString } from "@tizenshelf/core/dist/installer-strings";
import { parseAccessInfo } from "@tizenshelf/core/dist/samsung-cert";
import type { Action, Engine } from "../engine/index";
import { CALLBACK_PATH, CALLBACK_PORT, signInNonce } from "../engine/sign-in";
import {
  CLIENT_SCRIPT,
  escapeHtml,
  renderPage,
  renderView,
  stylesheet,
  type ViewExtras
} from "./page";

export interface UiServer {
  /** The address to open in the browser. */
  url: string;
  /** When a page last asked this server for anything (ms since the epoch). */
  seen(): number;
  close(): Promise<void>;
}

export interface UiOptions {
  engine: Engine;
  /** The random part of every address; only the opened page knows it. */
  token: string;
  update(): ViewExtras["update"];
  /** Opens the system's network settings, for "Connect to Wi-Fi". */
  openNetworkSettings(): void;
  port?: number;
}

const MAX_BODY_BYTES = 16 * 1024;
const MAX_ANSWER_CHARS = 8192;
const MAX_ADDRESS_CHARS = 64;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** The actions that are a name and nothing more. */
const PLAIN = [
  "scan",
  "check",
  "install",
  "replace",
  "handoff",
  "open-store",
  "set-up-again",
  "renew",
  "point-back",
  "new-certificate",
  "back",
  "cancel",
  "locked",
  "still-asks",
  "tv-set-up",
  "tv-type-address"
] as const;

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
  const plain = PLAIN.find((type) => type === body.type);
  if (plain) return { type: plain };
  switch (body.type) {
    case "choose":
      return typeof body.ip === "string" && IPV4.test(body.ip)
        ? { type: "choose", ip: body.ip }
        : null;
    case "address":
      // Typed by the person: the engine checks its form before it asks anything.
      return typeof body.ip === "string" && body.ip.length <= MAX_ADDRESS_CHARS
        ? { type: "address", ip: body.ip }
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
  let seen = Date.now();
  // The listener is on the loopback; a page of another site could still reach it, by name
  // (DNS rebinding) or by a form post, so the Host and the Origin must be this server's own.
  const ownHosts = (): string[] => ["127.0.0.1:" + String(port), "localhost:" + String(port)];
  const server = http.createServer(function (request, response) {
    const extras = (): ViewExtras => ({
      update: options.update(),
      firewall: process.platform === "win32" || process.platform === "darwin"
    });
    if (!ownHosts().includes(request.headers.host ?? "")) {
      send(response, 403, "text/plain", "forbidden");
      return;
    }
    const url = request.url ?? "";
    if (!url.startsWith(prefix)) {
      send(response, 404, "text/plain", "not found");
      return;
    }
    seen = Date.now();
    const route = url.slice(prefix.length).split("?")[0];
    if (request.method === "GET") {
      const state = options.engine.state();
      if (route === "") send(response, 200, "text/html", renderPage(state, extras()));
      else if (route === "view") send(response, 200, "text/html", renderView(state, extras()));
      else if (route === "state") send(response, 200, "application/json", JSON.stringify(state));
      else if (route === "style.css") send(response, 200, "text/css", stylesheet());
      else if (route === "app.js") send(response, 200, "text/javascript", CLIENT_SCRIPT);
      else send(response, 404, "text/plain", "not found");
      return;
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !ownHosts().includes(origin.replace(/^http:\/\//, ""))) {
      send(response, 403, "text/plain", "forbidden");
      return;
    }
    if (request.method === "POST" && route === "network-settings") {
      options.openNetworkSettings();
      send(response, 202, "text/plain", "accepted");
      return;
    }
    if (request.method === "POST" && route === "act") {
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
        seen: () => seen,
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

/** A plain page of the sign-in callback, in the installer's language. */
function callbackPage(title: InstallerString, text: InstallerString, form = ""): string {
  const say = (key: InstallerString): string => escapeHtml(installerText(key, "computer"));
  return (
    "<!doctype html><meta charset=utf-8><title>" +
    say(title) +
    "</title><p>" +
    say(text) +
    "</p>" +
    form
  );
}

/** Where Samsung's answer is pasted when the browser came back without it, or with another text. */
function sendPastePage(response: http.ServerResponse, status: number, text: InstallerString): void {
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; form-action 'self'; base-uri 'none'"
  });
  response.end(
    callbackPage(
      "paste_title",
      text,
      '<form method="post"><textarea name="code" rows="6" cols="60"></textarea><p><button>' +
        escapeHtml(installerText("paste_send", "computer")) +
        "</button></p></form>"
    )
  );
}

/**
 * Catches Samsung's sign-in redirect for as long as the sign-in step waits, and for one answer only.
 * Samsung hands the answer back as a form post (`code=<JSON>`, as for TizenBrew Installer); a plain address
 * with the answer in its query is taken too. Samsung accepts only its registered address, so the
 * path carries no secret; the listener is up only while the sign-in step waits, for one answer. Both loopback addresses
 * are served, since `localhost` may name either. Where the port is taken the person pastes the answer instead.
 */
export function watchSignIn(
  engine: Engine,
  port = CALLBACK_PORT
): { close(): Promise<void>; port(): number | null } {
  let servers: http.Server[] = [];
  let path = "";
  let blocked: string | null = null;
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
    // Any page can send the browser here: what is not Samsung's answer must not end the wait for it.
    if (!parseAccessInfo(text)) {
      sendPastePage(response, 400, "paste_wrong");
      return;
    }
    // One answer only: refuse any other at once, but close the servers once this reply is out,
    // or the browser gets a reset connection instead of the page.
    path = "";
    response.on("finish", function () {
      void stop();
    });
    send(response, 200, "text/html", callbackPage("callback_done_title", "callback_done"));
    void engine.act({ type: "answer", text });
  };
  const start = function (): void {
    path = CALLBACK_PATH;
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
        sendPastePage(response, 200, "callback_paste");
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
    // Another program has the port (a second installer, say): Samsung's answer would go to it, so
    // the page says so and the answer is pasted instead.
    // Nothing listens for it then, on either address, until the next sign-in.
    first.once("error", function () {
      blocked = signInNonce(engine.state().signInUrl);
      void stop();
      void engine.act({ type: "sign-in-blocked" });
    });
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
    const nonce = signInNonce(state.signInUrl);
    if (state.step === "sign-in" && nonce && nonce !== blocked && !servers.length && !state.busy)
      start();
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

/**
 * Resolves when the installer's work is over: Done reached, and its page gone (no page has asked
 * for a moment; an open page asks every second) or, with a page left open, a short grace after
 * a Done with nothing left to do. Never before Done: the lock step waits for the TV as long as it takes.
 */
export function whenFinished(
  engine: Engine,
  ui: UiServer,
  timing = { goneMs: 5000, graceMs: 30000 }
): Promise<void> {
  return new Promise<void>(function (resolve) {
    let since: number | null = null;
    const timer = setInterval(
      function () {
        if (engine.state().step !== "done") {
          since = null;
          return;
        }
        const now = Date.now();
        since ??= now;
        // Where the restart was not seen, the page has a way back to it: it stays while it is open.
        const { restartSeen, store } = engine.state();
        const over =
          (restartSeen || store?.version !== store?.before) && now - since >= timing.graceMs;
        if (now - ui.seen() >= timing.goneMs || over) {
          clearInterval(timer);
          resolve();
        }
      },
      Math.min(250, timing.goneMs / 2)
    );
  });
}
