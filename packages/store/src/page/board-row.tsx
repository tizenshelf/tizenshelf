// One board row and the actions it grows when focused. Every row uses one column template that sits
// on the grid (time 1 column, app 3, version 3, update rule 2, status 3), so a focused row grows in
// height only. Focus: Down from a row reaches its actions, Enter on the row opens the app page.
// Written for TizenShelf (GPL-3.0).

import { dayText } from "./entry-info";
import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { nextPolicy, type BoardRow } from "./board-model";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { Icon, type IconName } from "./icons";
import { addStrings, t } from "./i18n";
import { AppIcon, FitText, Label } from "./kit";
import { RunLine } from "./loading";
import { router } from "./router";
import { addCss } from "./css";
import { GRID, colors, radius, shadows, spanW } from "./tokens";
import type { Api, Policy } from "./api";

addStrings({
  "myApps.now": "Now",
  "myApps.next": "Next",
  "myApps.later": "Later",
  "myApps.policy.auto": "Automatic",
  "myApps.policy.ask": "Ask me",
  "myApps.policy.manual": "Manual",
  "myApps.status.waiting": "Waiting",
  "myApps.status.updated": "Updated",
  "myApps.status.available": "Update available",
  "myApps.status.current": "Up to date",
  "myApps.status.unlisted": "No longer listed",
  "myApps.undo": "Undo update",
  "myApps.undoHint": "Undo possible until {date}",
  "myApps.setting": "Update setting",
  "myApps.updateNow": "Update now",
  "myApps.confirmRemove": "Press again to remove"
});

const POLICY_ICON: Record<Policy, IconName> = { auto: "refresh", ask: "info", manual: "remote" };

/** The id of the focused item, so a row can open while one of its own buttons has focus. */
export function useCurrent(): string | null {
  const [current, setCurrent] = useState(focus.current());
  useEffect(() => {
    setCurrent(focus.current());
    return focus.onChange((id) => {
      setCurrent(id);
    });
  }, []);
  return current;
}

export function isOpen(current: string | null, id: string): boolean {
  return current === "row-" + id || current?.startsWith("act-" + id + ":") === true;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return dayText(iso);
}

function Act(props: {
  id: string;
  label: string;
  icon?: IconName;
  primary?: boolean;
  onSelect: () => void;
}): VNode {
  return (
    <Focusable
      id={props.id}
      group="rows"
      onSelect={props.onSelect}
      class={"os-btn bd-btn" + (props.primary ? " pri" : "")}
    >
      {props.icon ? <Icon name={props.icon} size={26} /> : null}
      <span>{props.label}</span>
    </Focusable>
  );
}

export function BoardRowView(props: {
  row: BoardRow;
  api: Api | null;
  initial: boolean;
  open: boolean;
  confirm: boolean;
  /** The first press on Remove: the row asks for a second. */
  onConfirm: () => void;
}): VNode {
  const r = props.row;
  const act = (name: string): string => "act-" + r.id + ":" + name;
  const time =
    r.timeKind === "now"
      ? t("myApps.now")
      : r.timeKind === "next"
        ? t("myApps.next")
        : r.timeKind === "later"
          ? t("myApps.later")
          : r.timeKind === "time"
            ? r.time
            : "–";
  const timeClass =
    "bd-tm" +
    (r.timeKind === "now"
      ? " now"
      : r.timeKind === "next" || r.timeKind === "later"
        ? " nx"
        : r.timeKind === "none"
          ? " none"
          : "");
  return (
    <Focusable
      id={"row-" + r.id}
      group="rows"
      initial={props.initial}
      class={"os-row bd-row" + (props.open ? " x" : "")}
      onSelect={() => {
        router.push("app", { id: r.id });
      }}
    >
      <div class="bd-cells">
        {/* rows keep their fixed height (the board scrolls by ROW): a long label shrinks, then wraps */}
        <FitText tag="div" class={"bd-c0 " + timeClass} text={time} min={0.7} lines={2} />
        <div class="bd-c1 bd-app">
          <AppIcon id={r.id} name={r.name} size={52} />
          <Label text={r.name} />
        </div>
        <div class="bd-c2 bd-ver os-ltr">
          <Label text={versionText(r.from, r.to)} />
        </div>
        <div class="bd-c3 bd-pol">
          <Icon name={POLICY_ICON[r.policy]} size={24} />
          <Label text={t("myApps.policy." + r.policy)} />
        </div>
        <div class="bd-c4">
          <Status row={r} />
        </div>
      </div>
      {props.open ? (
        <div class="bd-acts">
          {r.undoUntil ? (
            <Act
              id={act("undo")}
              label={t("myApps.undo")}
              icon="undo"
              primary
              onSelect={() => {
                if (props.api) void props.api.undo(r.id);
              }}
            />
          ) : null}
          {r.canUpdate ? (
            <Act
              id={act("update")}
              label={t("myApps.updateNow")}
              icon="down"
              onSelect={() => {
                if (props.api) void props.api.update(r.id);
              }}
            />
          ) : null}
          <Act
            id={act("setting")}
            label={t("myApps.setting")}
            onSelect={() => {
              if (props.api) void props.api.setPolicy(r.id, nextPolicy(r.policy));
            }}
          />
          <Act
            id={act("open")}
            label={t("common.open")}
            onSelect={() => {
              if (props.api) void props.api.open(r.id);
            }}
          />
          <Act
            id={act("remove")}
            label={props.confirm ? t("myApps.confirmRemove") : t("common.remove")}
            onSelect={() => {
              if (!props.confirm) props.onConfirm();
              else if (props.api) void props.api.remove(r.id);
            }}
          />
          {r.undoUntil ? (
            <span class="bd-hint">{t("myApps.undoHint", { date: shortDate(r.undoUntil) })}</span>
          ) : null}
        </div>
      ) : null}
    </Focusable>
  );
}

/**
 * "1.1.0 → 1.2.0"; when both together would not fit the column (date-style versions such as
 * "2026-12-01-0438"), only "→ 1.2.0": the version coming is the one that matters.
 */
export function versionText(from: string, to: string | null | undefined): string {
  if (!to) return from;
  return from.length + to.length > 16 ? "→ " + to : from + " → " + to;
}

function Status(props: { row: BoardRow }): VNode {
  const r = props.row;
  if (r.status === "running") {
    // a step that reports no percent (signing, installing) runs the line instead of a stuck bar
    return (
      <span class="bd-st now">
        {r.percent === undefined ? (
          <RunLine width={150} class="bd-bar" />
        ) : (
          <span class="bd-bar">
            <b style={{ width: String(r.percent) + "%" }} />
          </span>
        )}
        {r.percent === undefined ? "" : String(Math.round(r.percent)) + "%"}
      </span>
    );
  }
  if (r.status === "updated") {
    return (
      <span class="bd-st ok">
        <Icon name="check" size={28} />
        <Label text={t("myApps.status.updated")} />
      </span>
    );
  }
  return (
    <span class={"bd-st" + (r.status === "available" ? "" : " mu")}>
      <Label text={t("myApps.status." + r.status)} />
    </span>
  );
}

const col = (n: number): number => n * 138.6667;
addCss(
  [
    ".bd-row{padding:0 32px;min-height:86px;border-top:2px solid " +
      colors.overlay +
      ";border-radius:0}",
    ".bd-row.f,.bd-row.x{border-top-color:transparent;border-radius:" +
      String(radius.m) +
      "px;background:" +
      colors.overlay +
      "}",
    ".bd-row.x{padding:14px 32px 20px}",
    ".bd-row.x .bd-cells{min-height:56px}",
    ".bd-row.x.f{padding:14px 32px 20px}",
    ".bd-cells{display:flex;align-items:center;min-height:84px}",
    ".bd-c0{width:" + String(col(1)) + "px;flex:none;font-size:26px;font-weight:800}",
    ".bd-c1{width:" + String(col(3)) + "px;flex:none}",
    ".bd-c2{width:" + String(col(3)) + "px;flex:none}",
    ".bd-c3{width:" + String(col(2)) + "px;flex:none}",
    ".bd-c4{width:" + String(spanW(3)) + "px;flex:none}",
    ".bd-tm{white-space:nowrap;overflow:hidden}",
    ".bd-tm.now{color:" +
      colors.focus +
      ";letter-spacing:.06em;text-transform:uppercase;font-size:22px}",
    ".bd-tm.nx{letter-spacing:.06em;text-transform:uppercase;font-size:22px}",
    ".bd-tm.none{color:" + colors.faint + "}",
    ".bd-app{display:flex;align-items:center;font-size:28px;font-weight:700;white-space:nowrap}",
    ".bd-app>*+*{margin-left:18px}",
    ".bd-app .os-appicon{flex:none;box-shadow:" + shadows.icon + "}",
    ".bd-ver{font-size:26px;color:" + colors.text2 + ";white-space:nowrap}",
    ".bd-cells>div{min-width:0}",
    // a gutter before the next column, so a cut-short or scrolling label never touches it
    ".bd-c1,.bd-c2,.bd-c3{padding-right:" + String(GRID.gutter) + "px}",
    ".bd-pol{display:flex;align-items:center;font-size:24px;font-weight:600;color:" +
      colors.muted +
      "}",
    ".bd-pol>*+*{margin-left:10px}",
    ".bd-st{display:flex;align-items:center;font-size:26px;font-weight:700}",
    ".bd-st>*+*{margin-left:12px}",
    ".bd-st.mu{color:" + colors.muted + "}",
    ".bd-st.ok{color:" + colors.ok + "}",
    ".bd-st.now{color:" + colors.focus + "}",
    ".bd-bar{display:block;flex:none;margin-right:14px;width:150px;height:6px;border-radius:3px;background:" +
      colors.overlay +
      "}",
    ".bd-bar b{display:block;height:6px;border-radius:3px;background:" + colors.focus + "}",
    // on a focused or open row (an overlay plate) the track steps down to the ground to stay seen
    ".bd-row.f .bd-bar,.bd-row.x .bd-bar{background:" + colors.ground + "}",
    ".bd-acts{display:flex;align-items:center;margin:14px 0 0 " + String(col(1)) + "px}",
    ".bd-acts>*+*{margin-left:14px}",
    ".bd-btn{height:60px;padding:0 26px;font-size:24px;border-radius:" +
      String(radius.m) +
      "px;background:" +
      colors.raised +
      "}",
    ".bd-btn.pri{background:" + colors.text + "}",
    ".bd-btn.pri.f{background:" + colors.focus + "}",
    ".bd-hint{margin-left:34px;font-size:22px;color:" + colors.text2 + "}"
  ].join("\n")
);
