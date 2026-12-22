// SPDX-License-Identifier: GPL-3.0-only
// The words of Testing. They never say more than the check did.

import type { ApiError } from "./api";
import { dayText, timeText } from "./entry-info";
import { addStrings, t } from "./i18n";
import { failText } from "./install-problem";
import type { StatusPart } from "./home-hero";
import { tvYear } from "@tizenshelf/core/dist/labels";
import type { Refusal } from "./state-types";
import {
  findingsOf,
  isGrave,
  shortName,
  type Finding,
  type TestApp,
  type WaitingApp
} from "./testing-model";

addStrings({
  "testing.new": "New",
  "testing.all": "All",
  "testing.fine": "Nothing to look at",
  "testing.here": "On this TV",
  "testing.pc": "From a computer",
  "testing.look": "{n, plural, one {# thing to look at} other {# things to look at}}",
  "testing.newBuild": "New build",
  "testing.inStore": "Now in the store",
  "testing.refused": "Not accepted",
  "testing.cannot": "Cannot be tried",
  "testing.justNow": "Tried just now",
  "testing.tried": "Tried {day}",
  "testing.try": "Try",
  "testing.tryNew": "Try the new build",
  "testing.next": "Next: {name}",
  "testing.removeNext": "Remove, then next",
  "testing.openAgain": "Open again",
  "testing.keep": "Keep",
  "testing.checkAgain": "Check again",
  "testing.notYet": "Not approved yet",
  "testing.waiting": "Waiting since {day}",
  "testing.sinceDay": "In the store since {day}",
  "testing.phone": "Approve or refuse on your phone",
  "testing.pull": "Pull request #{n}",
  "testing.more": "and {n} more",
  "testing.details": "All details",
  "testing.may": "What it may do",
  "testing.connects": "Where it connects",
  "testing.anyHost": "Any address: its entry sets no limit",
  "testing.inTest": "In the test it contacted:",
  "testing.noHosts": "No addresses",
  "testing.noAccess": "Nothing special",
  "testing.version": "Version {v}",
  "testing.clean": "Clean: {names}",
  "testing.since": "New since you tried it",
  "testing.versions": "Version {v}, you have {old}",
  "testing.sameVersion": "Version {v} again, another file",
  "testing.approved": "Approved. It is in the store now",
  "testing.approvedText": "It stays on this TV with its data, and gets updates.",
  "testing.approvedSoon": "Approved. It comes to the store soon",
  "testing.closed": "It was not accepted",
  "testing.closedText": "The pull request was closed on {day}. No new builds will come.",
  "testing.removeAll": "Remove all {n}",
  "testing.removeAllAsk": "Remove all {n}?",
  "testing.removeAllText": "Their data goes too.",
  "testing.removeAllStore": "{name} is in the store: you can install it again.",
  "testing.keepThem": "Keep them",
  "testing.removeThem": "Remove all",
  "testing.reading": "Reading the list",
  "testing.nothing": "Nothing waits",
  "testing.nothingText": "All apps have an answer. New ones show up here.",
  "testing.none": "No apps to try here yet",
  "testing.noneText": "What you try stays here until you remove it.",
  "testing.old": "The list is from {time}. Some of these may be gone.",
  "testing.left": "More apps wait on GitHub: {n}",
  "testing.offline": "No internet",
  "testing.offlineText": "The apps on this TV still open. The list comes back by itself.",
  "testing.names": "The full list cannot be reached. Open one to read it from GitHub.",
  // what the check found
  "find.yara": "Matches a warning rule (YARA)",
  "find.crash": "Crashed in the test",
  "find.sdbd": "Uses the TV's installer connection",
  "find.remote": "Loads code from the internet",
  "find.child": "Starts other programs",
  "find.boot": "Starts by itself with the TV",
  "find.server": "Other devices can connect to it",
  "find.local": "Talks to other programs on this TV",
  "find.shared": "Uses the folder that all apps share",
  "find.hosts":
    "{n, plural, one {Contacted # address it does not name} other {Contacted # addresses it does not name}}",
  "find.unnamed": "Contacted addresses it does not name",
  "find.home": "Reaches devices at home, unannounced",
  "find.source": "Its source is not confirmed",
  "find.cpu": "Kept the processor busy in the test",
  "find.norun": "The test could not run it",
  "find.unread": "Parts of its code cannot be read",
  "find.makes": "Makes code while it runs",
  "find.files": "Has files that the check cannot read",
  "find.other": "Something else, see the details",
  // why it cannot be tried
  "refuse.scan": "Its check is not finished",
  "refuse.scanText": "It can be tried when the check has read the newest build.",
  "refuse.failed": "The check could not read it",
  "refuse.failedText": "Only a new build from its maker can change that.",
  "refuse.entry": "Its entry has a mistake",
  "refuse.entryText": "Its maker must correct the pull request first.",
  "refuse.tizen": "It needs a newer TV",
  "refuse.tizenYear": "It needs a {year} TV",
  "refuse.tizenText": "It needs Tizen {needs}. This TV has {has}.",
  "refuse.virus": "No clean virus scan",
  "refuse.virusText": "A scanner warned of its file, or has not read it. It cannot be tried.",
  "refuse.withdrawn": "This version was withdrawn",
  "refuse.withdrawnText": "It is known to be bad. Wait for a new build.",
  "refuse.gone": "It does not wait any more",
  "refuse.goneText": "Its pull request was closed or approved.",
  "refuse.github": "GitHub cannot be reached",
  "refuse.githubText": "Try again in a few minutes.",
  // from a computer
  "pc.title": "Your computer",
  "pc.text": "Run this in your app's folder. Then allow it here, once.",
  "pc.else": "If it does not find the TV, add",
  "pc.ask": "Is this your computer?",
  "pc.askText": "{name} wants to put apps on this TV. It must show the same code.",
  "pc.same": "Same code on both?",
  "pc.allow": "Allow",
  "pc.notNow": "Not now",
  "pc.allowed": "Allowed. Waiting for the app",
  "pc.ended": "Too many wrong tries",
  "pc.endedText": "Leave this page and open it again to let a computer ask.",
  "pc.connected": "{name} is connected",
  "pc.known": "{name} may put apps here",
  "pc.save": "Save a file and it reloads",
  "pc.from": "From {name}",
  "pc.build": "Build {n}",
  "pc.openBuild": "Open build {n}",
  "pc.notIn": "Build {n} is not installed",
  "pc.log": "Log",
  "pc.noLog": "Nothing yet. What the app writes shows up here.",
  "pc.devtools": "DevTools",
  "pc.devtoolsClose": "Close DevTools",
  "pc.left": "DevTools, {n} min left",
  "pc.inspect": "In Chrome, open chrome://inspect and add",
  "pc.risk": "Anyone on your Wi-Fi can look inside it until then.",
  "pc.wrong": "The new build did not install",
  "pc.platform": "In config.xml, set required_version to this TV's version or lower, then save.",
  "pc.stays": "Build {n} still works and stays on this TV."
});

export const findingText = (f: Finding): string => t("find." + f.key, { n: f.n ?? 0 });

/** "5 things to look at", amber when one of them is grave, or the tick. */
export function verdictOf(row: WaitingApp): StatusPart {
  if (row.refused || !row.card)
    return { icon: "warn", tone: "w", text: t(row.refused ? "testing.cannot" : "testing.notYet") };
  const n = findingsOf(row.card).length;
  if (n === 0) return { icon: "check", tone: "ok", text: t("testing.fine") };
  return isGrave(row.card)
    ? { icon: "warn", tone: "w", text: t("testing.look", { n: n }) }
    : { text: t("testing.look", { n: n }) };
}

/** "19 Dec", or the time for what happened today. */
export const whenText = (iso: string): string =>
  new Date(iso).toDateString() === new Date().toDateString() ? timeText(iso) : dayText(iso);

const JUST_MS = 15 * 60000;
export const triedText = (iso: string): string =>
  Date.now() - Date.parse(iso) < JUST_MS
    ? t("testing.justNow")
    : t("testing.tried", { day: whenText(iso) });

/** The line under a tile's name: how it stands with the app. `dot`, `tick`: the sign before it. */
export function underName(a: TestApp): { text: string; sign?: "dot" | "tick" } {
  if (a.adopted !== undefined || a.app?.trial?.answer?.what === "approved")
    return { text: t("testing.inStore"), sign: "tick" };
  if (a.app?.trial?.answer?.what === "closed" && !a.app.trial.kept)
    return { text: t("testing.refused") };
  if (a.app && a.update) return { text: t("testing.newBuild") };
  if (a.app) return { text: triedText(a.app.installedAt) };
  if (a.row?.refused) return { text: t("testing.cannot") };
  if (a.fresh) return { text: t("testing.new"), sign: "dot" };
  return {
    text: a.row?.opened ? dayText(a.row.opened) : t("testing.pull", { n: a.row?.pull ?? 0 })
  };
}

/** A refusal as a title and what will change it. `blocked`: the list's code for a pull request that has no app to try. */
export function refusalText(r: Refusal, blocked?: string | null): [string, string] {
  const two = (key: string): [string, string] => [t("refuse." + key), t("refuse." + key + "Text")];
  switch (r.code) {
    case "TRIAL_BLOCKED":
      return two(
        blocked === "not-scanned" ? "scan" : blocked === "scan-failed" ? "failed" : "entry"
      );
    case "TRIAL_NEEDS_TIZEN": {
      const needs = r.args?.needs ?? "";
      const year = tvYear(needs);
      return [
        year === null ? t("refuse.tizen") : t("refuse.tizenYear", { year: String(year) }),
        t("refuse.tizenText", { needs: needs, has: r.args?.has ?? "" })
      ];
    }
    case "TRIAL_VIRUS":
      return two("virus");
    case "TRIAL_WITHDRAWN":
      return two("withdrawn");
    case "TRIAL_GONE":
      return two("gone");
    case "PULL_NOT_SCANNED":
      return two("scan");
    case "PULL_NOT_ENTRY":
    case "PREVIEW_INVALID":
      return two("entry");
    case "GITHUB_UNREACHABLE":
      return two("github");
    default:
      return [t("fail.title"), failText(r.code)];
  }
}
export const refusalOf = (e: unknown): Refusal => {
  const error = e as Partial<ApiError>;
  return { code: error.code ?? "INSTALL_FAILED", args: error.args };
};

export const nextText = (a: TestApp): string =>
  // (the name keeps its own direction inside the sentence)
  t("testing.next", { name: "\u2068" + shortName(a.name) + "\u2069" });

/** A computer's app under its tile and on its page: "Build 7, 14:32". */
export const buildText = (n: number, at: string): string =>
  t("pc.build", { n: String(n) }) + ", " + whenText(at);
