// SPDX-License-Identifier: GPL-3.0-only
// My apps: the title with the filter tabs, then the apps in two groups, "Waiting for you"
// (installing, queued, an update ready) and "Installed". The whole screen scrolls with focus, as
// the app page does (the top bar steps away while it is scrolled).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Api, StoreState } from "./api";
import { boardRows, boardCounts, type BoardRow, type Filter } from "./board-model";
import { BoardRowView, isOpen, useCurrent } from "./board-row";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { At, Label } from "./kit";
import { ScrollArea } from "./scroll";
import { FRAME, TOP, colX, ev, spanW, type as typeScale } from "./tokens";
import type { LiveJob } from "./state";

addStrings({
  "myApps.title": "My apps",
  "myApps.tab.all": "All",
  "myApps.tab.updates": "Updates",
  "myApps.tab.installing": "Installing",
  "myApps.waiting": "Waiting for you",
  "myApps.installed": "Installed",
  "myApps.empty": "No apps yet. Find one on Home or with Search.",
  "myApps.empty.updates": "No updates. An updated app shows here while its update can be undone.",
  "myApps.empty.installing": "Nothing is installing."
});

const TABS: Filter[] = ["all", "updates", "installing"];
const WAITING = ["running", "waiting", "available"];

export function Board(props: {
  state: StoreState;
  jobs: Record<string, LiveJob>;
  api: Api | null;
  /** Tests and fixtures: start with this filter. */
  filter?: Filter;
}): VNode {
  const [filter, setFilter] = useState<Filter>(props.filter ?? "all");
  const [confirm, setConfirm] = useState<string | null>(null);
  const current = useCurrent();
  const rows = boardRows(props.state, props.jobs, filter);
  const counts = boardCounts(props.state, props.jobs);
  const active = rows.find((r) => isOpen(current, r.id));
  useEffect(() => {
    if (confirm !== null && !isOpen(current, confirm)) setConfirm(null);
  }, [current]);
  // Down from an open row goes to its first action (the engine would pick the one nearest the row's middle).
  useEffect(() => {
    if (!active || current !== "row-" + active.id) return;
    const first = active.undoUntil ? "undo" : active.canUpdate ? "update" : "setting";
    const onKey = (e: KeyboardEvent): void => {
      if (e.keyCode !== 40) return;
      e.stopPropagation();
      e.preventDefault();
      focus.set("act-" + active.id + ":" + first);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [current, active?.id]);
  const row = (r: BoardRow): VNode => (
    <BoardRowView
      key={r.id}
      row={r}
      api={props.api}
      quietStart={props.state.settings.quietStart}
      initial={r === rows[0]}
      open={r === active}
      confirm={confirm === r.id}
      onConfirm={() => {
        setConfirm(r.id);
      }}
    />
  );
  const waiting = rows.filter((r) => WAITING.includes(r.status));
  const installed = rows.filter((r) => !WAITING.includes(r.status));
  return (
    <At x={0} y={FRAME.safeY} w={1920}>
      <ScrollArea max={ev.safe.bottom - FRAME.safeY} page>
        <div class="ma">
          <div class="ma-top">
            <h1 class="ma-h" data-trunc="1">
              {t("myApps.title")}
            </h1>
            {/* a filter with nothing in it is left out (the chosen one stays); with no apps at
                all, the bar is */}
            {counts.all > 0 ? (
              <div class="os-nav ma-seg">
                {TABS.filter((tab) => counts[tab] > 0 || tab === filter).map((tab, i) => (
                  <Focusable
                    key={tab}
                    id={"tab-" + tab}
                    group="tabs"
                    initial={rows.length === 0 && i === 0}
                    class={"os-tab" + (filter === tab ? " on" : "")}
                    onSelect={() => {
                      setFilter(tab);
                    }}
                  >
                    <Label text={t("myApps.tab." + tab)} />
                    <b>{counts[tab]}</b>
                  </Focusable>
                ))}
              </div>
            ) : null}
          </div>
          {rows.length === 0 ? (
            <p class="ma-empty">
              {t(filter === "all" ? "myApps.empty" : "myApps.empty." + filter)}
            </p>
          ) : null}
          {waiting.length > 0 ? <h2 class="ma-g">{t("myApps.waiting")}</h2> : null}
          {waiting.map(row)}
          {installed.length > 0 ? <h2 class="ma-g">{t("myApps.installed")}</h2> : null}
          {installed.map(row)}
        </div>
      </ScrollArea>
    </At>
  );
}

addCss(
  [
    ".ma{width:" +
      String(spanW(12)) +
      "px;margin-left:" +
      String(colX(0)) +
      "px;padding:" +
      String(TOP - FRAME.safeY) +
      "px 0 24px}",
    // the title and the tabs share a line: the tabs at the end, the title gives way first
    ".ma-top{display:flex;align-items:center;margin-bottom:28px}",
    ".ma-h{flex:1;min-width:0;margin:0;font-size:" +
      String(typeScale.title) +
      "px;font-weight:700;letter-spacing:-.03em;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".ma-seg{flex:none;max-width:" + String(spanW(7)) + "px;margin-left:24px}",
    ".ma-seg .os-tab{min-width:0}",
    ".ma-seg .os-tab b{flex:none;margin-left:12px;font-weight:600;color:" + ev.muted + "}",
    ".ma-seg .os-tab.on b{color:" + ev.text + "}",
    ".ma-seg .os-tab.f b{color:" + ev.ink + "}",
    ".ma-g{margin:22px 0 8px;font-size:" +
      String(typeScale.body) +
      "px;font-weight:600;color:" +
      ev.muted +
      "}",
    ".ma-g:first-of-type{margin-top:0}",
    // nothing in the list: the sentence centred where the list would be, as the empty screens are
    ".ma-empty{margin:280px auto 0;max-width:1100px;text-align:center;font-size:" +
      String(typeScale.body) +
      "px;line-height:1.4;color:" +
      ev.muted +
      "}"
  ].join("\n")
);
