// SPDX-License-Identifier: GPL-3.0-only
// The icons of the showcase's apps (showcase.json), each downloaded once and checked against the
// sha256 its entry pins. pictures.mjs and smooth.mjs draw with them.
//
//   node docs/screens/icons.mjs
//
// downloads them alone: CI runs it under scripts/retry.sh, so a server that refuses is asked again.
// When it fails: the message has the address and what it answered.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const kept = path.join(here, "../../node_modules/.cache/tizenshelf/icons");

/** Downloads the icons of `entries` that `dir` does not have yet, each to a file named by its sha256. */
export async function downloadIcons(entries, dir = kept) {
  mkdirSync(dir, { recursive: true });
  for (const { id, icon } of entries) {
    const file = path.join(dir, icon.sha256);
    if (existsSync(file)) continue;
    const answer = await fetch(icon.url);
    if (!answer.ok) throw new Error(`${id}: HTTP ${answer.status} for its icon (${icon.url})`);
    const body = Buffer.from(await answer.arrayBuffer());
    if (createHash("sha256").update(body).digest("hex") !== icon.sha256)
      throw new Error(`${id}: icon does not match its sha256 (${icon.url})`);
    writeFileSync(file, body);
  }
  return dir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const showcase = JSON.parse(readFileSync(path.join(here, "showcase.json"), "utf8"));
  await downloadIcons(showcase.state.catalog.entries);
}
