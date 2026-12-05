// SPDX-License-Identifier: GPL-3.0-only
// The update bot's work: find the newest upstream version of an entry and write the entry for it.

// The bot never copies a field from anywhere but GitHub or npm: the source
// facts, the address, and the size and hash it measures itself on the file it
// downloaded (and checks against the digest or integrity upstream lists).

import { createHash } from "node:crypto";
import { isRevoked, validateEntry, type CatalogEntry, type RevocationList } from "@tizenshelf/core";
import { httpsFetch, integrityMatches } from "./artifact.js";
import type { SourceResolver } from "./resolve.js";

const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;

export type Download = (url: string, maxBytes: number) => Promise<Buffer>;

function version(entry: CatalogEntry): string {
  return entry.source.type === "npm" ? entry.source.version : entry.source.tag;
}

/**
 * The entry for the newest upstream version, or null when it is already listed.
 * Everything but the version pins is copied from `entry`, `rollout` included
 * (publish stamps it later). Throws when the download does not match the digest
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
  return validateEntry(next);
}
