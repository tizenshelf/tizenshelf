// SPDX-License-Identifier: GPL-3.0-only
// What Testing says beside the large tile: the words of what is shown, and the line of what the
// check found (or how an app that is tried stands).

import { sizeText } from "./entry-info";
import type { StatusPart } from "./home-hero";
import { t } from "./i18n";
import type { ComputerAsk, TestingState } from "./state-types";
import { findingsOf, isApproved, type Choice, type Lists, type TestApp } from "./testing-model";
import { findingText, triedText, verdictOf, whenText } from "./testing-words";

/** The computer that may put apps here, and whether it does so now (its lines come in). */
export function computerOf(testing: TestingState | null): { name: string; here: boolean } {
  const known = testing?.computer.known ?? [];
  const last = testing?.log.slice(-1)[0];
  return {
    name: known.length ? known[0].name : "",
    here: known.length > 0 && last !== undefined && Date.now() - Date.parse(last.at) < 10 * 60000
  };
}
const quoted = (name: string): string => "\u2068" + name + "\u2069";

export interface Lines {
  head: StatusPart | null;
  parts: StatusPart[];
}

function buildLines(testing: TestingState | null): Lines {
  const pc = computerOf(testing);
  const words = pc.here ? "pc.connected" : "pc.known";
  return {
    head: pc.name ? { icon: "computer", text: t(words, { name: quoted(pc.name) }) } : null,
    parts: [{ text: t("pc.save") }]
  };
}

function triedHead(app: TestApp): StatusPart {
  if (app.update)
    return {
      text: t("testing.newBuild") + ": \u202a" + (app.row?.app?.version ?? "") + "\u202c"
    };
  const answer = app.app?.trial?.answer;
  if (isApproved(app)) return { icon: "check", tone: "ok", text: t("testing.inStore") };
  return { text: t(answer?.what === "closed" ? "testing.refused" : "testing.here") };
}

function triedParts(app: TestApp, installedAt: string): StatusPart[] {
  const size = app.row?.app?.size;
  const answered = app.adopted !== undefined || app.app?.trial?.answer !== undefined;
  return [{ text: triedText(installedAt) } as StatusPart].concat(
    size ? { text: sizeText(size) } : [],
    answered ? [] : { text: t("testing.notYet") }
  );
}

/** What the frame says of the app beside its tile, over the choices. */
export function linesOf(app: TestApp, testing: TestingState | null): Lines {
  if (app.id.startsWith("dev-")) return buildLines(testing);
  const list = testing?.list;
  if (list?.state === "offline")
    return {
      head: { icon: "warn", tone: "w", text: t("testing.offline") },
      parts: [{ text: t("testing.offlineText") }]
    };
  const old: StatusPart[] =
    list?.state === "old" && list.made
      ? [{ icon: "warn", tone: "w", text: t("testing.old", { time: whenText(list.made) }) }]
      : [];
  const or = (parts: StatusPart[]): StatusPart[] => (old.length ? old : parts);
  if (app.app) return { head: triedHead(app), parts: or(triedParts(app, app.app.installedAt)) };
  const row = app.row;
  if (!row) return { head: null, parts: old };
  if (!row.card && !row.refused)
    return {
      head: { text: t("testing.pull", { n: row.pull }) },
      parts: [{ text: t("testing.names") }]
    };
  const found = row.card && !row.refused ? findingsOf(row.card) : [];
  return {
    head: verdictOf(row),
    parts: or(found.slice(0, 3).map((f) => ({ text: findingText(f) })))
  };
}

export interface Words {
  name: string;
  summary: string;
  maker?: string;
  small?: boolean;
  /** A question about an app: two lines, so that a long name does not push out what is asked. */
  asks?: boolean;
}

/** What stands there while the place is about a computer: how to begin, or its question. */
export function computerWords(ask: ComputerAsk | null, allowed: boolean, ended: boolean): Words {
  if (ask)
    return {
      name: t("pc.ask"),
      summary: t("pc.askText", { name: quoted(ask.name) }),
      small: true
    };
  if (allowed) return { name: t("pc.title"), summary: t("pc.allowed") };
  if (ended) return { name: t("pc.ended"), summary: t("pc.endedText"), small: true };
  return { name: t("pc.title"), summary: t("pc.text") };
}

/** The question before all that is tried goes. */
export function removeAllWords(apps: TestApp[]): Words {
  const stored = apps.find((a) => a.adopted !== undefined);
  return {
    name: t("testing.removeAllAsk", { n: String(apps.length) }),
    summary:
      t("testing.removeAllText") +
      (stored ? " " + t("testing.removeAllStore", { name: quoted(stored.name) }) : "")
  };
}

/** The question before one app goes. */
export function removeWords(app: TestApp): Words {
  return {
    name: t("myApps.removeAsk", { name: app.name }),
    summary: t("replace.lost"),
    asks: true
  };
}

/** The app's own words; `summary`: its entry's, where the list had none. */
export function appWords(app: TestApp, summary: string, testing: TestingState | null): Words {
  const pc = computerOf(testing).name;
  return {
    name: app.name,
    summary: app.summary || (summary === app.name ? "" : summary),
    maker: !app.id.startsWith("dev-") ? app.maker : pc ? t("pc.from", { name: quoted(pc) }) : ""
  };
}

/** A choice with nothing in it. */
export function emptyWords(pick: Choice, lists: Lists, testing: TestingState | null): Words {
  if (pick === "here" && lists.waiting.length > 0)
    return { name: t("testing.none"), summary: t("testing.noneText"), small: true };
  if (testing?.list.state === "offline")
    return { name: t("testing.offline"), summary: t("testing.offlineText") };
  return { name: t("testing.nothing"), summary: t("testing.nothingText") };
}
