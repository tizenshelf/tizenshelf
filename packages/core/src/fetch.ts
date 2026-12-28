// SPDX-License-Identifier: GPL-3.0-only
// A bounded HTTP(S) GET for the catalog client: stops reading at the byte limit and at a time limit.

import * as http from "http";
import * as https from "https";
import * as urlModule from "url";
import { codedError } from "./errors";
import type { Roots } from "./roots";

/** For a file that is asked for again and again: only a changed one comes whole. */
export interface FetchHead {
  /** The `etag` of the copy the caller has; an unchanged file rejects with NOT_MODIFIED. */
  etag?: string;
  /** Told the headers of every answer but a redirect. */
  told?: (headers: http.IncomingHttpHeaders) => void;
}

export interface HttpFetchOptions extends FetchHead {
  /** The whole request, redirects included; default 30,000 ms. */
  timeoutMs?: number;
  /**
   * How long the server may stay silent: no answer yet, or no bytes since the last ones. Each
   * piece of the body starts it again, so a slow but steady download is not cut off. None by default.
   */
  idleMs?: number;
  /**
   * The least speed of the body, in bytes per second over each `rateWindowMs` (default 60,000 ms):
   * a server that sends a byte now and then stays under the idle limit, and is cut off by this.
   * None by default.
   */
  minBytesPerSecond?: number;
  rateWindowMs?: number;
  /** Root certificates for a server that Node's own list does not know. */
  roots?: Roots;
  /** How many redirects to follow; default 3. 0 makes any redirect a failure. */
  maxRedirects?: number;
  /** Told the bytes of the body so far, after each piece. */
  onBytes?: (received: number) => void;
  /**
   * A body cut off (the link dropped, or it went silent for `idleMs`) is asked for once more from
   * where it stopped, when the server said it takes ranges. A server that answers the whole file
   * instead starts it over. The bytes are not checked here: the caller's hash judges them.
   */
  resume?: boolean;
  /** Ends the request, the download so far thrown away, with CANCELLED once it resolves. */
  cancel?: Promise<unknown>;
}

const MAX_REDIRECTS = 3;
// OpenSSL's names for a chain that ends in an unknown root, or in one that has expired.
const UNKNOWN_ROOT = /ISSUER_CERT|SELF_SIGNED|LEAF_SIGNATURE|CERT_HAS_EXPIRED/;

/**
 * Fetches `url` and resolves with its bytes, or null for a 404. Rejects with
 * TOO_LARGE as soon as more than `maxBytes` arrive (the request is aborted, the
 * rest is never read), FETCH_TIMEOUT when the time is up or the server stays
 * silent for `idleMs`, SERVER_ERROR when the server answers with a 5xx status,
 * NOT_MODIFIED when the copy with `etag` is still the newest, and FETCH_FAILED
 * for any other status or a network error. Matches the `Fetch`
 * of the catalog client.
 */
export function httpFetch(
  url: string,
  maxBytes: number,
  options?: HttpFetchOptions
): Promise<Buffer | null> {
  const timeoutMs = options?.timeoutMs ?? 30000;
  return new Promise(function (resolve, reject) {
    let finished = false;
    let current: http.ClientRequest | null = null;
    const finish = function (error: Error | null, data?: Buffer | null): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (idle) clearTimeout(idle);
      if (rate) clearInterval(rate);
      if (error) {
        if (current) current.abort();
        reject(error);
      } else {
        resolve(data ?? null);
      }
    };
    const timer = setTimeout(function () {
      finish(
        codedError("FETCH_TIMEOUT", "The request took longer than " + String(timeoutMs) + " ms")
      );
    }, timeoutMs);
    let idle: ReturnType<typeof setTimeout> | null = null;
    let rate: ReturnType<typeof setInterval> | null = null;
    // Counts the body's bytes in each window and fails one that brought fewer than the least.
    let windowBytes = 0;
    const watchRate = function (address: string): void {
      if (options?.minBytesPerSecond === undefined) return;
      const least = options.minBytesPerSecond;
      const windowMs = options.rateWindowMs ?? 60000;
      rate = setInterval(function () {
        if (windowBytes < (least * windowMs) / 1000) {
          finish(
            codedError(
              "FETCH_TIMEOUT",
              address + " is slower than " + String(least) + " bytes a second"
            )
          );
        }
        windowBytes = 0;
      }, windowMs);
    };
    const alive = function (): void {
      if (options?.idleMs === undefined || finished) return;
      if (idle) clearTimeout(idle);
      idle = setTimeout(function () {
        dropped(
          codedError("FETCH_TIMEOUT", "Nothing arrived for " + String(options.idleMs) + " ms")
        );
      }, options.idleMs);
    };
    // The body so far, the address it came from, and whether that server takes ranges.
    let chunks: Buffer[] = [];
    let received = 0;
    let from = "";
    let ranges = false;
    let resumed = false;
    const dropped = function (error: Error): void {
      if (finished) return;
      if (!options?.resume || !ranges || resumed || received === 0) {
        finish(error);
        return;
      }
      resumed = true;
      // (cleared first: the old request's own events, the abort's among them, are ignored)
      const old = current;
      current = null;
      if (old) old.abort();
      get(from, 0, received);
    };
    const get = function (address: string, redirects: number, offset?: number): void {
      const parsed = urlModule.parse(address);
      const secure = parsed.protocol === "https:";
      if (!secure && parsed.protocol !== "http:") {
        finish(codedError("FETCH_FAILED", "Only http and https addresses can be fetched"));
        return;
      }
      const roots = options?.roots?.settings();
      const settings = {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path,
        // Node 18 (Tizen 9) gives up when a server's first address does not answer, the IPv6 one also in a
        // home whose IPv6 leads nowhere. Older ones ask the IPv4 one first, newer ones each in turn.
        autoSelectFamily: true,
        // GitHub's API refuses a request that does not name its client
        headers: {
          "User-Agent": "TizenShelf",
          ...(options?.etag ? { "If-None-Match": options.etag } : {}),
          ...(offset ? { Range: "bytes=" + String(offset) + "-" } : {})
        },
        ...(secure ? roots : {})
      };
      alive();
      const request = (secure ? https : http).get(settings, function (response) {
        // (an aborted request's late events are not this download's any more)
        if (request !== current) return;
        alive();
        const status = response.statusCode ?? 0;
        if (
          status >= 300 &&
          status < 400 &&
          response.headers.location &&
          redirects < (options?.maxRedirects ?? MAX_REDIRECTS)
        ) {
          response.resume();
          const next = urlModule.resolve(address, response.headers.location);
          // Hashes keep the bytes honest, but a request that started encrypted stays encrypted.
          if (secure && urlModule.parse(next).protocol !== "https:") {
            finish(codedError("FETCH_FAILED", address + " redirects away from https"));
            return;
          }
          get(next, redirects + 1);
          return;
        }
        if (options?.told) options.told(response.headers);
        if (status === 304) {
          response.resume();
          finish(codedError("NOT_MODIFIED", address + " has not changed"));
          return;
        }
        if (status === 404) {
          response.resume();
          finish(null, null);
          return;
        }
        // The rest from exactly where it stopped, or the whole file again from its start.
        const rest =
          status === 206 &&
          offset !== undefined &&
          String(response.headers["content-range"]).startsWith("bytes " + String(offset) + "-");
        if (status !== 200 && !rest) {
          response.resume();
          finish(
            codedError(
              status >= 500 ? "SERVER_ERROR" : "FETCH_FAILED",
              address + " answered " + String(status)
            )
          );
          return;
        }
        if (!rest) {
          chunks = [];
          received = 0;
        }
        from = address;
        ranges = response.headers["accept-ranges"] === "bytes";
        const length = Number(response.headers["content-length"]);
        const start = received;
        if (!rate) watchRate(address);
        response.on("aborted", function () {
          if (request === current) dropped(codedError("FETCH_FAILED", address + " was cut off"));
        });
        response.on("data", function (chunk: Buffer) {
          if (request !== current) return;
          alive();
          received += chunk.length;
          windowBytes += chunk.length;
          if (received > maxBytes) {
            finish(
              codedError("TOO_LARGE", address + " is larger than " + String(maxBytes) + " bytes")
            );
            return;
          }
          chunks.push(chunk);
          if (options?.onBytes) options.onBytes(received);
        });
        response.on("end", function () {
          if (request !== current) return;
          // (an old server ends a body that was cut off as if it were whole)
          if (length >= 0 && received - start < length) {
            dropped(codedError("FETCH_FAILED", address + " was cut off"));
            return;
          }
          finish(null, Buffer.concat(chunks));
        });
        response.on("error", function (error: Error) {
          if (request === current) dropped(codedError("FETCH_FAILED", error.message));
        });
      });
      current = request;
      request.on("error", function (error: NodeJS.ErrnoException) {
        if (request !== current) return;
        if (options?.roots && !roots && UNKNOWN_ROOT.test(String(error.code))) {
          options.roots.use();
          // (none to add: asked again, the server would be refused again)
          if (options.roots.settings()) {
            get(address, redirects, offset);
            return;
          }
        }
        dropped(codedError("FETCH_FAILED", error.message));
      });
    };
    if (options?.cancel) {
      void options.cancel.then(function () {
        finish(codedError("CANCELLED", "The download was cancelled"));
      });
    }
    get(url, 0);
  });
}
