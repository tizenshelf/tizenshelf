// SPDX-License-Identifier: GPL-3.0-only
// The Community section: apps nobody reviewed, shown only while Settings > Unreviewed apps is on.
// Every row says "Not reviewed" and what the last scan of its file found.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { h, type VNode } from "preact";
import type { CommunityView } from "./api";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { colors } from "./tokens";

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

/** Search's row that opens the whole list. */
export function CommunityLine(props: { count: number; onPick: () => void }): VNode {
  return (
    <Focusable id="line-community" group="lines" class="os-row sr-row" onSelect={props.onPick}>
      <span class="cm-ic">
        <Icon name="shield" size={30} />
      </span>
      <div class="sr-tx">
        <b>{t("common.community")}</b>
        <span>{t("community.notReviewed") + " · " + String(props.count)}</span>
      </div>
    </Focusable>
  );
}

addCss(
  ".cm-ic{display:flex;align-items:center;justify-content:center;flex:none;width:56px;height:56px;border-radius:50%;background:" +
    colors.overlay +
    ";color:" +
    colors.muted +
    "}"
);
