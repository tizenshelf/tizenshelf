// SPDX-License-Identifier: GPL-3.0-only
// Files that the build reads from other servers.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The bytes at an address, or null when the server has none; three tries. */
export async function fetchFile(url, headers = {}) {
  for (let left = 2; ; left -= 1) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status < 500 || left === 0) return null;
    } catch (err) {
      if (left === 0) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// `npm run docs` and `docs:dev` run in the repository, with Astro's root in site-docs/
const CACHE = join(process.cwd(), "site-docs/node_modules/.cache/pictures");

/** A picture that an entry names, checked against its hash and kept between builds; null when it is not that picture. */
export async function fetchPinned({ url, sha256 }, maxBytes) {
  const file = join(CACHE, sha256);
  const right = (buf) =>
    buf && buf.length <= maxBytes && createHash("sha256").update(buf).digest("hex") === sha256;
  try {
    const kept = readFileSync(file);
    if (right(kept)) return kept;
  } catch {
    // not kept yet
  }
  const buf = await fetchFile(url).catch(() => null);
  if (!right(buf)) return null;
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, buf);
  return buf;
}
