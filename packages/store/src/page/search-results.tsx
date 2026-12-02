// Search's right column: the six lines (browse) or a list of apps (a line chosen or a query typed).
// Rows hang 24 px outside the grid so their text sits on the column's grid line.
// Written for TizenShelf (GPL-3.0).

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { h, type VNode } from "preact";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { textsOf } from "./entry-info";
import { communityNote } from "./community";
import { AppIcon, Label, LineRoundel } from "./kit";
import { inLine, LINES } from "./search-model";
import { colors, radius } from "./tokens";

addStrings({
  "search.browse": "Browse by line",
  "search.results": "Results for “{q}”",
  "search.none": "Nothing matches “{q}”.",
  "search.noApps": "No apps yet",
  "search.more": "{n} more, keep typing to narrow",
  "search.back": "All lines"
});

export const MAX_ROWS = 6;

export function Lines(props: { entries: CatalogEntry[]; onPick: (line: string) => void }): VNode {
  return (
    <div>
      {LINES.map((line) => {
        const names = inLine(props.entries, line).map((e) => e.name);
        return (
          <Focusable
            key={line}
            id={"line-" + line}
            group="lines"

            class="os-row sr-row"
            onSelect={() => {
              props.onPick(line);
            }}
          >
            <LineRoundel category={line} size={56} />
            <div class="sr-tx">
              <Label class="nm" text={t("common." + line)} />
              <Label
                class="sm"
                text={names.length ? names.slice(0, 3).join(", ") : t("search.noApps")}
              />
            </div>
          </Focusable>
        );
      })}
    </div>
  );
}

export function Hits(props: {
  hits: CatalogEntry[];
  query: string;
  onOpen: (id: string) => void;
}): VNode {
  if (props.hits.length === 0) return <p class="sr-none">{t("search.none", { q: props.query })}</p>;
  return (
    <div>
      {props.hits.slice(0, MAX_ROWS).map((e) => (
        <Focusable
          key={e.id}
          id={"hit-" + e.id}
          group="hits"

          class="os-row sr-row"
          onSelect={() => {
            props.onOpen(e.id);
          }}
        >
          <AppIcon id={e.id} name={e.name} size={56} />
          <div class="sr-tx">
            <Label class="nm" text={e.name} />
            <Label class="sm" text={communityNote(e) ?? textsOf(e).summary} isolate />
          </div>
        </Focusable>
      ))}
      {props.hits.length > MAX_ROWS ? (
        <p class="sr-more">{t("search.more", { n: props.hits.length - MAX_ROWS })}</p>
      ) : null}
    </div>
  );
}

addCss(
  [
    ".sr-row{display:flex;align-items:center;height:92px;padding:0 24px;margin:0 -24px;border-radius:" +
      String(radius.m) +
      "px}",
    ".sr-row>*+*{margin-left:22px}",
    ".sr-row .os-appicon{flex:none}",
    ".sr-tx{flex:1;min-width:0}",
    ".sr-tx .nm{font-size:32px;font-weight:800}",
    ".sr-tx .sm{font-size:22px;color:" + colors.muted + "}",
    ".sr-none,.sr-more{margin:12px 0 0;font-size:24px;color:" + colors.text2 + "}"
  ].join("\n")
);
