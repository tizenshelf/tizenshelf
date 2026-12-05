// SPDX-License-Identifier: GPL-3.0-only
// One My apps row: the icon, the name, one sentence that says where the app stands (and what
// happens next), and the version or the progress at the end. A focused row grows its actions
// under the sentence. Focus: Down from a row reaches its actions, Enter on the row opens the app
// page.

import { dayText, versionText } from "./entry-info";
import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { nextPolicy, type BoardRow } from "./board-model";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { Icon, type IconName } from "./icons";
import { addStrings, t } from "./i18n";
import { withdrawnAdvice } from "./install-problem";
import { AppIcon, Label } from "./kit";
import { RunLine } from "./loading";
import { router } from "./router";
import { addCss } from "./css";
import { ev, move, type as typeScale } from "./tokens";
import type { Api } from "./api";

addStrings({
  "myApps.line.installing": "Installing",
  "myApps.line.installingPct": "Installing, {n} %",
  "myApps.line.updating": "Updating to {to}",
  "myApps.line.updatingPct": "Updating to {to}, {n} %",
  "myApps.line.next": "Next in line.",
  "myApps.line.later": "Waiting in line.",
  "myApps.line.ready": "Update ready",
  "myApps.line.readyTo": "{from} to {to}.",
  "myApps.line.updated": "Updated at {time}.",
  "myApps.line.updatedAgo": "Updated.",
  "myApps.line.undo": "Undo until {date}.",
  "myApps.line.current": "Up to date.",
  "myApps.line.unlisted": "No longer in the catalog. It keeps working but gets no updates.",
  "myApps.line.withdrawn": "Withdrawn from the catalog",
  "myApps.line.auto": "Updates on its own after {time}.",
  "myApps.line.ask": "Asks you before each update.",
  "myApps.line.manual": "You update it by hand.",
  "myApps.policy.auto": "Automatic",
  "myApps.policy.ask": "Ask me",
  "myApps.policy.manual": "Manual",
  "myApps.undo": "Undo update",
  "myApps.setting": "Update setting",
  "myApps.updateNow": "Update now",
  "myApps.confirmRemove": "Press again to remove"
});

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
      class={"os-btn ma-btn" + (props.primary ? " pri" : "")}
    >
      {props.icon ? <Icon name={props.icon} size={26} /> : null}
      <span>{props.label}</span>
    </Focusable>
  );
}

/** Where the app stands, in one sentence; `quietStart` is when automatic updates may begin. The
 * update rule ("Asks you before each update.") is said only in the open row, over its Update
 * setting button: on every row it was the same sentence over and over. */
export function rowLine(r: BoardRow, quietStart: string, open = false): VNode {
  const pct = r.percent === undefined ? null : String(Math.round(r.percent));
  const rule = open ? " " + t("myApps.line." + r.policy, { time: quietStart }) : "";
  // a withdrawn version is a safety fact: it leads, with its reason, unless a job is already on it
  if (r.withdrawn && r.status !== "running" && r.status !== "waiting")
    return (
      <span>
        <em>{t("myApps.line.withdrawn")}</em>
        <i class="os-sep" />
        <bdi>{r.withdrawn}</bdi>
        {open ? [<i key="s" class="os-sep" />, withdrawnAdvice(r.canUpdate)] : null}
      </span>
    );
  switch (r.status) {
    case "running":
      return (
        <span>
          {r.to
            ? pct === null
              ? t("myApps.line.updating", { to: inLine(r.to) })
              : t("myApps.line.updatingPct", { to: inLine(r.to), n: pct })
            : pct === null
              ? t("myApps.line.installing")
              : t("myApps.line.installingPct", { n: pct })}
        </span>
      );
    case "waiting":
      return <span>{t(r.timeKind === "next" ? "myApps.line.next" : "myApps.line.later")}</span>;
    case "available":
      return (
        <span>
          <em>{t("myApps.line.ready")}</em>
          <i class="os-sep" />
          <bdi>{t("myApps.line.readyTo", { from: inLine(r.from), to: inLine(r.to) })}</bdi>
          {rule}
        </span>
      );
    case "updated": {
      // a time or a date that cannot be read is left out, not shown as "Invalid Date"
      const until =
        r.undoUntil === null || isNaN(Date.parse(r.undoUntil)) ? "" : dayText(r.undoUntil);
      return (
        <span>
          {r.time ? t("myApps.line.updated", { time: r.time }) : t("myApps.line.updatedAgo")}
          {until ? " " + t("myApps.line.undo", { date: until }) : ""}
        </span>
      );
    }
    case "unlisted":
      return <span>{t("myApps.line.unlisted")}</span>;
    default:
      return (
        <span>
          {t("myApps.line.current")}
          {rule}
        </span>
      );
  }
}

export function BoardRowView(props: {
  row: BoardRow;
  api: Api | null;
  quietStart: string;
  initial: boolean;
  open: boolean;
  confirm: boolean;
  /** The first press on Remove: the row asks for a second. */
  onConfirm: () => void;
}): VNode {
  const r = props.row;
  const act = (name: string): string => "act-" + r.id + ":" + name;
  return (
    <Focusable
      id={"row-" + r.id}
      group="rows"
      initial={props.initial}
      class={"ma-row" + (props.open ? " x" : "")}
      onSelect={() => {
        router.push("app", { id: r.id });
      }}
    >
      <div class="ma-main">
        <AppIcon id={r.id} name={r.name} size={92} />
        <div class="ma-t">
          <Label text={r.name} isolate />
          <div class="ma-l" data-trunc="1">
            {rowLine(r, props.quietStart, props.open)}
          </div>
        </div>
        <End row={r} />
      </div>
      {props.open ? (
        <div class="ma-acts">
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
              primary={!r.undoUntil}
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
        </div>
      ) : null}
    </Focusable>
  );
}

/**
 * A version inside a sentence: a date reads in the sentence's own words, any other version is held
 * left to right, so "1.2.0-beta.1" keeps its order in a right-to-left sentence.
 */
function inLine(version: string): string {
  const text = versionText(version);
  return text === version ? "\u202A" + version + "\u202C" : text;
}

/** The row's end: the progress while it installs, else the version it runs. */
function End(props: { row: BoardRow }): VNode {
  const r = props.row;
  if (r.status === "running") {
    // a step that reports no percent (signing, installing) runs the line instead of a stuck bar
    return r.percent === undefined ? (
      <RunLine width={180} class="ma-bar" />
    ) : (
      <span class="ma-bar">
        <b style={{ transform: "scaleX(" + String(r.percent / 100) + ")" }} />
      </span>
    );
  }
  if (r.status === "waiting") return <span class="ma-v" />;
  return (
    <span class="ma-v">
      {/* isolated: "1.2.0-beta" keeps its order in a right-to-left page, a date reads in the page's */}
      <bdi>
        <Label text={versionText(r.status === "updated" ? r.to : r.from)} />
      </bdi>
    </span>
  );
}

addCss(
  [
    // the row's plate reaches 28 px past the text on both sides. Focused, it is the one white
    // plate on screen with dark text, as a focused button is; a full-width row does not scale
    // (it would push its icon and its end off the lines the other rows keep), only its shadow
    // layer fades in
    ".ma-row{position:relative;margin:0 -28px;padding:13px 28px;border-radius:" +
      String(ev.radius.row) +
      "px}",
    ".ma-row:before{content:'';position:absolute;left:0;top:0;right:0;bottom:0;border-radius:" +
      String(ev.radius.row) +
      "px;box-shadow:" +
      ev.shadow.row +
      ";opacity:0;transition:" +
      move("opacity", ev.ms.focus) +
      "}",
    ".ma-row.x{background:" + ev.panel + "}",
    ".ma-row.f{background:" + ev.text + ";color:" + ev.ink + "}",
    ".ma-row.f .ma-t>.os-mq,.ma-row.f .ma-l,.ma-row.f .ma-v,.ma-row.f .nm b,.ma-row.f .nm span,.ma-row.f .be,.ma-row.f .be em{color:" +
      ev.ink +
      "}",
    ".ma-row.f .ma-l em{color:#a35a00}",
    ".ma-row.f .ma-bar{background:rgba(0,0,0,.12)}",
    ".ma-row.f .ma-bar b{background:" + ev.ink + "}",
    ".ma-row.f .ma-bar>i{background:" + ev.ink + "}",
    ".ma-row.f .ma-btn{color:" + ev.ink + "}",
    ".ma-row.f .ma-btn:after{background:rgba(0,0,0,.08)}",
    ".ma-row.f:before{opacity:1}",
    ".ma-main{position:relative;display:flex;align-items:center;height:92px}",
    ".ma-main .os-appicon{flex:none}",
    ".ma-t{flex:1;min-width:0;margin-left:32px}",
    ".ma-t>.os-mq{font-size:" +
      String(typeScale.head) +
      "px;font-weight:600;color:" +
      ev.text +
      "}",
    ".ma-l{margin-top:4px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".ma-l em{font-style:normal;color:" + ev.attention + "}",
    ".ma-l .os-sep{margin:0 12px}",
    ".ma-v{flex:none;max-width:320px;margin-left:32px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      "}",
    ".ma-bar{display:block;flex:none;margin-left:32px;width:180px;height:6px;border-radius:3px;overflow:hidden;background:" +
      ev.hair +
      "}",
    ".ma-bar b{display:block;height:6px;background:" +
      ev.text +
      ";transform-origin:0 0;transition:" +
      move("transform", ev.ms.scroll) +
      "}",
    // the actions start under the name, past the icon
    ".ma-acts{display:flex;align-items:center;margin:18px 0 6px 124px}",
    ".ma-acts>*+*{margin-left:16px}",
    ".ma-btn{height:64px;min-width:0;padding:0 30px;font-size:" +
      String(typeScale.secondary) +
      "px}"
  ].join("\n")
);
