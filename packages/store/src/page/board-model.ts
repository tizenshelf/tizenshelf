// SPDX-License-Identifier: GPL-3.0-only
// The My apps board as plain data: which rows, in which order, with which time, versions and status.
// Pure functions over the /state snapshot and the live queue steps, so they are tested without a DOM.

import type { AppView, Policy, StoreState } from "./api";
import type { LiveJob } from "./state";

export type Filter = "all" | "updates" | "installing";
export type Status = "running" | "waiting" | "updated" | "available" | "current" | "unlisted";
export type TimeKind = "now" | "next" | "later" | "time" | "none";

export interface BoardRow {
  id: string;
  name: string;
  category: string;
  packageId: string;
  timeKind: TimeKind;
  /** Local "HH:MM" when `timeKind` is "time". */
  time: string;
  from: string;
  /** Empty when the app has nothing newer. */
  to: string;
  policy: Policy;
  status: Status;
  percent?: number;
  /** The running job takes the app off the TV. */
  removing?: boolean;
  /** The date the kept older package is deleted, while Undo update is possible. */
  undoUntil: string | null;
  canUpdate: boolean;
  /** Why the catalog withdrew the version the TV runs, or null. */
  withdrawn: string | null;
  /** The store itself: its own name and mark, and nothing to open (it is open). */
  self: boolean;
}

/** The store's own catalog id (the service's STORE_ENTRY_ID). */
export const SELF_ID = "tizenshelf";

/** Two digits, without a branch on the value (ES5: no padStart). */
export function two(n: number): string {
  return ("0" + String(n)).slice(-2);
}
export function clock(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : two(d.getHours()) + ":" + two(d.getMinutes());
}

const RANK: Record<Status, number> = {
  running: 0,
  waiting: 1,
  updated: 2,
  available: 3,
  current: 4,
  unlisted: 5
};

export function boardRows(
  state: StoreState,
  jobs: Record<string, LiveJob>,
  filter: Filter = "all"
): BoardRow[] {
  const names: Record<string, { name: string; category: string }> = {};
  (state.catalog ? state.catalog.entries : []).forEach((e) => {
    names[e.id] = { name: e.name, category: e.category };
  });
  const queued = state.queue.filter((j) => j.state === "queued").map((j) => j.entryId);
  const running = state.queue.filter((j) => j.state === "running").map((j) => j.entryId);
  const rows = state.apps.map((app: AppView): BoardRow => {
    const live = jobs[app.entryId] as LiveJob | undefined;
    const isRunning = live !== undefined || running.includes(app.entryId);
    const isQueued = !isRunning && (queued.includes(app.entryId) || app.status === "installing");
    const job = state.queue.find((j) => j.entryId === app.entryId);
    const percent = live ? live.percent : job ? job.percent : undefined;
    const removing = isRunning && (live ? live.kind : job?.kind) === "remove";
    const target = app.next ? app.next.version : (app.updateVersion ?? "");
    let status: Status = "current";
    let from = app.version;
    let to = "";
    if (isRunning) status = "running";
    else if (isQueued) status = "waiting";
    else if (app.previous) status = "updated";
    else if (app.updateVersion !== null) status = "available";
    else if (app.unlisted === true) status = "unlisted";
    if (status === "running" || status === "waiting" || status === "available") to = target;
    if (status === "updated" && app.previous) {
      from = app.previous.version;
      to = app.version;
    }
    const known = names[app.entryId] as { name: string; category: string } | undefined;
    let timeKind: TimeKind = "none";
    if (status === "running") timeKind = "now";
    else if (status === "waiting") timeKind = queued.indexOf(app.entryId) === 0 ? "next" : "later";
    else if (status === "updated") timeKind = "time";
    return {
      id: app.entryId,
      name:
        app.entryId === SELF_ID
          ? "TizenShelf"
          : (app.dev === true ? "DEV " : "") + (known ? known.name : (app.name ?? app.entryId)),
      category: known ? known.category : "tools",
      packageId: app.packageId,
      timeKind: timeKind,
      time: timeKind === "time" ? clock(app.installedAt) : "",
      from: from,
      to: to,
      policy: app.policy,
      status: status,
      removing: removing,
      percent: percent,
      undoUntil: app.previous ? app.previous.expires : null,
      canUpdate: app.updateVersion !== null && !isRunning && !isQueued,
      withdrawn: app.withdrawn ?? null,
      self: app.entryId === SELF_ID
    };
  });
  const kept = rows.filter((r) =>
    filter === "updates"
      ? r.status === "available" || r.status === "updated"
      : filter === "installing"
        ? r.status === "running" || r.status === "waiting"
        : true
  );
  return kept
    .map((r, i) => ({ r: r, i: i }))
    .sort((a, b) => RANK[a.r.status] - RANK[b.r.status] || a.i - b.i)
    .map((x) => x.r);
}

/** Row counts for the tabs. */
export function boardCounts(
  state: StoreState,
  jobs: Record<string, LiveJob>
): Record<Filter, number> {
  return {
    all: boardRows(state, jobs, "all").length,
    updates: boardRows(state, jobs, "updates").length,
    installing: boardRows(state, jobs, "installing").length
  };
}
