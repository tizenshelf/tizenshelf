// SPDX-License-Identifier: GPL-3.0-only
// "A new installer is available": one unauthenticated look at the GitHub releases, at most once a day.

import * as fs from "node:fs";
import * as https from "node:https";

// The build stamps the release version in (scripts/build-sea.mjs); a plain build is 0.0.0.
export const VERSION: string = process.env.TIZENSHELF_VERSION ?? "0.0.0";
export const RELEASES_URL = "https://api.github.com/repos/tizenshelf/tizenshelf/releases/latest";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 5000;

export interface Latest {
  version: string;
  url: string;
}

interface Cache {
  checkedAt: number;
  latest: Latest | null;
}

function numbers(version: string): number[] {
  return version
    .replace(/^v/, "")
    .split(".")
    .map((part) => parseInt(part, 10) || 0);
}

/** Whether version `a` is newer than `b` ("v1.2.3" and "1.2.3" are the same). */
export function isNewer(a: string, b: string): boolean {
  const left = numbers(a);
  const right = numbers(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The release in a GitHub answer when it is newer than `current` and links to github.com, else null. */
export function newerRelease(answer: unknown, current: string): Latest | null {
  const release = answer as { tag_name?: unknown; html_url?: unknown } | null;
  if (typeof release?.tag_name !== "string" || typeof release.html_url !== "string") return null;
  if (!release.html_url.startsWith("https://github.com/")) return null;
  return isNewer(release.tag_name, current)
    ? { version: release.tag_name, url: release.html_url }
    : null;
}

function getJson(url: string): Promise<unknown> {
  return new Promise<unknown>(function (resolve, reject) {
    const request = https.get(
      url,
      { headers: { "user-agent": "tizenshelf-installer", accept: "application/vnd.github+json" } },
      function (response) {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error("HTTP " + String(response.statusCode)));
          return;
        }
        let text = "";
        response.setEncoding("utf8");
        response.on("data", function (piece: string) {
          text += piece;
          if (text.length > MAX_BYTES) request.destroy(new Error("too large"));
        });
        response.on("end", function () {
          try {
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error instanceof Error ? error : new Error("not JSON"));
          }
        });
      }
    );
    request.setTimeout(TIMEOUT_MS, function () {
      request.destroy(new Error("timeout"));
    });
    request.on("error", reject);
  });
}

/**
 * The newer release, or null; a cached answer under a day old is used. Never rejects. A build
 * without a release version (0.0.x: a local or CI build) is not a release, so none is newer.
 */
export async function checkForUpdate(options: {
  cacheFile: string;
  now: () => number;
  fetchJson?: (url: string) => Promise<unknown>;
  current?: string;
}): Promise<Latest | null> {
  const current = options.current ?? VERSION;
  if (/^v?0\.0\./.test(current)) return null;
  try {
    const cached = JSON.parse(fs.readFileSync(options.cacheFile, "utf8")) as Cache;
    if (options.now() - cached.checkedAt < DAY_MS) {
      return cached.latest && isNewer(cached.latest.version, current) ? cached.latest : null;
    }
  } catch {
    // no cache yet
  }
  try {
    const latest = newerRelease(await (options.fetchJson ?? getJson)(RELEASES_URL), current);
    fs.writeFileSync(options.cacheFile, JSON.stringify({ checkedAt: options.now(), latest }));
    return latest;
  } catch {
    return null;
  }
}
