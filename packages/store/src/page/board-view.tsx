// SPDX-License-Identifier: GPL-3.0-only
// My apps: the title, the filter words under it, then the apps in three groups, "In progress",
// "Waiting for you" and "Installed". More on a row opens a sheet from the right with the rest of
// the app's actions. The whole screen scrolls with focus, as the app page does.

import { h, type VNode } from "preact";
import { GLIDE_MS, Moves, START_MS } from "./row-moves";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Api, Policy, StoreState } from "./api";
import { boardCounts, boardRows, inFilter, type BoardRow, type Filter } from "./board-model";
import {
  BoardRowView,
  inProgress,
  isOpen,
  ROW,
  RowIcon,
  useCurrent,
  type Primary
} from "./board-row";
import { addCss, tall } from "./css";
import { dayText, versionWords } from "./entry-info";
import { focus } from "./focus";
import { Focusable, registerDrawn } from "./focusable";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { RestartLimit, SelfLimit } from "./limit";
import { At, Button, Empty, Label } from "./kit";
import { router, type Params } from "./router";
import { ScrollArea } from "./scroll";
import { FRAME, TOP, colX, ev, spanW, type as typeScale } from "./tokens";
import type { LiveJob } from "./state";

addStrings({
  "myApps.title": "My apps",
  "myApps.tab.all": "All",
  "myApps.tab.updates": "Updates",
  "myApps.progress": "In progress",
  "myApps.waiting": "Waiting for you",
  "myApps.installed": "Installed",
  "myApps.updated": "Updated",
  "myApps.empty": "Apps you install from TizenShelf appear here.",
  "myApps.browse": "Browse apps",
  "myApps.empty.updates": "No updates.",
  "myApps.empty.installing": "Nothing is installing.",
  "myApps.appPage": "App page",
  "myApps.setting": "Update setting",
  "myApps.undo": "Undo update",
  "myApps.undoUntil": "Until {date}",
  "myApps.removeAsk": "Remove {name} from this TV?",
  "myApps.keep": "Keep"
});

const FILTERS: Filter[] = ["all", "updates", "installing"];
const FILTER_LABEL: Record<Filter, string> = {
  all: "myApps.tab.all",
  updates: "myApps.tab.updates",
  installing: "myApps.progress"
};

/** The group a row sits in: on its way, waiting for a person, or simply installed. */
function groupOf(r: BoardRow): "progress" | "waiting" | "installed" {
  if (inProgress(r)) return "progress";
  if (r.withdrawn !== null || r.status === "lost") return "waiting";
  return r.status === "available" && (r.policy !== "auto" || r.replace) ? "waiting" : "installed";
}

interface SheetState {
  id: string;
  /** Remove asks once, in the sheet. */
  ask: boolean;
}

export function Board(props: {
  state: StoreState;
  jobs: Record<string, LiveJob>;
  api: Api | null;
  /** Tests and fixtures: start with this filter. */
  filter?: Filter;
}): VNode {
  const [filter, setFilter] = useState<Filter>(props.filter ?? "all");
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const current = useCurrent();
  // an update that ends while the person looks keeps its row and its place until they leave
  const ended = useRef<Record<string, "runs" | "done">>({}).current;
  const choose = (next: Filter): void => {
    for (const id of Object.keys(ended)) if (ended[id] === "done") delete ended[id];
    setFilter(next);
  };
  const rows = boardRows(props.state, props.jobs).filter((r) => {
    if (r.status === "running" && r.job?.kind === "update") ended[r.id] = "runs";
    else if (ended[r.id] === "runs") {
      if (r.status === "updated") ended[r.id] = "done";
      else delete ended[r.id];
    }
    return inFilter(filter, r) || ended[r.id] === "done";
  });
  const counts = boardCounts(props.state, props.jobs);
  const api = props.api;
  const sheetRow = sheet ? boardRows(props.state, props.jobs).find((r) => r.id === sheet.id) : null;
  // the app went away while its sheet was open (removed): the sheet goes with it
  useEffect(() => {
    if (sheet && !sheetRow) setSheet(null);
  }, [sheet, sheetRow]);
  const group = (r: BoardRow): string => (ended[r.id] === "done" ? "updated" : groupOf(r));
  const groups = ["progress", "updated", "waiting", "installed"].map((g): [string, BoardRow[]] => [
    "myApps." + g,
    rows.filter((r) => group(r) === g)
  ]);
  // focus starts on the first row on screen
  const first = groups.map((g) => g[1]).find((list) => list.length > 0)?.[0];
  // Up from the first row goes to the filter, not past it to the top bar
  useEffect(() => {
    if (!first) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.keyCode !== 38 || !isOpen(focus.current(), first.id)) return;
      if (focus.restore("tabs") === null) return;
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [first?.id]);
  if (counts.all === 0)
    return (
      <Empty title={t("myApps.title")} lead={t("myApps.empty")}>
        <Button
          id="ma-browse"
          initial
          label={t("myApps.browse")}
          onSelect={() => {
            router.go("home");
          }}
        />
      </Empty>
    );
  const primary = (r: BoardRow, what: Primary): void => {
    if (what === "remove") setSheet({ id: r.id, ask: true });
    else if (what === "update" && r.replace) router.push("app", { id: r.id, ask: "1" });
    else if (api && what === "install") void api.install(r.id);
    else if (api && what === "update") void api.update(r.id);
    else if (api && what === "open") void api.open(r.id);
  };
  const opened = rows.find((r) => isOpen(current, r.id) || sheet?.id === r.id)?.id;
  const row = (r: BoardRow): VNode => (
    <BoardRowView
      key={r.id}
      row={r}
      initial={r === first}
      open={r.id === opened}
      now={ended[r.id] === "done"}
      focused={current === "row-" + r.id}
      onPrimary={(what) => {
        primary(r, what);
      }}
      onMore={() => {
        if (r.coming) router.push("app", { id: r.id });
        else setSheet({ id: r.id, ask: false });
      }}
    />
  );
  return (
    <div>
      <At x={0} y={FRAME.safeY} w={1920}>
        <ScrollArea max={ev.safe.bottom - FRAME.safeY} page>
          <Moves
            class="ma"
            drawn={groups.map(([key, list]) => key + list.map((r) => r.id).join()).join("|")}
            of={filter}
            whole
          >
            <h1 class="ma-h" data-trunc="1">
              {t("myApps.title")}
            </h1>
            {/* a filter with nothing in it is left out (the chosen one stays) */}
            <Moves class="ma-fs" drawn={FILTERS.filter((f) => counts[f] > 0).join()} of={filter}>
              {FILTERS.filter((f) => counts[f] > 0 || f === filter).map((f, i) => (
                <Focusable
                  key={f}
                  id={"tab-" + f}
                  group="tabs"
                  remembered={f === filter}
                  open={f === filter}
                  initial={rows.length === 0 && i === 0}
                  class={"os-btn ma-f" + (filter === f ? " on" : "")}
                  onSelect={() => {
                    choose(f);
                  }}
                >
                  <span class="os-mq">
                    <span>
                      {t(FILTER_LABEL[f])}
                      {f === "installing" ? null : <b>{" " + String(counts[f])}</b>}
                    </span>
                  </span>
                </Focusable>
              ))}
            </Moves>
            {rows.length === 0 ? <p class="ma-empty">{t("myApps.empty." + filter)}</p> : null}
            <Plate at={opened} />
            {/* (one list, so a row that goes to another group is moved, not made again) */}
            {([] as VNode[]).concat(
              ...groups.map(([key, list]) =>
                list.length > 0
                  ? [
                      <h2 key={key} data-k={key} class="ma-g">
                        {t(key)}
                      </h2>
                    ].concat(list.map(row))
                  : []
              )
            )}
          </Moves>
        </ScrollArea>
      </At>
      {sheet && sheetRow ? (
        <Sheet
          row={sheetRow}
          ask={sheet.ask}
          api={api}
          onAsk={(ask) => {
            setSheet({ id: sheetRow.id, ask: ask });
          }}
          onClose={() => {
            setSheet(null);
            if (!focus.set("act-" + sheetRow.id + ":more")) focus.set("row-" + sheetRow.id);
          }}
          onLeave={(screen, params) => {
            // (the sheet is not there when the person comes back: the row is what they left)
            focus.set("row-" + sheetRow.id);
            router.push(screen, params);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * The focus, one plate for all rows: it is under the open row in the key's own frame and settles
 * there from the side it came from. It only moves, so no row is drawn again for it.
 */
function Plate(props: { at: string | undefined }): VNode {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<{ id?: string; y: number }>({ y: 0 });
  // (after every render: the rows over it may have come or gone)
  useLayoutEffect(() => {
    const el = ref.current;
    const row = props.at === undefined ? null : document.getElementById("f-row-" + props.at);
    if (!el) return;
    el.style.opacity = row ? "1" : "0";
    const was = last.current;
    last.current = { id: row ? props.at : undefined, y: row ? row.offsetTop : was.y };
    if (!row) return;
    const at = (y: number): string => "translateY(" + String(y) + "px)";
    const y = last.current.y;
    el.style.transform = at(y);
    // (the open row itself went to another place: the plate goes along)
    const along = was.id === props.at;
    if (was.id === undefined || (along && was.y === y) || typeof el.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [{ transform: at(along ? was.y : y + (y > was.y ? -6 : 6)) }, { transform: at(y) }],
      {
        duration: along ? GLIDE_MS : ev.ms.text,
        delay: along ? START_MS : 0,
        easing: ev.ease,
        fill: "backwards"
      }
    );
  });
  return <div ref={ref} class="ma-plate" />;
}

const POLICIES: Policy[] = ["auto", "ask", "manual"];

/** One line of the sheet: a plain row with the focus plate; `end` sits at its right. */
function SheetRow(props: {
  id: string;
  label: string;
  onSelect: () => void;
  tick?: boolean;
  end?: string;
  sub?: boolean;
  /** Takes focus as it appears. */
  initial?: boolean;
}): VNode {
  return (
    <Focusable
      id={"sheet-" + props.id}
      group="sheet"
      initial={props.initial}
      class={"os-row ma-sr" + (props.sub ? " sub" : "")}
      onSelect={props.onSelect}
    >
      <Label text={props.label} />
      {props.end ? <em>{props.end}</em> : null}
      {props.tick ? <Icon name="check" size={30} /> : null}
    </Focusable>
  );
}

/**
 * The rest of a row's actions, over the right third. Focus stays inside it; Back closes it and
 * puts focus back on More.
 */
export function Sheet(props: {
  row: BoardRow;
  ask: boolean;
  api: Api | null;
  onAsk: (ask: boolean) => void;
  onClose: () => void;
  /** Opens another screen; Back from it comes to the row. */
  onLeave: (screen: string, params: Params) => void;
}): VNode {
  const r = props.row;
  const api = props.api;
  const close = props.onClose;
  // it is not on the TV: there is nothing to set or to undo, and no data that Remove deletes
  const lost = r.status === "lost";
  useLayoutEffect(() => router.pushBack(() => (close(), true)), [close]);
  // the sheet takes the focus, also from the screen's first row (an `initial` item keeps it from
  // another one): it would stay behind the sheet
  useLayoutEffect(() => {
    registerDrawn();
    focus.set(props.ask ? "sheet-keep" : r.self ? "sheet-page" : "sheet-open");
  }, []);
  // the D-pad stays in the sheet: a move that would leave it is dropped
  useLayoutEffect(() => {
    const keys: Partial<Record<number, "left" | "up" | "right" | "down">> = {
      37: "left",
      38: "up",
      39: "right",
      40: "down"
    };
    const onKey = (e: KeyboardEvent): void => {
      const dir = keys[e.keyCode];
      if (!dir) return;
      const next = focus.peek(dir);
      if (next?.startsWith("sheet-")) return;
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  const undo =
    r.undoUntil !== null && !isNaN(Date.parse(r.undoUntil))
      ? t("myApps.undoUntil", { date: dayText(r.undoUntil) })
      : null;
  return (
    <div>
      <At x={0} y={0} w={1920} h={1080} class="ma-dim" layer />
      <At x={1248} y={0} w={672} h={1080} class="ma-sheet" layer>
        <div class="ma-sh">
          <RowIcon row={r} size={80} />
          <Label text={r.name} isolate />
        </div>
        {props.ask ? (
          <div key="ask" class="ma-ask">
            <p>{t("myApps.removeAsk", { name: r.name })}</p>
            <p class="ma-lost">{t("replace.lost")}</p>
            <SheetRow
              id="keep"
              initial
              label={t("myApps.keep")}
              onSelect={() => {
                props.onAsk(false);
              }}
            />
            <SheetRow
              id="remove"
              label={t("common.remove")}
              onSelect={() => {
                if (api) void api.remove(r.id);
                close();
              }}
            />
          </div>
        ) : (
          <div key="main">
            {r.replace && r.status === "current" ? <p class="ma-why">{t("app.otherKey")}</p> : null}
            {r.self ? null : (
              <SheetRow
                id="open"
                initial
                label={t(lost ? "common.install" : "common.open")}
                onSelect={() => {
                  if (api) void (lost ? api.install(r.id) : api.open(r.id));
                  close();
                }}
              />
            )}
            <SheetRow
              id="page"
              initial={r.self}
              label={t("myApps.appPage")}
              onSelect={() => {
                props.onLeave("app", { id: r.id });
              }}
            />
            {lost ? null : <h3 class="ma-sl">{t("myApps.setting")}</h3>}
            {(lost ? [] : POLICIES).map((p) => (
              <SheetRow
                key={p}
                id={"policy-" + p}
                sub
                label={t("myApps.policy." + p)}
                tick={r.policy === p}
                onSelect={() => {
                  if (api && r.policy !== p) void api.setPolicy(r.id, p);
                }}
              />
            ))}
            {r.undone ? (
              <SheetRow
                id="update"
                label={t("common.update")}
                end={versionWords(r.undone)}
                onSelect={() => {
                  if (api) void api.update(r.id);
                  close();
                }}
              />
            ) : null}
            {r.undoUntil !== null && !lost ? (
              <SheetRow
                id="undo"
                label={t("myApps.undo")}
                end={undo ?? undefined}
                onSelect={() => {
                  if (api) void api.undo(r.id);
                  close();
                }}
              />
            ) : null}
            <SheetRow
              id="remove"
              label={t("common.remove")}
              onSelect={() => {
                // the store's own removal has its own question, in Settings
                if (r.self) props.onLeave("settings", { pane: "remove", ask: "1" });
                else if (lost) {
                  if (api) void api.remove(r.id);
                  close();
                } else props.onAsk(true);
              }}
            />
            {r.policy === "auto" && !lost ? (
              <div class="ma-lim">{r.self ? <SelfLimit /> : <RestartLimit short />}</div>
            ) : null}
          </div>
        )}
      </At>
    </div>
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
      "px 0 8px}",
    ".ma{position:relative}",
    ".ma-plate{position:absolute;left:-24px;right:-24px;top:0;height:" +
      String(ROW) +
      "px;border-radius:36px;background:" +
      ev.plate +
      ";opacity:0;will-change:transform,opacity}",
    // high contrast: the focus is a white ring as well
    "html.os-hc .ma-plate{box-shadow:inset 0 0 0 4px #fff}",
    ".ma-h{margin:0;font-size:" +
      String(typeScale.title) +
      "px;letter-spacing:-.03em;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" +
      tall() +
      "}",
    // the filter: plain words under the title, the chosen one white and underlined; focused, a
    // word takes the button's white plate. The words start on the margin, their plates hang past it
    ".ma-fs{display:flex;margin:6px 0 30px -24px}",
    ".ma-fs>*+*{margin-left:8px}",
    ".os-btn.ma-f{height:64px;min-width:0;padding:0 24px;color:" + ev.muted + "}",
    ".os-btn.ma-f:after{background:none}",
    ".os-btn.ma-f.on{color:" + ev.text + "}",
    ".os-btn.ma-f.f{color:" + ev.ink + "}",
    ".os-btn.ma-f.f:after{background:" + ev.text + "}",
    ".ma-f b{font-weight:600;opacity:.62}",
    "html.os-hc .ma-f b{opacity:1}",
    ".ma-f .os-mq>span{position:relative}",
    // the chosen word's 2 px underline, under the text, not under the plate
    ".ma-f.on .os-mq>span:after{content:'';position:absolute;left:0;right:0;bottom:-6px;height:2px;background:currentColor}",
    ".ma-f .os-mq{overflow:visible}",
    ".ma-g{margin:24px 0 8px;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:600;color:" +
      ev.muted +
      "}",
    ".ma-fs+.ma-g{margin-top:0}",
    ".ma-empty{margin:24px 0 0;max-width:1100px;font-size:" +
      String(typeScale.body) +
      "px;line-height:1.4;color:" +
      ev.muted +
      "}",
    // the sheet: over a 40 % dim, it slides in from the right edge; only transform and opacity move
    "@keyframes ma-in{from{transform:translateX(672px)}to{transform:none}}",
    "@keyframes ma-in-r{from{transform:translateX(-672px)}to{transform:none}}",
    "@keyframes ma-dim{from{opacity:0}to{opacity:1}}",
    ".ma-dim{z-index:5;background:rgba(0,0,0,.4);animation:ma-dim 250ms " +
      ev.fadeEase +
      " backwards}",
    ".ma-sheet{z-index:6;padding-top:104px;padding-left:64px;padding-right:96px;background:#1d1b19;animation:ma-in 250ms " +
      ev.ease +
      " backwards}",
    ".ma-sh{display:flex;align-items:center;margin-bottom:32px}",
    ".ma-sh .os-appicon{flex:none}",
    ".ma-sh>.os-mq{flex:1;min-width:0;margin-left:24px;font-size:" +
      String(typeScale.head) +
      "px;font-weight:700}",
    // 84 px lines whose plates hang 24 px past the text
    ".ma-sr{display:flex;align-items:center;height:84px;margin:0 -24px;padding:0 24px;border-radius:" +
      String(ev.radius.button) +
      "px;font-weight:600}",
    ".ma-sr>.os-mq{flex:1;min-width:0}",
    ".ma-sr.sub{font-weight:500}",
    ".ma-sr em{flex:none;margin-left:16px;font-style:normal;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    ".ma-sr svg{margin-left:16px}",
    // (at the panel's foot: nothing moves when it comes)
    ".ma-lim{position:absolute;left:64px;right:96px;bottom:" +
      String(FRAME.safeY) +
      "px}.ma-lim>.os-lim{line-height:1.25}",
    ".ma-sl{margin:24px 0 4px;font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:600;color:" +
      ev.muted +
      "}",
    ".ma-ask p{margin:0 0 24px;font-size:" +
      String(typeScale.head) +
      "px;font-weight:700;line-height:1.2}",
    ".ma-ask p.ma-lost{font-size:" +
      String(typeScale.secondary) +
      "px;font-weight:400;line-height:1.4;color:" +
      ev.text2 +
      "}",
    ".ma-why{margin:-8px 0 16px;font-size:" +
      String(typeScale.secondary) +
      "px;line-height:1.4;color:" +
      ev.text2 +
      "}",
    "html[dir=rtl] .ma-sheet{animation-name:ma-in-r}",
    "@media (prefers-reduced-motion:reduce){.ma-dim,.ma-sheet{animation:none}}"
  ].join("\n")
);
