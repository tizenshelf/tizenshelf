// SPDX-License-Identifier: GPL-3.0-only
// One My apps row: the icon, the name and one sentence that says where the app stands. A focused
// row shows its one action as a white button at its end (OK presses it) and "More" beside it. While
// its job runs, the icon fills with the download and a thin bar runs under the words.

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
import { Bar, Cover, jobShare, stepWords, usePace } from "./app-progress";
import { addCss, tallLine } from "./css";
import { Icon } from "./icons";
import { ev, type as typeScale } from "./tokens";

/** A row's height, its icon and its bar. */
export const ROW = 144;
const ICON = 96;
const BAR = 900;

addStrings({
  "myApps.line.next": "Next in line.",
  "myApps.line.later": "Waiting in line.",
  "myApps.line.update": "Update ready: {from} to {to}.",
  "myApps.line.replace": "Update ready. It needs your OK.",
  "myApps.line.updated": "Updated at {time}.",
  "myApps.line.updatedAgo": "Updated.",
  "myApps.line.updatedNow": "Updated now.",
  "myApps.line.undo": "Undo until {date}.",
  "myApps.line.current": "Version {v}. Up to date.",
  "myApps.line.undone": "Version {v}. Update undone.",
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
export function RowIcon(props: { row: BoardRow; size: number }): VNode {
  return props.row.self ? (
    <Mark size={props.size} />
  ) : (
    <AppIcon id={props.row.id} name={props.row.name} size={props.size} tile={props.row.tile} />
  );
}

/** What OK on the row does: its white button. In progress, there is none (OK opens More). */
export type Primary = "install" | "update" | "open" | "remove" | null;
export function primaryOf(r: BoardRow): Primary {
  if (inProgress(r)) return null;
  if (r.status === "lost") return "install";
  if (pulled(r)) return r.canUpdate ? "update" : "remove";
  return r.canUpdate ? "update" : r.self ? null : "open";
}

/** A reason from the catalog, ended as a sentence. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : text + ".";
}

/** Where the app stands, in one sentence; `now`: its update ended while the person looks. */
export function rowLine(r: BoardRow, now = false): string {
  if (pulled(r)) return t("myApps.line.pulled", { reason: sentence(r.withdrawn ?? "") });
  if (r.status === "available" && r.replace) return t("myApps.line.replace");
  // found on the TV: which version it is, nobody knows
  if (!r.from && (r.status === "available" || r.status === "current")) return t("common.installed");
  switch (r.status) {
    case "running":
      return stepWords(r.job);
    case "waiting":
      return t(r.timeKind === "next" ? "myApps.line.next" : "myApps.line.later");
    case "available":
      return t("myApps.line.update", { from: versionWords(r.from), to: versionWords(r.to) });
    case "updated": {
      // a time or a date that cannot be read is left out, not shown as "Invalid Date"
      const until =
        r.undoUntil === null || isNaN(Date.parse(r.undoUntil)) ? "" : dayText(r.undoUntil);
      return (
        (now
          ? t("myApps.line.updatedNow")
          : r.time
            ? t("myApps.line.updated", { time: r.time })
            : t("myApps.line.updatedAgo")) +
        (until ? " " + t("myApps.line.undo", { date: until }) : "")
      );
    }
    case "lost":
      return t("fail.title");
    case "unlisted":
      return t("myApps.line.unlisted");
    default:
      if (r.needsNewerTv) return t("refuse.newest");
      if (r.undone) return t("myApps.line.undone", { v: versionWords(r.from) });
      return t(
        versionParts(r.from).kind === "build" ? "myApps.line.currentBuild" : "myApps.line.current",
        {
          v: versionWords(r.from)
        }
      );
  }
}

const PRIMARY_LABEL: Record<string, string> = {
  install: "common.install",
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
  /** Its update ended while the person looks. */
  now: boolean;
  /** OK on the row: its white button, or More when it has none (its page while it first installs). */
  onPrimary: (what: Primary) => void;
  onMore: () => void;
}): VNode {
  const r = props.row;
  const primary = primaryOf(r);
  const more = "act-" + r.id + ":more";
  // the white button is the row's while the row has focus; on More, More is
  const rowFocused = props.focused;
  const running = r.status === "running";
  const share = running ? jobShare(r.job) : null;
  const ms = usePace(share);
  return (
    <Focusable
      id={"row-" + r.id}
      group="rows"
      initial={props.initial}
      class={"ma-row" + (props.open ? " x" : "")}
      onSelect={() => {
        if (primary) props.onPrimary(primary);
        else props.onMore();
      }}
    >
      <div class="ma-ic">
        <RowIcon row={r} size={ICON} />
        {share !== null && r.removing !== true ? (
          <Cover share={share} size={ICON} radius={Math.round(ICON * 0.22)} ms={ms} />
        ) : null}
      </div>
      <div class="ma-t">
        <Label text={r.name} isolate />
        <div
          class={"ma-l" + (pulled(r) || r.status === "lost" ? " warn" : running ? " run" : "")}
          data-trunc="1"
        >
          {props.now ? <Icon name="check" size={24} /> : null}
          <bdi>{rowLine(r, props.now)}</bdi>
          {running && r.to && r.removing !== true ? (
            <span>
              <i class="os-sep" />
              <bdi>{versionWords(r.to)}</bdi>
            </span>
          ) : null}
          {share !== null && r.job?.step === "download" ? (
            <em>{String(Math.round(share * 100)) + " %"}</em>
          ) : null}
        </div>
      </div>
      {running ? (
        <div class="ma-bar">
          <Bar share={share} ms={ms} width={BAR} />
        </div>
      ) : null}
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

addCss(
  [
    // 144 px a row. The focus is one plate behind the rows (board-view.tsx), 24 px past the text on
    // both sides; a row itself has no fill, and its icon stays as it is
    ".ma-row{position:relative;display:flex;align-items:center;height:" +
      String(ROW) +
      "px;margin:0 -24px;padding:0 24px}",
    ".ma-ic{position:relative;flex:none;width:" +
      String(ICON) +
      "px;height:" +
      String(ICON) +
      "px}",
    ".ma-t{flex:1;min-width:0;margin-left:36px}",
    ".ma-t>.os-mq{font-size:" + String(typeScale.head) + "px;line-height:1.15;font-weight:600}",
    ".ma-l{display:flex;align-items:center;margin-top:3px;line-height:1.3;font-size:" +
      String(typeScale.secondary) +
      "px;color:" +
      ev.muted +
      ";white-space:nowrap}",
    ".ma-l>bdi{min-width:0;overflow:hidden;text-overflow:ellipsis;" + tallLine() + "}",
    ".ma-l>span,.ma-l>svg{flex:none}.ma-l>svg{margin-right:10px}",
    ".ma-row.x .ma-l{color:" + ev.mutedLit + "}",
    ".ma-bar{position:absolute;left:156px;top:118px;width:" + String(BAR) + "px}",
    // (larger text moves up, off the bar)
    ".ma-l.run{max-width:" + String(BAR) + "px;margin-bottom:calc(2em - 48px)}",
    ".ma-l em{flex:none;margin-left:auto;padding-left:24px;font-style:normal;font-weight:600;color:" +
      ev.text +
      "}",
    ".ma-acts{display:flex;flex:none;align-items:center;margin-left:32px}",
    ".ma-acts>*+*{margin-left:16px}",
    ".ma-btn{height:72px;min-width:166px;padding:0 36px}"
  ].join("\n")
);
