// The My apps board: title, filter tabs, the quiet-hours line and the departure board of installed
// apps. A raised plate hangs 32 px outside the grid so row text stays on it. The list shows about
// seven rows and scrolls with focus (the rows stay mounted, so Down always finds the next one).
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Api, StoreState } from "./api";
import { boardRows, boardCounts, type Filter } from "./board-model";
import { BoardRowView, isOpen, useCurrent } from "./board-row";
import { addCss } from "./css";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { Icon } from "./icons";
import { addStrings, t } from "./i18n";
import { At, FitText, Label, Panel } from "./kit";
import { colors, colX, hang, radius, spanW } from "./tokens";
import type { LiveJob } from "./state";

addStrings({
  "myApps.title": "My apps",
  "myApps.tab.all": "All",
  "myApps.tab.updates": "Updates",
  "myApps.tab.installing": "Installing",
  "myApps.quiet":
    "Automatic updates run in quiet hours, {start} to {end}. Updates set to “Ask me” wait for you.",
  "myApps.h.time": "Time",
  "myApps.h.app": "App",
  "myApps.h.version": "Version",
  "myApps.h.updates": "Updates",
  "myApps.h.status": "Status",
  "myApps.empty": "Nothing here yet. Find apps on Home or with Search.",
  "myApps.range": "Showing {from} to {to} of {total}"
});

const ROW = 86;
const EXTRA = 92;
const WINDOW = 7 * ROW;
const TABS: Filter[] = ["all", "updates", "installing"];

export function Board(props: {
  state: StoreState;
  jobs: Record<string, LiveJob>;
  api: Api | null;
  /** Tests and fixtures: start with this filter. */
  filter?: Filter;
}): VNode {
  const [filter, setFilter] = useState<Filter>(props.filter ?? "all");
  const [scroll, setScroll] = useState(0);
  const [confirm, setConfirm] = useState<string | null>(null);
  const current = useCurrent();
  const rows = boardRows(props.state, props.jobs, filter);
  const counts = boardCounts(props.state, props.jobs);
  const active = rows.map((r) => r.id).find((id) => isOpen(current, id));
  const at = active === undefined ? -1 : rows.map((r) => r.id).indexOf(active);
  useEffect(() => {
    if (at < 0) return;
    const top = at * ROW;
    const bottom = top + ROW + EXTRA;
    if (top < scroll) setScroll(top);
    else if (bottom > scroll + WINDOW) setScroll(bottom - WINDOW);
  }, [at, rows.length]);
  useEffect(() => {
    if (confirm !== null && !isOpen(current, confirm)) setConfirm(null);
  }, [current]);
  // Down from an open row goes to its first action (the engine would pick the one nearest the row's middle).
  useEffect(() => {
    if (current === null || active === undefined || current !== "row-" + active) return;
    const row = rows[at];
    const first = row.undoUntil ? "undo" : row.canUpdate ? "update" : "setting";
    const onKey = (e: KeyboardEvent): void => {
      if (e.keyCode !== 40) return;
      e.stopPropagation();
      e.preventDefault();
      focus.set("act-" + active + ":" + first);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [current, rows.length, at]);
  const q = props.state.settings;
  const panel = hang(colX(0), spanW(12), 32);
  const shown = Math.min(rows.length, 7);
  return (
    <div>
      <At x={colX(0)} y={84} w={spanW(5)} grid>
        <FitText tag="div" class="bd-title" text={t("myApps.title")} min={0.6} lines={1} />
      </At>
      {/* the tabs sit at the right and may take the room up to column 5 before a label gives way */}
      <At x={colX(5)} y={84} w={spanW(7) + 8} class="bd-tabs-at">
        <div class="bd-tabs">
          {TABS.map((tab, i) => (
            <Focusable
              key={tab}
              id={"tab-" + tab}
              group="tabs"
              initial={rows.length === 0 && i === 0}
              class={"bd-tab" + (filter === tab ? " on" : "")}
              onSelect={() => {
                setFilter(tab);
                setScroll(0);
              }}
            >
              <Label text={t("myApps.tab." + tab)} />
              <b>{counts[tab]}</b>
            </Focusable>
          ))}
        </div>
      </At>
      <At x={colX(0)} y={184} w={spanW(12)} class="bd-quiet" grid>
        <Icon name="moon" size={26} />
        {/* one line: Settings, Updates and quiet hours, explains it in full */}
        <span data-trunc="1">{t("myApps.quiet", { start: q.quietStart, end: q.quietEnd })}</span>
      </At>
      <Panel x={panel.x} y={244} w={panel.w} corner="l" class="bd-board">
        <div class="bd-head">
          <div class="bd-c0">{t("myApps.h.time")}</div>
          <div class="bd-c1">{t("myApps.h.app")}</div>
          <div class="bd-c2">{t("myApps.h.version")}</div>
          <div class="bd-c3">{t("myApps.h.updates")}</div>
          <div class="bd-c4">{t("myApps.h.status")}</div>
        </div>
        {rows.length === 0 ? (
          <div class="bd-empty">{t("myApps.empty")}</div>
        ) : (
          <div
            class="bd-win"
            data-scroll="own"
            data-hint=".bd-range"
            style={{
              height: Math.min(
                WINDOW + EXTRA,
                rows.length * ROW + (active === undefined ? 0 : EXTRA)
              )
            }}
          >
            <div style={{ marginTop: -scroll }}>
              {rows.map((row, i) => (
                <BoardRowView
                  key={row.id}
                  row={row}
                  api={props.api}
                  initial={i === 0}
                  open={row.id === active}
                  confirm={confirm === row.id}
                  onConfirm={() => {
                    setConfirm(row.id);
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </Panel>
      {rows.length > shown ? (
        <At x={colX(0)} y={1010 - 8} class="bd-range">
          {t("myApps.range", {
            from: Math.floor(scroll / ROW) + 1,
            to: Math.min(rows.length, Math.floor(scroll / ROW) + shown),
            total: rows.length
          })}
        </At>
      ) : null}
    </div>
  );
}

addCss(
  [
    ".bd-title{font-size:64px;font-weight:800;letter-spacing:-.03em;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".bd-tabs-at{display:flex;justify-content:flex-end}",
    ".bd-tabs{display:flex;padding:8px;border-radius:" +
      String(radius.m) +
      "px;background:" +
      colors.raised +
      "}",
    ".bd-tab{display:flex;align-items:center;height:60px;padding:0 26px;border-radius:" +
      String(radius.s) +
      "px;font-size:26px;font-weight:700;color:" +
      colors.muted +
      "}",
    ".bd-tab>*+*{margin-left:12px}",
    ".bd-tabs{min-width:0}",
    ".bd-tab{min-width:0}",
    ".bd-tab b{flex:none}",
    ".bd-tab b{font-weight:800}",
    ".bd-tab.on{background:" + colors.text + ";color:" + colors.onPlate + "}",
    ".bd-tab.f{box-shadow:" + "0 0 0 4px " + colors.raised + ",0 0 0 8px " + colors.focus + "}",
    ".bd-quiet{display:flex;align-items:center;font-size:24px;color:" + colors.muted + "}",
    ".bd-quiet>*+*{margin-left:12px}",
    ".bd-quiet>span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".bd-quiet .os-ic{color:" + colors.text2 + "}",
    ".bd-board{padding:4px 0 8px;overflow:hidden}",
    ".bd-head{display:flex;align-items:center;height:60px;padding:0 32px;font-size:20px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:" +
      colors.muted +
      "}",
    ".bd-head .bd-c0{font-size:20px}",
    ".bd-win{overflow:hidden}",
    ".bd-empty{padding:36px 32px 40px;font-size:28px;color:" + colors.text2 + "}",
    ".bd-range{font-size:22px;color:" + colors.muted + "}"
  ].join("\n")
);
