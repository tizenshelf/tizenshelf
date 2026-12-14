// SPDX-License-Identifier: GPL-3.0-only
// Serves the sealed certificate to the TV's address and waits for the store's acknowledgement.

import * as crypto from "node:crypto";
import * as http from "node:http";
import type { HandoffServer, ServeHandoff } from "./types";

const MAX_ACK_BYTES = 256;
const MAX_CSR_BYTES = 4096;

function remoteOf(request: http.IncomingMessage): string {
  return (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
}

/** The MAC the store sends: HMAC-SHA256(key, word + serveId), hex; the word is "ack", or "notneeded". */
export function ackMac(key: Buffer, serveId: string, word = "ack"): string {
  return crypto
    .createHmac("sha256", key)
    .update(word + serveId)
    .digest("hex");
}

// docs/handoff.md describes the exchange. Success is only an acknowledgement that proves the store has the
// key. Contested: a fetch from another address, a bad acknowledgement, a second finished fetch, or a finished
// fetch that is not acknowledged within ackWaitMs.
export const serveHandoff: ServeHandoff = function (options) {
  const state = { fetched: false, finished: false, done: false };
  let ackTimer: ReturnType<typeof setTimeout> | undefined;
  let acked: () => void = () => undefined;
  let contested: () => void = () => undefined;
  let notNeeded: () => void = () => undefined;
  const notNeededPromise = new Promise<void>((resolve) => (notNeeded = resolve));
  let gotCsr: (text: string) => void = () => undefined;
  const csrPromise = new Promise<string>((resolve) => (gotCsr = resolve));
  const ackedPromise = new Promise<void>((resolve) => (acked = resolve));
  const contestedPromise = new Promise<void>((resolve) => (contested = resolve));
  const getPath = "/handoff/" + options.serveId;
  const ackPath = getPath + "/ack";
  const csrPath = getPath + "/csr/";
  const expected = Buffer.from(ackMac(options.key, options.serveId));
  const expectedNotNeeded = Buffer.from(ackMac(options.key, options.serveId, "notneeded"));
  const refuse = function (response: http.ServerResponse, status: number): void {
    contested();
    response.statusCode = status;
    response.end();
  };

  const server = http.createServer(function (request, response) {
    if (request.url === getPath && request.method === "GET") {
      if (remoteOf(request) !== options.tvIp) {
        refuse(response, 403);
        return;
      }
      // A repeat is fine while the first answer did not get through; after a finished one it is a second fetch.
      if (state.finished) {
        refuse(response, 410);
        return;
      }
      state.fetched = true;
      response.setHeader("content-type", "application/json");
      response.setHeader("content-length", options.body.length);
      response.end(options.body);
      response.on("finish", function () {
        if (state.finished) return;
        state.finished = true;
        ackTimer = setTimeout(contested, options.ackWaitMs);
      });
    } else if (request.url === ackPath && request.method === "POST") {
      if (remoteOf(request) !== options.tvIp || !state.finished) {
        refuse(response, 403);
        return;
      }
      let text = "";
      request.setEncoding("utf8");
      request.on("data", function (piece: string) {
        text += piece;
        if (text.length > MAX_ACK_BYTES) request.destroy();
      });
      request.on("end", function () {
        let mac = "";
        try {
          mac = String((JSON.parse(text) as { mac?: unknown }).mac);
        } catch {
          mac = "";
        }
        const given = Buffer.from(mac);
        const same = (want: Buffer): boolean =>
          given.length === want.length && crypto.timingSafeEqual(given, want);
        if (!same(expected) && !same(expectedNotNeeded)) {
          refuse(response, 403);
          return;
        }
        state.done = true;
        clearTimeout(ackTimer);
        response.statusCode = 204;
        response.end();
        if (same(expected)) acked();
        else notNeeded();
      });
    } else if (request.url?.startsWith(csrPath) && request.method === "POST") {
      // The store's certificate request for a renewal; the MAC in the path covers the body.
      const given = Buffer.from(request.url.slice(csrPath.length));
      let text = "";
      request.setEncoding("utf8");
      request.on("data", function (piece: string) {
        text += piece;
        if (text.length > MAX_CSR_BYTES) request.destroy();
      });
      request.on("end", function () {
        const want = Buffer.from(ackMac(options.key, options.serveId + text, "csr"));
        const ours =
          remoteOf(request) === options.tvIp &&
          given.length === want.length &&
          crypto.timingSafeEqual(given, want);
        response.statusCode = ours ? 204 : 403;
        response.end();
        if (ours) gotCsr(text);
      });
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  // A client that opens a connection and says nothing must not hold the server.
  server.headersTimeout = 5000;
  server.requestTimeout = 10000;
  return new Promise<HandoffServer>(function (resolve, reject) {
    server.once("error", reject);
    server.listen({ host: options.host, port: 0 }, function () {
      const address = server.address();
      resolve({
        port: typeof address === "object" && address ? address.port : 0,
        acked: ackedPromise,
        contested: contestedPromise,
        notNeeded: notNeededPromise,
        csr: csrPromise,
        fetched: () => state.fetched,
        close: function () {
          clearTimeout(ackTimer);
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
};
