// SPDX-License-Identifier: GPL-3.0-only
// The Community section: apps nobody reviewed, shown only while Settings > Unreviewed apps is on.
// Every row says "Not reviewed" and what the last scan of its file found.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { CommunityView } from "./api";
import { addStrings, t } from "./i18n";

addStrings({
  "community.notReviewed": "Not reviewed",
  "community.scanClean": "Scan: nothing found",
  "community.scanFindings": "Scan findings: {n}",
  "community.warnTitle": "Nobody has reviewed this app",
  "community.warn":
    "TizenShelf only scanned it. It can do what its access list says, and the store never updates it. Install it only if you trust who made it.",
  "community.installAnyway": "Install anyway",
  "community.cancel": "Cancel"
});

/** The row of a community entry, or undefined for any other entry. */
export function asCommunity(entry: CatalogEntry): CommunityView | undefined {
  return entry.badge === "community" && "scan" in entry ? (entry as CommunityView) : undefined;
}

/** "Not reviewed, scan found nothing": the second line of every community row. */
export function communityNote(entry: CatalogEntry): string | null {
  const row = asCommunity(entry);
  if (!row) return null;
  const scan =
    row.scan.findings === 0
      ? t("community.scanClean")
      : t("community.scanFindings", { n: row.scan.findings });
  return t("community.notReviewed") + " · " + scan;
}
