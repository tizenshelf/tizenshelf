// SPDX-License-Identifier: GPL-3.0-only
// A native app's entry can list several files, each for some Tizen versions. The checks look at
// every one of them; a TV sees only its own (forTv in the core).

import { withFile, type CatalogEntry } from "@tizenshelf/core";
import type { ResolvedFacts } from "./resolve.js";
import type { ScanResult } from "./scan.js";

/** The entry once for each of its files, as a TV that gets that file sees it. */
export function perFile(entry: CatalogEntry): CatalogEntry[] {
  const own = { ...entry };
  delete own.files;
  return [own, ...(entry.files ?? []).map((file) => withFile(entry, file))];
}

/** Where fetch-artifact unpacks one of several files; a single one lies in the folder itself. */
export const fileFolder = ({ minTizen }: CatalogEntry): string => `tizen-${minTizen}`;

const union = <T extends string>(lists: T[][]): T[] => [...new Set(lists.flat())].sort();

/** The entry with what all its files ask for and do together: what a person approves. */
export function asOne(entry: CatalogEntry): CatalogEntry {
  if (!entry.files) return entry;
  const all = perFile(entry);
  const effects = union(all.map((one) => one.effects ?? []));
  return {
    ...entry,
    privileges: union(all.map((one) => one.privileges)),
    hosts: union(all.map((one) => one.hosts)),
    ...(effects.length ? { effects } : {})
  };
}

/** The scans of an entry's files as one, each finding under the folder of its file. */
export function joinScans(scans: { folder: string; scan: ScanResult }[]): ScanResult {
  const all = scans.map(({ scan }) => scan);
  return {
    privileges: union(all.map((scan) => scan.privileges)),
    hosts: union(all.map((scan) => scan.hosts)),
    linkHosts: union(all.map((scan) => scan.linkHosts)),
    homeNetwork: union(all.map((scan) => scan.homeNetwork)),
    declaredHosts: union(all.map((scan) => scan.declaredHosts)),
    findings: scans.flatMap(({ folder, scan }) =>
      scan.findings.map((finding) => ({ ...finding, file: `${folder}/${finding.file}` }))
    ),
    effects: union(all.map((scan) => scan.effects))
  };
}

/** One of an entry's further files, and what GitHub says of it; null when it could not be asked. */
export interface FileFacts {
  entry: CatalogEntry;
  resolved: ResolvedFacts | null;
}
