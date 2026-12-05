// SPDX-License-Identifier: GPL-3.0-only
// The community list: apps nobody reviewed, found and scanned by the catalog's daily job.

// community.json is a signed target like the entries, but its rows only carry what the scan
// saw. Each row becomes a catalog entry with the community badge, so the page and the installer
// treat it like any other app; nothing in it was reviewed, and no row can carry another badge.

import { validateEntry, type CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { readModuleManifest } from "@tizenshelf/core/dist/module-source";

export const COMMUNITY_TARGET = "community.json";

/** What the last scan of the app's file saw. */
export interface CommunityScan {
  privileges: string[];
  hosts: string[];
  /** How many findings the scan raised; 0 means it found nothing. */
  findings: number;
  rules: string[];
}

export type CommunityRow = CatalogEntry & { scan: CommunityScan; scannedAt: string };

const KIND_OF_TYPE: Record<string, CatalogEntry["kind"]> = {
  app: "tizenbrew-app",
  mods: "tizenbrew-mods",
  service: "tizenbrew-service"
};

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? (value as unknown[]).filter(function (item): item is string {
        return typeof item === "string";
      })
    : [];
}

/** The rows of a signed community.json; a damaged row is left out, never the whole list. */
export function readCommunity(data: Buffer): CommunityRow[] {
  const list = JSON.parse(data.toString("utf8")) as { version?: unknown; entries?: unknown };
  if (list.version !== 1 || !Array.isArray(list.entries)) return [];
  const rows: CommunityRow[] = [];
  (list.entries as Record<string, unknown>[]).forEach(function (item) {
    try {
      const scan = (item.scan ?? {}) as Record<string, unknown>;
      const source = item.source as { type?: string; repo?: string; package?: string };
      const entry = validateEntry({
        id: item.id,
        name: item.name,
        summary: item.summary,
        category: "tools",
        // An npm package may be an app, a site mod or a service: the package says, at install time.
        kind: source.type === "npm" ? "tizenbrew-app" : "wgt",
        source: item.source,
        artifact: item.artifact,
        author: { name: source.type === "npm" ? source.package : source.repo, confirmed: false },
        badge: "community",
        privileges: strings(scan.privileges),
        hosts: strings(scan.hosts),
        minTizen: "3.0",
        debugStart: false,
        rollout: { approvedBy: "auto", mergedAt: item.scannedAt }
      });
      rows.push({
        ...entry,
        scan: {
          privileges: entry.privileges,
          hosts: entry.hosts,
          findings: typeof scan.findings === "number" ? scan.findings : 0,
          rules: strings(scan.rules)
        },
        scannedAt: String(item.scannedAt)
      });
    } catch {
      // Not a row this store understands.
    }
  });
  return rows;
}

/** The entry with the kind its package says; only a community npm entry starts without a known kind. */
export function withPackageKind(entry: CatalogEntry, files: Map<string, Buffer>): CatalogEntry {
  const packageJson = files.get("package.json");
  if (entry.badge !== "community" || entry.source.type !== "npm" || !packageJson) return entry;
  const manifest = readModuleManifest(packageJson);
  return {
    ...entry,
    kind: KIND_OF_TYPE[manifest.packageType],
    debugStart: manifest.packageType === "mods"
  };
}
