// SPDX-License-Identifier: GPL-3.0-only
// The server of the second handoff exchange (docs/handoff.md). It knows no cryptography: it gives this
// device's public key, tells the engine what the TV sent, and gives the TV the answer that the engine
// set. The phone's TcpSocketPlugin.kt and the desktop's tcp.rs do the same; the recorded exchange in
// packages/core/test/fixtures/handoff-exchange.json holds all three to it.

import * as crypto from "node:crypto";
import * as http from "node:http";
import type { ExchangeAnswer, ExchangeServer, ServeExchange } from "./types";

// The store's one-time key and its author certificate; an acknowledgement is far shorter.
const MAX_BODY_BYTES = 8192;

function fieldsOf(text: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(text)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** A promise and the way to settle it. */
function signal<T = void>(): { promise: Promise<T>; send: (value: T) => void } {
  let send: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => (send = resolve));
  return { promise, send };
}

export const serveExchange: ServeExchange = function (options) {
  const base = "/handoff/" + options.serveId;
  const asked = signal<{ pub: string; has: string }>();
  const acked = signal();
  const contested = signal();
  const shown = signal();
  const told = signal();
  let answer: ExchangeAnswer | null = null;
  /** The TV's one-time key: a second one means that two sides ask. */
  let theirs: string | null = null;
  /** The requests with that key, held until the engine has an answer to follow this one. */
  let held: http.ServerResponse[] = [];
  let fetched = false;
  let finished = false;
  let done = false;
  let ackTimer: ReturnType<typeof setTimeout> | undefined;

  const reply = function (response: http.ServerResponse, status: number, body = ""): void {
    response.statusCode = status;
    response.setHeader("content-type", "application/json");
    response.end(body);
  };
  const contest = function (response: http.ServerResponse, status = 403): void {
    contested.send();
    reply(response, status);
  };
  const giveKey = function (): void {
    for (const response of held) reply(response, 200, JSON.stringify({ pub: options.pub }));
    held = [];
  };

  const ask = function (response: http.ServerResponse, text: string): void {
    const { pub, has } = fieldsOf(text);
    if (typeof pub !== "string" || !/^[0-9a-f]{130}$/.test(pub) || typeof has !== "string") {
      reply(response, 400);
      return;
    }
    if (theirs !== null && theirs !== pub) {
      contest(response);
      return;
    }
    held.push(response);
    if (theirs === null) {
      theirs = pub;
      asked.send({ pub, has });
    }
    if (answer) giveKey();
  };

  const fetch = function (response: http.ServerResponse): void {
    if (!answer) {
      reply(response, 404);
      return;
    }
    if (answer.status !== 200) {
      if (answer.status !== 202) response.on("finish", told.send);
      reply(response, answer.status);
      return;
    }
    if (finished) {
      contest(response, 410);
      return;
    }
    // From here on a part of it may have been read.
    fetched = true;
    response.on("finish", function () {
      if (finished || done) return;
      finished = true;
      ackTimer = setTimeout(contested.send, options.ackWaitMs);
    });
    reply(response, 200, answer.body);
  };

  const acknowledge = function (response: http.ServerResponse, text: string): void {
    const given = Buffer.from(String(fieldsOf(text).mac));
    const wanted = Buffer.from(answer?.status === 200 ? answer.ack : "");
    // The right MAC proves that the TV opened it, also when it comes before this side saw the end.
    if (
      !wanted.length ||
      given.length !== wanted.length ||
      !crypto.timingSafeEqual(given, wanted)
    ) {
      contest(response);
      return;
    }
    done = true;
    clearTimeout(ackTimer);
    reply(response, 204);
    acked.send();
  };

  const server = http.createServer(function (request, response) {
    const route = String(request.method) + " " + String(request.url);
    const routes = [
      "POST " + base,
      "GET " + base,
      "POST " + base + "/shown",
      "POST " + base + "/ack"
    ];
    if (!routes.includes(route)) {
      reply(response, 404);
      return;
    }
    if ((request.socket.remoteAddress ?? "").replace(/^::ffff:/, "") !== options.tvIp) {
      contest(response);
      return;
    }
    if (request.method === "GET") {
      fetch(response);
      return;
    }
    let text = "";
    request.setEncoding("utf8");
    request.on("data", function (piece: string) {
      text += piece;
      if (text.length > MAX_BODY_BYTES) request.destroy();
    });
    request.on("end", function () {
      if (request.url === base) ask(response, text);
      else if (request.url === base + "/ack") acknowledge(response, text);
      else {
        reply(response, 204);
        shown.send();
      }
    });
  });
  // A client that opens a connection and says nothing must not hold the server.
  server.headersTimeout = 5000;
  server.requestTimeout = 10000;
  return new Promise<ExchangeServer>(function (resolve, reject) {
    server.once("error", reject);
    server.listen({ host: options.host, port: 0 }, function () {
      const address = server.address();
      resolve({
        port: typeof address === "object" && address ? address.port : 0,
        asked: asked.promise,
        acked: acked.promise,
        contested: contested.promise,
        shown: shown.promise,
        told: told.promise,
        answer: function (next) {
          answer = next;
          giveKey();
          return Promise.resolve();
        },
        close: function () {
          clearTimeout(ackTimer);
          return new Promise(function (done) {
            server.close(function () {
              done(fetched);
            });
            server.closeAllConnections();
          });
        }
      });
    });
  });
};
