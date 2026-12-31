// SPDX-License-Identifier: GPL-3.0-only
// The daily look at every listed app's upstream: did its owner, maintainers, tag or release file change?

// The entry pins facts at the time a person approved the app. GitHub and npm
// can say today that they are no longer true (a repository moved to a new
// owner, a tag was moved, a release file was replaced, an npm maintainer was
// added). Nothing is written to the catalog; the watch only reports, and an
// open issue for the entry keeps its next update from merging alone.

import type { CatalogEntry } from "@tizenshelf/core";
import type { ResolvedFacts, SourceResolver } from "./resolve.js";
import { perFile } from "./tv-files.js";

export interface WatchReport {
  /** Entries whose upstream no longer matches what they pin, each with plain-English changes. */
  changed: { id: string; changes: string[] }[];
  /** Entries GitHub or npm could not be asked about; an outage is not a change. */
  unreachable: string[];
}

const sorted = (values: string[]) => [...values].sort().join(", ");

/** What differs between the entry's pinned facts and what GitHub and npm say now. */
export function upstreamChanges(entry: CatalogEntry, now: ResolvedFacts): string[] {
  const changes: string[] = [];
  const differ = (what: string, was: string, is: string | undefined) => {
    if (is !== was) changes.push(`${what} was ${was}, now ${is ?? "unknown"}`);
  };
  const source = entry.source;
  if (source.type === "npm") {
    differ("The npm tarball address", entry.artifact.url, now.tarballUrl);
    if (sorted(source.maintainers) !== sorted(now.maintainers ?? [])) {
      changes.push(
        `The npm maintainers were ${sorted(source.maintainers)}, now ${sorted(now.maintainers ?? [])}`
      );
    }
    return changes;
  }
  differ("The repository owner id", String(source.ownerId), now.ownerId?.toString());
  if (source.type === "github-tag") {
    differ(`The commit of tag ${source.tag}`, source.commit, now.commit);
  } else {
    differ("The release file address", entry.artifact.url, now.assetUrl);
    // GitHub lists a digest for newer uploads only; without one there is nothing to compare.
    if (now.assetSha256 !== undefined) {
      differ("The release file digest", entry.artifact.sha256, now.assetSha256);
    }
  }
  return changes;
}

export async function watchEntries(
  entries: CatalogEntry[],
  resolver: SourceResolver
): Promise<WatchReport> {
  const report: WatchReport = { changed: [], unreachable: [] };
  for (const entry of entries) {
    const changes = new Set<string>();
    try {
      for (const file of perFile(entry)) {
        for (const change of upstreamChanges(file, await resolver.resolve(file))) {
          changes.add(change);
        }
      }
    } catch {
      report.unreachable.push(entry.id);
      continue;
    }
    if (changes.size) report.changed.push({ id: entry.id, changes: [...changes] });
  }
  return report;
}
