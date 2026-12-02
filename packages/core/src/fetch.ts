// A bounded HTTP(S) GET for the catalog client: stops reading at the byte limit and at a time limit.
// Written for TizenShelf (GPL-3.0).

import * as http from "http";
import * as https from "https";
import * as urlModule from "url";
import { codedError } from "./errors";

export interface HttpFetchOptions {
  /** The whole request, redirects included; default 30,000 ms. */
  timeoutMs?: number;
  /** Trusted roots for https (see samsung-cert's `ca`). */
  ca?: string | string[];
  /** How many redirects to follow; default 3. 0 makes any redirect a failure. */
  maxRedirects?: number;
}

const MAX_REDIRECTS = 3;

/**
 * Fetches `url` and resolves with its bytes, or null for a 404. Rejects with
 * TOO_LARGE as soon as more than `maxBytes` arrive (the request is aborted, the
 * rest is never read), FETCH_TIMEOUT when the time is up and FETCH_FAILED for
 * any other status or a network error. Matches the `Fetch` of the catalog client.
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
    const get = function (address: string, redirects: number): void {
      const parsed = urlModule.parse(address);
      const secure = parsed.protocol === "https:";
      if (!secure && parsed.protocol !== "http:") {
        finish(codedError("FETCH_FAILED", "Only http and https addresses can be fetched"));
        return;
      }
      const settings = {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path,
        ...(options?.ca ? { ca: options.ca } : {})
      };
      current = (secure ? https : http).get(settings, function (response) {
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
        if (status === 404) {
          response.resume();
          finish(null, null);
          return;
        }
        if (status !== 200) {
          response.resume();
          finish(codedError("FETCH_FAILED", address + " answered " + String(status)));
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        response.on("data", function (chunk: Buffer) {
          received += chunk.length;
          if (received > maxBytes) {
            finish(
              codedError("TOO_LARGE", address + " is larger than " + String(maxBytes) + " bytes")
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", function () {
          finish(null, Buffer.concat(chunks));
        });
        response.on("error", function (error: Error) {
          finish(codedError("FETCH_FAILED", error.message));
        });
      });
      current.on("error", function (error: Error) {
        finish(codedError("FETCH_FAILED", error.message));
      });
    };
    get(url, 0);
  });
}
