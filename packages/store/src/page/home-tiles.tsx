// The picks row: eight 180 px icon tiles with their line roundel, from the highest trust step the
// catalog has apps on ("Verified picks", else "Reviewed apps").
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, At, Label, LineRoundel } from "./kit";
import { router } from "./router";
import { colX, colors, spanW } from "./tokens";

addStrings({
  "home.verifiedPicks": "Verified picks",
  "home.verifiedHow": "Rebuilt from source and reviewed by a person",
  "home.reviewedPicks": "Reviewed apps",
  "home.reviewedHow": "Checked before they were listed"
});

addCss(
  ".os-rowh{display:flex;align-items:baseline;justify-content:space-between}" +
    ".os-rowh h3{margin:0;display:flex;align-items:center;font-size:36px;font-weight:800;letter-spacing:-.015em}" +
    ".os-rowh h3>*+*{margin-left:14px}" +
    ".os-rowh h3 svg{color:" +
    colors.ok +
    "}" +
    ".os-rowh.rv h3 svg{color:" +
    colors.text +
    "}" +
    ".os-rowh>span{font-size:24px;color:" +
    colors.muted +
    "}" +
    ".os-tiles{display:flex;justify-content:space-between}" +
    ".os-tile{width:180px}" +
    ".os-tile .nm{display:flex;align-items:center;margin-top:16px;font-size:22px;line-height:1.2;font-weight:600;color:" +
    colors.muted +
    // The name steps down from under the scaled icon by a transform, not a margin: a margin
    // would lay the page out again on every frame of the move.
    ";transition:transform .18s}" +
    ".os-tile .nm>*+*{margin-left:8px}" +
    ".os-tile .nm>*:first-child{flex:none}" +
    ".os-tile.f .nm{transform:translateY(8px);font-weight:800;color:" +
    colors.text +
    "}"
);

/**
 * The Verified apps; with none, the Reviewed ones (a young catalog has no rebuilt apps yet), so the
 * row is never empty while the catalog has trusted apps.
 */
export function picksOf(entries: CatalogEntry[]): {
  tier: "verified" | "reviewed";
  entries: CatalogEntry[];
} {
  const verified = entries.filter((e) => e.badge === "verified");
  if (verified.length > 0) return { tier: "verified", entries: verified };
  return { tier: "reviewed", entries: entries.filter((e) => e.badge === "reviewed") };
}

/** `narrow` leaves the last three columns to the Community card (6 tiles instead of 8). */
export function VerifiedRow(props: {
  entries: CatalogEntry[];
  tier?: "verified" | "reviewed";
  y: number;
  narrow?: boolean;
}): VNode | null {
  if (props.entries.length === 0) return null;
  const tier = props.tier ?? "verified";
  return (
    <div>
      <At
        x={colX(0)}
        y={props.y}
        w={spanW(props.narrow ? 9 : 12)}
        grid
        class={"os-rowh" + (tier === "reviewed" ? " rv" : "")}
      >
        <h3>
          <Icon name={tier === "reviewed" ? "shield" : "shieldok"} size={34} />
          <span>{t("home." + tier + "Picks")}</span>
        </h3>
        <span>{t("home." + tier + "How")}</span>
      </At>
      <At x={colX(0)} y={props.y + 62} w={spanW(props.narrow ? 9 : 12)} grid class="os-tiles">
        {props.entries.slice(0, props.narrow ? 6 : 8).map((entry) => (
          <Focusable
            key={entry.id}
            id={"home-tile-" + entry.id}
            group="home-tiles"
            class="os-tile"
            onSelect={() => {
              router.push("app", { id: entry.id });
            }}
          >
            <AppIcon id={entry.id} name={entry.name} size={180} />
            <div class="nm">
              <LineRoundel category={entry.category} size={22} />
              <Label text={entry.name} />
            </div>
          </Focusable>
        ))}
      </At>
    </div>
  );
}
