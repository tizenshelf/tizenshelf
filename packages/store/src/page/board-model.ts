// SPDX-License-Identifier: GPL-3.0-only
// The My apps board as plain data: which rows, in which order, with which time, versions and status.
// Pure functions over the /state snapshot and the live queue steps, so they are tested without a DOM.

import { letters } from "@tizenshelf/core/dist/letter-tile";
import type { AppView, Policy, StoreState } from "./api";
import { communityOf, entries, previewsOf, two } from "./entry-info";
import { liveJob, type LiveJob } from "./state";
import type { TestEntry } from "./testing-model";

export type Filter = "all" | "updates" | "installing";
export type Status =
  "running" | "waiting" | "updated" | "available" | "lost" | "current" | "unlisted";
export type TimeKind = "now" | "next" | "later" | "time" | "none";

export interface BoardRow {
  id: string;
  name: string;
  /** Of an app that is only tried: what its tile is drawn from. */
  tile?: TestEntry["tile"];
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
  /** Its running or waiting job. */
  job?: LiveJob;
  /** The running job takes the app off the TV. */
  removing?: boolean;
  /** The date the kept older package is deleted, while Undo update is possible. */
  undoUntil: string | null;
  /** A later version is there, which needs a newer TV. */
  needsNewerTv?: boolean;
  /** The version of the update that the person undid: More has it. */
  undone?: string;
  canUpdate: boolean;
  /** Its update removes the app first: the app's page asks. */
  replace?: boolean;
  /** Why the catalog withdrew the version the TV runs, or null. */
  withdrawn: string | null;
  /** Its first install, on its way: nothing to set or open yet, only its page. */
  coming?: boolean;
  /** The store itself: its own name and mark, and nothing to open (it is open). */
  self: boolean;
}

/** The store's own catalog id (the service's STORE_ENTRY_ID). */
export const SELF_ID = "tizenshelf";

function clock(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : two(d.getHours()) + ":" + two(d.getMinutes());
}

const RANK: Record<Status, number> = {
  running: 0,
  waiting: 1,
  updated: 2,
  available: 3,
  lost: 4,
  current: 5,
  unlisted: 6
};

function rowStatus(app: AppView, isRunning: boolean, isQueued: boolean, lost: boolean): Status {
  if (isRunning) return "running";
  if (isQueued) return "waiting";
  if (lost) return "lost";
  if (app.previous) return "updated";
  if (app.updateVersion !== null) return "available";
  if (app.unlisted === true) return "unlisted";
  return "current";
}

/** The versions the row shows: the one running, and the one coming or the one it came from. */
function rowVersions(app: AppView, status: Status): { from: string; to: string } {
  if (status === "updated" && app.previous) return { from: app.previous.version, to: app.version };
  if (status === "running" || status === "waiting" || status === "available") {
    return { from: app.version, to: app.next ? app.next.version : (app.updateVersion ?? "") };
  }
  return { from: app.version, to: "" };
}

function rowTime(status: Status, queued: string[], id: string): TimeKind {
  if (status === "running") return "now";
  if (status === "waiting") return queued.indexOf(id) === 0 ? "next" : "later";
  if (status === "updated") return "time";
  return "none";
}

/** An app from a computer; one that is only tried has the name it had where it was tried. */
const isBuild = (app: AppView): boolean => app.entryId.startsWith("dev-");

function rowName(app: AppView, known: { name: string } | undefined): string {
  if (app.entryId === SELF_ID) return "TizenShelf";
  return (isBuild(app) ? "DEV " : "") + (known ? known.name : (app.name ?? app.entryId));
}

/** What the rows share: the catalog's names, the live steps and the queue's order. */
interface BoardFacts {
  state: StoreState;
  jobs: Record<string, LiveJob>;
  names: Record<string, { name: string; category: string }>;
  queued: string[];
  running: string[];
}

function triedTile(app: AppView, name: string): BoardRow["tile"] {
  if (!app.dev || isBuild(app)) return undefined;
  return { seed: app.trial?.id ?? app.entryId, letters: letters(name) };
}

function boardRow(facts: BoardFacts, app: AppView): BoardRow {
  const live = facts.jobs[app.entryId] as LiveJob | undefined;
  // (a job the service only queued has a live step too; an install without a job is one the TV
  // took, and that the service has not confirmed since it started anew)
  const isQueued =
    facts.queued.includes(app.entryId) && (live === undefined || live.step === "queued");
  const lost = facts.state.lost?.includes(app) === true;
  const isRunning =
    !isQueued &&
    (live !== undefined ||
      facts.running.includes(app.entryId) ||
      (app.status === "installing" && !lost));
  const job = facts.state.queue.find((j) => j.entryId === app.entryId);
  const status = rowStatus(app, isRunning, isQueued, lost);
  const versions = rowVersions(app, status);
  const known = facts.names[app.entryId] as { name: string; category: string } | undefined;
  const timeKind = rowTime(status, facts.queued, app.entryId);
  const name = rowName(app, known);
  return {
    id: app.entryId,
    name: name,
    tile: triedTile(app, name),
    category: known ? known.category : "tools",
    packageId: app.packageId,
    timeKind: timeKind,
    time: timeKind === "time" ? clock(app.installedAt) : "",
    from: versions.from,
    to: versions.to,
    policy: app.policy,
    status: status,
    removing: isRunning && (live ? live.kind : job?.kind) === "remove",
    job: isRunning
      ? (live ??
        liveJob(
          app.entryId,
          job
            ? { ...job, step: job.step ?? "ready" }
            : { kind: app.version ? "update" : "install", step: "install" }
        ))
      : undefined,
    undoUntil: app.previous ? app.previous.expires : null,
    needsNewerTv: app.needsNewerTv === true,
    undone: status === "current" ? app.undone : undefined,
    canUpdate: app.updateVersion !== null && !isRunning && !isQueued && !lost,
    replace: app.otherKey,
    withdrawn: lost ? null : (app.withdrawn ?? null),
    coming: app.packageId === "",
    self: app.entryId === SELF_ID
  };
}

/** Apps on their way to the TV for the first time: the service keeps no record of them yet. */
function comingApps(state: StoreState): AppView[] {
  const known = state.apps.concat(state.lost ?? []);
  return state.queue
    .filter((job) => job.kind === "install" && !known.some((app) => app.entryId === job.entryId))
    .map((job) => ({
      entryId: job.entryId,
      packageId: "",
      version: "",
      counter: 0,
      status: "installing",
      policy: "ask",
      installedAt: "",
      updateVersion: null
    }));
}

export function inFilter(filter: Filter, r: BoardRow): boolean {
  const coming = r.status === "running" || r.status === "waiting";
  // (an update on its way is one still: its row and the count stay as it starts)
  if (filter === "updates") return r.status === "available" || (coming && r.to !== "");
  if (filter === "installing") return coming;
  return true;
}

export function boardRows(
  state: StoreState,
  jobs: Record<string, LiveJob>,
  filter: Filter = "all"
): BoardRow[] {
  const names: Record<string, { name: string; category: string }> = {};
  entries(state)
    .concat(communityOf(state), previewsOf(state))
    .forEach((e) => {
      names[e.id] = { name: e.name, category: e.category };
    });
  const facts: BoardFacts = {
    state: state,
    jobs: jobs,
    names: names,
    queued: state.queue.filter((j) => j.state === "queued").map((j) => j.entryId),
    running: state.queue.filter((j) => j.state === "running").map((j) => j.entryId)
  };
  return state.apps
    .concat(state.lost ?? [], comingApps(state))
    .map((app) => boardRow(facts, app))
    .filter((r) => inFilter(filter, r))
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
