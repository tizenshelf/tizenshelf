// SPDX-License-Identifier: GPL-3.0-only
// What the place "Testing" shows, worked out from the service's answer: the apps that wait, those on
// the TV and those from a computer; what the check found, in the order of its weight; which app is
// next. Nothing here draws. Names, summaries and reasons are a stranger's words: plain text, always.

import type { CatalogEntry, Category } from "@tizenshelf/core/dist/catalog";
import type { AppView, StoreState, TestingState, WaitingCard } from "./state-types";

export type WaitingApp = TestingState["rows"][number];
export type Choice = "new" | "all" | "fine" | "here" | "pc";

/** What an app's tile is drawn from (art.tsx): letters on the colours of `seed`, the app's own id. */
export type TestEntry = CatalogEntry & { preview: true; tile: { seed: string; letters: string } };

export interface TestApp {
  /** The id its job and its record have: "try_<pull>", "dev-<id>", or the store's own. */
  id: string;
  name: string;
  summary: string;
  maker: string;
  entry: TestEntry;
  /** Its line in the list, while it waits. */
  row: WaitingApp | null;
  /** Its record, while it is on the TV. */
  app: AppView | null;
  /** The list has another build than the one on the TV. */
  update: boolean;
  /** It came since the last visit. */
  fresh: boolean;
  /** The check found nothing to look at. */
  fine: boolean;
  /** When it moved to the store (ISO). */
  adopted?: string;
  /** Why it cannot become the store's app of its id (TestingState). */
  apart?: "maker" | "name";
}

/** Its pull request was approved, and the catalog's app of its id is this one, or will be. */
export const isApproved = (a: TestApp): boolean =>
  a.adopted !== undefined || (a.app?.trial?.answer?.what === "approved" && a.apart !== "maker");

/** Two letters: "TL", "Ko". Four of the apps that wait begin with a T. */
export function letters(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s\-_.,:;!?/\\|()[\]{}+&'"\u2019]+/)
    .filter((w) => w !== "");
  // (a letter outside the first plane is two characters)
  const first = (w: string): string =>
    /^[\ud800-\udbff][\udc00-\udfff]/.test(w) ? w.slice(0, 2) : w.charAt(0);
  if (words.length > 1) return first(words[0]).toUpperCase() + first(words[1]).toUpperCase();
  const one = first(words[0] ?? "?");
  return one.toUpperCase() + first((words[0] ?? "").slice(one.length));
}

/** A name in a button: 16 characters. */
export const shortName = (name: string): string =>
  name.length > 16 ? name.slice(0, 15).trim() + "…" : name;

/** An entry for the tile and for Search: the list has only what a tile and a page say. */
function tileEntry(
  id: string,
  seed: string,
  name: string,
  category: string,
  summary = "",
  maker = ""
): TestEntry {
  return {
    id: id,
    name: name,
    summary: summary,
    category: category as Category,
    kind: "wgt",
    source: { type: "npm", package: "", version: "", maintainers: [] },
    artifact: { url: "", sha256: "", size: 0 },
    author: { name: maker, confirmed: false },
    badge: "community",
    privileges: [],
    hosts: [],
    minTizen: "",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "" },
    preview: true,
    tile: { seed: seed, letters: letters(name) }
  };
}

/** An app from a computer that comes for the first time: its job is all there is of it. */
export function arriving(id: string): TestApp {
  const name = id.replace(/^dev-(wgt-)?/, "");
  return {
    id: id,
    name: name,
    summary: "",
    maker: "",
    entry: tileEntry(id, name, name, "tools"),
    row: null,
    app: null,
    update: false,
    fresh: false,
    fine: false
  };
}

/** "build(catalog): add skmate-iptv" names the app, as nothing else does without the list. */
const fromTitle = (title: string): string =>
  title.replace(/^[a-z]+(\([^)]*\))?:\s*/i, "").replace(/^(add|update)\s+(?=\S)/i, "") || title;

/** The highest pull request number that the person has seen; null before the first visit. */
export type Seen = number | null;
const WEEK_MS = 7 * 86400000;
const isFresh = (row: WaitingApp, seen: Seen, now: number): boolean =>
  seen === null ? now - Date.parse(row.opened) < WEEK_MS : row.pull > seen;

export interface Lists {
  waiting: TestApp[];
  here: TestApp[];
  /** From a computer. */
  mine: TestApp[];
}

/** Tried apps that the store took over, by its own id, and when. */
export type Adopted = Record<string, string>;

export function listsOf(
  state: StoreState,
  testing: TestingState | null,
  seen: Seen,
  adopted: Adopted,
  now: number
): Lists {
  const appOf = (id: string): AppView | null =>
    state.apps.find((a) => a.entryId === id && a.status === "installed") ?? null;
  const updates = (id: string): boolean =>
    testing?.apps.some((a) => a.entryId === id && a.update) === true;
  const waiting = (testing?.rows ?? []).map((row): TestApp => {
    const name = row.app?.name ?? fromTitle(row.title);
    const summary = row.app && row.app.summary !== name ? row.app.summary : "";
    const maker = row.app?.author ?? row.author;
    const seed = row.app?.id ?? name;
    return {
      id: row.entryId,
      name: name,
      summary: summary,
      maker: maker,
      entry: tileEntry(row.entryId, seed, name, row.app?.category ?? "tools", summary, maker),
      row: row,
      app: appOf(row.entryId),
      update: updates(row.entryId),
      fresh: isFresh(row, seen, now),
      fine: isFine(row)
    };
  });
  const known = (id: string): TestApp | undefined => waiting.find((a) => a.id === id);
  const onTv = state.apps.filter((a) => a.status === "installed");
  const own = (a: AppView, computer: boolean): TestApp => {
    const preview = state.previews?.find((e) => e.id === a.entryId);
    const listed = state.catalog?.entries.find((e) => e.id === a.entryId);
    const name = a.name ?? preview?.name ?? listed?.name ?? a.entryId;
    const seed = a.trial?.id ?? a.entryId.replace(/^dev-(wgt-)?/, "");
    const summary = computer ? a.packageId : ((preview ?? listed)?.summary ?? "");
    const maker = computer ? "" : ((preview ?? listed)?.author.name ?? a.trial?.author ?? "");
    return {
      id: a.entryId,
      name: name,
      summary: summary,
      maker: maker,
      entry: tileEntry(a.entryId, seed, name, "tools", summary, maker),
      row: null,
      app: a,
      update: false,
      fresh: false,
      fine: false,
      adopted: a.dev ? undefined : adopted[a.entryId],
      apart: testing?.apps.find((b) => b.entryId === a.entryId)?.apart
    };
  };
  const newest = (a: TestApp, b: TestApp): number =>
    (b.app?.installedAt ?? "") > (a.app?.installedAt ?? "") ? 1 : -1;
  const isTrial = (a: AppView): boolean =>
    a.dev === true && (a.trial !== undefined || a.entryId.startsWith("try_"));
  return {
    waiting: waiting,
    here: onTv
      .filter((a) => isTrial(a) || (!a.dev && a.entryId in adopted))
      .map((a) => known(a.entryId) ?? own(a, false))
      .sort(newest),
    mine: onTv
      .filter((a) => a.dev === true && !isTrial(a))
      .map((a) => own(a, true))
      .sort(newest)
  };
}

export const appsOf = (lists: Lists, choice: Choice): TestApp[] =>
  choice === "here"
    ? lists.here
    : choice === "pc"
      ? lists.mine
      : lists.waiting.filter((a) =>
          choice === "new" ? a.fresh : choice === "fine" ? a.fine : true
        );

/** What Search finds of Testing: each app once, without those that are the store's own by now. */
export const searchable = (lists: Lists): TestApp[] =>
  lists.waiting.concat(
    lists.here.filter((a) => a.row === null && a.adopted === undefined),
    lists.mine
  );

/** The choices in the row: one that would be empty, or that nobody can answer, is not there. */
export function choicesOf(lists: Lists, testing: TestingState | null): Choice[] {
  const named = testing?.list.state === "names";
  return (["new", "all", "fine", "here", "pc"] as Choice[]).filter((c) =>
    c === "pc" || c === "here"
      ? true
      : c === "all"
        ? lists.waiting.length > 0
        : !named && appsOf(lists, c).length > 0
  );
}

/** The app after `id` in `list` that can be tried and is not on the TV; from the start at its end. */
export function nextOf(list: TestApp[], id: string): TestApp | null {
  const at = list.findIndex((a) => a.id === id);
  const order = list.slice(at + 1).concat(list.slice(0, Math.max(0, at)));
  return order.find((a) => a.row !== null && !a.row.refused && !a.app) ?? null;
}

// ---- what the check found ----

export interface Finding {
  /** Its words are "find.<key>". */
  key: string;
  n?: number;
}
const HOSTS = /whose domains observedHosts does not list: (.+)\.$/;
/** The hosts that the test saw and the entry does not name; empty when the sentence was cut. */
export function unnamedHosts(card: WaitingCard): string[] {
  for (const reason of card.reasons) {
    const m = HOSTS.exec(reason);
    if (m) return m[1].split(", ");
  }
  return [];
}
const WORDED =
  /whose domains observedHosts|cpu-hog|YARA matched|crash at|remote-script at|undeclared-host at|home-network|could not be asked|did not happen/;
const KINDS = [
  "sdbd",
  "remote-script",
  "child-process",
  "background-start",
  "server",
  "loopback",
  "shared-folder",
  "obfuscation",
  "new-function",
  "eval",
  "dynamic-code",
  "dynamic-require",
  "binary-data",
  // a live connection is not worth a line
  "websocket"
];

/** What a person should look at, the weightiest first. Nothing the check said is left out. */
export function findingsOf(card: WaitingCard): Finding[] {
  const kinds = card.kinds ?? {};
  const seen = card.emulatorKinds ?? {};
  const has = (kind: string): boolean => (kinds[kind] ?? 0) > 0 || (seen[kind] ?? 0) > 0;
  const says = (what: RegExp): boolean => card.reasons.some((r) => what.test(r));
  const hosts = unnamedHosts(card).length;
  const strange =
    card.reasons.some((r) => !WORDED.test(r)) ||
    Object.keys(kinds).some((k) => kinds[k] > 0 && !KINDS.includes(k)) ||
    Object.keys(seen).some(
      (k) =>
        seen[k] > 0 &&
        !KINDS.concat("undeclared-host", "cpu-hog", "crash", "home-network").includes(k)
    ) ||
    (card.kinds === null && card.findings > 0) ||
    card.osv !== "clean" ||
    (card.virustotal?.suspicious ?? 0) > 0;
  const all: [boolean, string][] = [
    [card.yara === "new match" || says(/YARA matched/), "yara"],
    [has("crash") || says(/crash at/), "crash"],
    [has("sdbd"), "sdbd"],
    [has("remote-script") || says(/remote-script/), "remote"],
    [has("child-process"), "child"],
    [has("background-start"), "boot"],
    [has("server"), "server"],
    [has("loopback"), "local"],
    [has("shared-folder"), "shared"],
    [hosts > 0, "hosts"],
    [hosts === 0 && (has("undeclared-host") || says(/undeclared-host|observedHosts/)), "unnamed"],
    [has("home-network") || says(/home-network/), "home"],
    [says(/could not be asked/), "source"],
    [has("cpu-hog") || says(/cpu-hog/), "cpu"],
    [card.emulator === "did not run" || says(/did not happen/), "norun"],
    [has("obfuscation"), "unread"],
    [["new-function", "eval", "dynamic-code", "dynamic-require"].some(has), "makes"],
    [has("binary-data"), "files"],
    [strange, "other"]
  ];
  return all
    .filter(([on]) => on)
    .map(([, key]) => (key === "hosts" ? { key: key, n: hosts } : { key: key }));
}

/** Rare and weighty, about one app in six: only these are amber. */
export const isGrave = (card: WaitingCard): boolean =>
  findingsOf(card).some((f) =>
    ["yara", "crash", "sdbd", "remote", "child", "shared", "cpu", "norun"].includes(f.key)
  );

/** The check ended and has nothing to look at. */
const isFine = (row: WaitingApp): boolean =>
  !!row.card && !row.refused && findingsOf(row.card).length === 0;
