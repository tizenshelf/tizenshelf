// SPDX-License-Identifier: GPL-3.0-only
// Search's right column: the categories (browse, or nothing found) or a list of apps (a category
// chosen or a query typed). Rows hang 28 px outside the grid so their text sits on the column's
// grid line, as My apps' rows do.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { h, type VNode } from "preact";
import { addCss } from "./css";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { textsOf } from "./entry-info";
import { communityNote } from "./community";
import { AppIcon, Label } from "./kit";
import { inLine, LINES } from "./search-model";
import { ev, spanW, type as typeScale } from "./tokens";

addStrings({
  "search.categories": "Categories",
  "search.results": "Results for “{q}”",
  "search.nothing": "Nothing for “{q}”",
  "search.noApps": "No apps yet",
  "search.more": "{n} more, keep typing to narrow"
});

export const MAX_ROWS = 6;

/** One row per category: its name, and a note when it has no apps yet. */
export function Lines(props: { entries: CatalogEntry[]; onPick: (line: string) => void }): VNode {
  return (
    <div>
      {LINES.map((line) => {
        const empty = inLine(props.entries, line).length === 0;
        return (
          <Focusable
            key={line}
            id={"line-" + line}
            group="lines"
            class="os-row sr-row sr-cat"
            onSelect={() => {
              props.onPick(line);
            }}
          >
            <Label class="nm" text={t("common." + line)} />
            {empty ? <span class="sm">{t("search.noApps")}</span> : null}
          </Focusable>
        );
      })}
    </div>
  );
}

export function Hits(props: { hits: CatalogEntry[]; onOpen: (id: string) => void }): VNode {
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
          <AppIcon id={e.id} name={e.name} size={92} />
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
    // the My apps row: 92 px inside, 13 px above and below, the plate 28 px past the text
    ".sr-row{display:flex;align-items:center;height:92px;padding:13px 28px;margin:0 -28px;border-radius:" +
      String(ev.radius.row) +
      "px}",
    ".sr-row>*+*{margin-left:32px}",
    ".sr-row .os-appicon{flex:none}",
    // a category: its name in a column of its own, the note beside it
    ".sr-cat{height:80px}",
    ".sr-tx{flex:1;min-width:0}",
    ".sr-row .nm,.sr-tx>b{display:block;font-size:" +
      String(typeScale.head) +
      "px;font-weight:600;color:" +
      ev.text +
      "}",
    ".sr-cat .nm{flex:none;width:" + String(spanW(2)) + "px}",
    ".sr-row .sm,.sr-tx>span{display:block;margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    ".sr-cat .sm{margin:0}",
    ".sr-more{margin:16px 0 0;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}"
  ].join("\n")
);
