// SPDX-License-Identifier: GPL-3.0-only
// The update bot's work: find the newest upstream version of an entry and write the entry for it.

// The bot never copies a field from anywhere but GitHub or npm: the source
// facts, the address, and the size and hash it measures itself on the file it
// downloaded (and checks against the digest or integrity upstream lists).

import { createHash } from "node:crypto";
import {
  isRevoked,
  MAX_CHANGES,
  validateEntry,
  type CatalogEntry,
  type RevocationList
} from "@tizenshelf/core";
import { httpsFetch, integrityMatches } from "./artifact.js";
import type { SourceResolver } from "./resolve.js";

const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;

export type Download = (url: string, maxBytes: number) => Promise<Buffer>;

function version(entry: CatalogEntry): string {
  return entry.source.type === "npm" ? entry.source.version : entry.source.tag;
}

/** Release notes as plain text of at most MAX_CHANGES characters, or undefined when empty. */
export function plainChanges(notes: string): string | undefined {
  // Notes are another project's text: bounded before any pattern runs, comments cut by position,
  // and no angle bracket survives, so nothing in the result can be read as markup.
  let text = notes.slice(0, 20000);
  for (let open = text.indexOf("<!--"); open !== -1; open = text.indexOf("<!--")) {
    const close = text.indexOf("-->", open + 4);
    text = text.slice(0, open) + (close === -1 ? "" : text.slice(close + 3));
  }
  // Tags go until none is left: cutting one can join the halves of another.
  for (let before = ""; before !== text;) {
    before = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  const plain = text
    .replace(/[<>]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*#+[ \t]*/gm, "")
    .replace(/^[ \t]*[-*+][ \t]+/gm, "- ")
    .replace(/[*_`]{1,3}([^*_`\n]+)[*_`]{1,3}/g, "$1")
    .replace(/\r/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!plain) return undefined;
  if (plain.length <= MAX_CHANGES) return plain;
  const cut = plain.slice(0, MAX_CHANGES - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"))).trimEnd() + "…";
}

/**
 * The entry for the newest upstream version, or null when it is already listed.
 * Everything but the version pins is copied from `entry`, `rollout` included
 * (publish stamps it later), except `released`, `changes` and `urgent`, which describe the old
 * version: the first two come from the new release when GitHub gives them, and are left out otherwise. Throws when the download does not match the digest
 * or integrity upstream lists.
 */
export async function bumpEntry(
  entry: CatalogEntry,
  resolver: SourceResolver,
  download: Download = (url, max) => httpsFetch(url, max),
  revocations?: RevocationList
): Promise<CatalogEntry | null> {
  const latest = await resolver.latest(entry);
  const next: CatalogEntry = { ...entry, source: latest.source };
  if (version(next) === version(entry)) return null;
  // A revoked version is never proposed: publish would refuse the whole catalog over it.
  if (isRevoked(next, version(next), revocations)) return null;
  const data = await download(latest.artifactUrl, MAX_ARTIFACT_BYTES);
  const sha256 = createHash("sha256").update(data).digest("hex");
  if (latest.sha256 !== undefined && latest.sha256 !== sha256) {
    throw new Error(`${entry.id}: the download does not match the digest GitHub lists`);
  }
  if (latest.integrity !== undefined && !integrityMatches(data, latest.integrity)) {
    throw new Error(`${entry.id}: the download does not match npm's integrity string`);
  }
  next.artifact = { url: latest.artifactUrl, sha256, size: data.length };
  delete next.released;
  delete next.changes;
  delete next.urgent;
  if (latest.released) next.released = latest.released;
  const changes = latest.notes === undefined ? undefined : plainChanges(latest.notes);
  if (changes) next.changes = changes;
  return validateEntry(next);
}
