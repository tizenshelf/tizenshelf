// SPDX-License-Identifier: GPL-3.0-only
// One My apps row: the icon, the name and one sentence that says where the app stands. A focused
// row shows its one action as a white button at its end (OK presses it) and "More" beside it.

import { versionParts } from "@tizenshelf/core/dist/labels";
import { dayText, versionWords } from "./entry-info";
import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { BoardRow } from "./board-model";
import { focus } from "./focus";
import { Focusable } from "./focusable";
import { addStrings, t } from "./i18n";
import { AppIcon, Label } from "./kit";
import { Mark } from "./mark";
import { RunLine } from "./loading";
import { addCss } from "./css";
import { ev, move, type as typeScale } from "./tokens";

addStrings({
  "myApps.line.installing": "Installing",
  "myApps.line.installingPct": "Installing, {n} %",
  "myApps.line.updating": "Updating to {to}",
  "myApps.line.updatingPct": "Updating to {to}, {n} %",
  "myApps.line.next": "Next in line.",
  "myApps.line.later": "Waiting in line.",
  "myApps.line.update": "Update ready: {from} to {to}.",
  "myApps.line.replace": "Update ready. It needs your OK.",
  "myApps.line.updated": "Updated at {time}.",
  "myApps.line.updatedAgo": "Updated.",
  "myApps.line.undo": "Undo until {date}.",
  "myApps.line.current": "Version {v}. Up to date.",
  "myApps.line.currentBuild": "{v}. Up to date.",
  "myApps.line.unlisted": "No longer in the catalog. It keeps working but gets no updates.",
  "myApps.line.pulled": "Withdrawn from the catalog. {reason}",
  "myApps.policy.auto": "Automatic",
  "myApps.policy.ask": "Ask me",
  "myApps.policy.manual": "Manual",
  "myApps.more": "More"
});

/** The id of the focused item, so a row stays open while its More button has focus. */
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

/** Still on its way: queued or running. */
export function inProgress(r: BoardRow): boolean {
  return r.status === "running" || r.status === "waiting";
}

/** The withdrawn version a job is not already replacing. */
function pulled(r: BoardRow): boolean {
  return r.withdrawn !== null && !inProgress(r);
}

/** The app's icon; the store's own mark for the store. */
export function RowIcon(props: { row: BoardRow }): VNode {
  return props.row.self ? (
    <Mark size={80} />
  ) : (
    <AppIcon id={props.row.id} name={props.row.name} size={80} />
  );
}

/** What OK on the row does: its white button. In progress, there is none (OK opens More). */
export type Primary = "update" | "open" | "remove" | null;
export function primaryOf(r: BoardRow): Primary {
  if (inProgress(r)) return null;
  if (pulled(r)) return r.canUpdate ? "update" : "remove";
  return r.canUpdate ? "update" : r.self ? null : "open";
}

/** A reason from the catalog, ended as a sentence. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : text + ".";
}

/** Where the app stands, in one sentence. */
export function rowLine(r: BoardRow): string {
  const pct = r.percent === undefined ? null : String(Math.round(r.percent));
  if (pulled(r)) return t("myApps.line.pulled", { reason: sentence(r.withdrawn ?? "") });
  if (r.status === "available" && r.replace) return t("myApps.line.replace");
  // found on the TV: which version it is, nobody knows
  if (!r.from && (r.status === "available" || r.status === "current")) return t("common.installed");
  switch (r.status) {
    case "running":
      if (r.removing === true) return t("app.step.remove");
      return r.to
        ? pct === null
          ? t("myApps.line.updating", { to: versionWords(r.to) })
          : t("myApps.line.updatingPct", { to: versionWords(r.to), n: pct })
        : pct === null
          ? t("myApps.line.installing")
          : t("myApps.line.installingPct", { n: pct });
    case "waiting":
      return t(r.timeKind === "next" ? "myApps.line.next" : "myApps.line.later");
    case "available":
      return t("myApps.line.update", { from: versionWords(r.from), to: versionWords(r.to) });
    case "updated": {
      // a time or a date that cannot be read is left out, not shown as "Invalid Date"
      const until =
        r.undoUntil === null || isNaN(Date.parse(r.undoUntil)) ? "" : dayText(r.undoUntil);
      return (
        (r.time ? t("myApps.line.updated", { time: r.time }) : t("myApps.line.updatedAgo")) +
        (until ? " " + t("myApps.line.undo", { date: until }) : "")
      );
    }
    case "unlisted":
      return t("myApps.line.unlisted");
    default:
      return t(
        versionParts(r.from).kind === "build" ? "myApps.line.currentBuild" : "myApps.line.current",
        {
          v: versionWords(r.from)
        }
      );
  }
}

const PRIMARY_LABEL: Record<string, string> = {
  update: "common.update",
  open: "common.open",
  remove: "common.remove"
};

export function BoardRowView(props: {
  row: BoardRow;
  initial: boolean;
  open: boolean;
  /** The row itself has focus (not its More button). */
  focused: boolean;
  /** OK on the row: its white button, or More when it has none (its page while it first installs). */
  onPrimary: (what: Primary) => void;
  onMore: () => void;
}): VNode {
  const r = props.row;
  const primary = primaryOf(r);
  const more = "act-" + r.id + ":more";
  // the white button is the row's while the row has focus; on More, More is
  const rowFocused = props.focused;
  return (
    <Focusable
      id={"row-" + r.id}
      group="rows"
      initial={props.initial}
      class={"os-row ma-row" + (props.open ? " x" : "")}
      onSelect={() => {
        if (primary) props.onPrimary(primary);
        else props.onMore();
      }}
    >
      <RowIcon row={r} />
      <div class="ma-t">
        <Label text={r.name} isolate />
        <div class={"ma-l" + (pulled(r) ? " warn" : "")} data-trunc="1">
          <bdi>{rowLine(r)}</bdi>
        </div>
      </div>
      {r.status === "running" ? <Progress row={r} /> : null}
      {props.open && !r.coming ? (
        <div class="ma-acts">
          {primary ? (
            <span class={"os-btn ma-btn" + (rowFocused ? " f" : "")}>
              <Label text={t(PRIMARY_LABEL[primary])} />
            </span>
          ) : null}
          <Focusable
            id={more}
            group="rows"
            class={"os-btn ma-btn" + (!primary && rowFocused ? " f" : "")}
            onSelect={props.onMore}
          >
            <Label text={t("myApps.more")} />
          </Focusable>
        </div>
      ) : null}
    </Focusable>
  );
}

/** The bar while it installs; a step that reports no percent runs the line instead of a stuck bar. */
function Progress(props: { row: BoardRow }): VNode {
  const r = props.row;
  return r.percent === undefined ? (
    <RunLine width={180} class="ma-bar" />
  ) : (
    <span class="ma-bar">
      <b style={{ transform: "scaleX(" + String(r.percent / 100) + ")" }} />
    </span>
  );
}

addCss(
  [
    // 132 px a row (the focused plate keeps 12 px clear of the next row's words); the plate reaches
    // 22 px past the text on both sides: the focused icon (80 px, grown 12 %) and its ring keep 12
    // px of the plate clear all round. A full-width row does not scale (it would push its icon and
    // its end off the lines the other rows keep)
    ".ma-row{position:relative;display:flex;align-items:center;min-height:132px;margin:0 -22px;padding:0 22px;border-radius:" +
      String(ev.radius.iconRow) +
      "px}",
    ".ma-row.x,.ma-row.f{background:" + ev.plate + "}",
    ".ma-row .os-appicon{flex:none}",
    ".ma-row.f .ma-t>.os-mq{font-weight:700}",
    ".ma-t{flex:1;min-width:0;margin-left:32px}",
    ".ma-t>.os-mq{font-size:" + String(typeScale.head) + "px;line-height:1.15;font-weight:600}",
    ".ma-l{margin-top:2px;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      ";white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".ma-row.x .ma-l{color:" + ev.mutedLit + "}",
    ".ma-bar{flex:none;margin-left:32px;width:180px;height:6px;border-radius:3px;overflow:hidden;background:" +
      ev.hair +
      "}",
    ".ma-bar b{display:block;height:6px;background:" +
      ev.text +
      ";transform-origin:0 0;transition:" +
      move("transform", ev.ms.scroll) +
      "}",
    ".ma-acts{display:flex;flex:none;align-items:center;margin-left:32px}",
    ".ma-acts>*+*{margin-left:16px}",
    ".ma-btn{height:72px;min-width:0;padding:0 36px}"
  ].join("\n")
);
