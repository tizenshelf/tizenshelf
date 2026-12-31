// SPDX-License-Identifier: GPL-3.0-only
// Small read helpers over catalog entries and the store snapshot, shared by Home and the app page.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { tvYear, versionParts, type TvYears } from "@tizenshelf/core/dist/labels";
import type { AppView, CommunityView, Preview, StoreState } from "./api";
import type { ListedEntry } from "./state-types";
import { lines } from "./tokens";
import { addStrings, language, t } from "./i18n";

/** Two digits, without a branch on the value (ES5: no padStart). */
export function two(n: number): string {
  return ("0" + String(n)).slice(-2);
}

/* eslint-disable @typescript-eslint/restrict-plus-operands -- numbers join into display text */

addStrings({
  "app.tvYear": "{year} TVs and newer",
  "app.tvYears": "{from} to {to} TVs",
  "app.tvYearOnly": "{year} TVs",
  "app.hostsDeclared": "Sites it may reach",
  "app.hostsDetail": "Every other site is blocked by the app's own rules.",
  "app.hostsAny": "Any site",
  "app.hostsAnyDetail": "Its own rules let it reach every site.",
  "app.hostsSeen": "Reached in TizenShelf's test run",
  "app.hostsSite": "The website's own servers",
  "app.hostsUnchecked": "Sites not checked",
  "app.hostsUncheckedDetail": "Nobody has reviewed which sites it talks to.",
  "myApps.build": "Build of {date}",
  "refuse.tizen": "It needs a newer TV",
  "refuse.tizenYear": "It needs a {year} TV",
  "refuse.newest": "The newest version needs a newer TV."
});

export interface HostGroup {
  title: string;
  detail?: string;
  /** One host per line; empty for a group that is only its title. */
  hosts: string[];
}

function covers(list: string[], host: string): boolean {
  return list.some((name) => host === name || host.slice(-name.length - 1) === "." + name);
}

/**
 * The hosts people are shown, grouped: what the entry declares (or that it may reach any site),
 * what the catalog's test run saw it reach beyond that, and a site modification's website. Never
 * the addresses a scan found in its code: a community row (`scan`) says its sites were not checked.
 */
export function hostGroups(entry: CatalogEntry): HostGroup[] {
  if ("scan" in entry) {
    return [{ title: t("app.hostsUnchecked"), detail: t("app.hostsUncheckedDetail"), hosts: [] }];
  }
  const groups: HostGroup[] = [];
  const any = entry.hosts.some((host) => host === "*");
  const declared = entry.hosts.filter((host) => host !== "*").sort();
  if (any) groups.push({ title: t("app.hostsAny"), detail: t("app.hostsAnyDetail"), hosts: [] });
  else if (declared.length)
    groups.push({ title: t("app.hostsDeclared"), detail: t("app.hostsDetail"), hosts: declared });
  const seen = (entry.observedHosts ?? []).filter((host) => !covers(declared, host)).sort();
  if (seen.length) groups.push({ title: t("app.hostsSeen"), hosts: seen });
  const site = (entry.siteHosts ?? []).slice().sort();
  if (site.length) groups.push({ title: t("app.hostsSite"), hosts: site });
  return groups;
}

export function entries(state: StoreState | null): CatalogEntry[] {
  return state?.catalog ? state.catalog.entries : [];
}
/** Whether Home and Search list an entry: an unreviewed one only while the switch shows them. */
const shown = (state: StoreState | null, e: CatalogEntry): boolean =>
  e.badge !== "community" || state?.settings.unreviewed !== false;
/** The entries Home and Search list. */
export function listed(state: StoreState | null): CatalogEntry[] {
  return entries(state).filter((e) => shown(state, e));
}
/** The catalog's unreviewed entries the switch hides, for Search to say how many more would match. */
export function unlisted(state: StoreState | null): CatalogEntry[] {
  return entries(state).filter((e) => !shown(state, e));
}
/** The community rows, which the service sends only while the unreviewed switch is on. */
export function communityOf(state: StoreState | null): CommunityView[] {
  return state?.catalog?.community ?? [];
}
/** The entries not in the catalog: they lead Home, and nobody approved them. */
export const previewsOf = (state: StoreState | null): Preview[] => state?.previews ?? [];
export const isPreview = (e: CatalogEntry): e is Preview => "preview" in e;
export function entryById(state: StoreState | null, id: string): CatalogEntry | null {
  const byId = (entry: CatalogEntry): boolean => entry.id === id;
  return (
    entries(state).find(byId) ??
    communityOf(state).find(byId) ??
    previewsOf(state).find(byId) ??
    null
  );
}
export function installedApp(state: StoreState | null, id: string): AppView | null {
  return state ? (state.apps.find((app) => app.entryId === id) ?? null) : null;
}

/** The version the catalog entry points at (release tag without the leading v, or the npm version). */
export function versionOf(entry: CatalogEntry): string {
  const raw = entry.source.type === "npm" ? entry.source.version : entry.source.tag;
  return raw.replace(/^v(?=\d)/, "");
}

/** Where the entry comes from, as the plain text of the route's first stop. */
export function sourceOf(entry: CatalogEntry): { place: string; tag: string } {
  const s = entry.source;
  return s.type === "npm" ? { place: s.package, tag: s.version } : { place: s.repo, tag: s.tag };
}

/** Entry id -> address of its kept icon: `base` (the service's icon route) plus the icon's hash. */
export function iconAddresses(
  base: string,
  icons: Record<string, string> | undefined
): Record<string, string> {
  const map: Record<string, string> = {};
  const given = icons ?? {};
  Object.keys(given).forEach((id) => {
    // ("" is an icon the store gave up: the letter tile)
    if (given[id]) map[id] = base + given[id];
  });
  return map;
}

/** The entry's summary and description in the page's language, falling back to English. */
export function textsOf(entry: CatalogEntry): { summary: string; description: string } {
  const own = entry.localized?.[language()] ?? entry.localized?.[language().split("-")[0]] ?? {};
  return {
    summary: own.summary ?? entry.summary,
    description: own.description ?? entry.description ?? ""
  };
}

/**
 * The direction of a text from the catalog. "auto" goes by its first letter, and an Arabic sentence
 * may begin with a Latin name.
 */
export const directionOf = (text: string): "rtl" | "auto" =>
  /[\u0590-\u08ff]/.test(text) ? "rtl" : "auto";

/** "r,g,b" of the entry's category line, the ambient field's colour until the catalog carries art colours. */
export function artColor(entry: CatalogEntry): string {
  const line = lines[entry.category] as { color: string } | undefined;
  const hex = (line ? line.color : "#e0362c").replace("#", "");
  return [0, 2, 4].map((at) => parseInt(hex.substr(at, 2), 16)).join(",");
}

export { asksFirst } from "@tizenshelf/core/dist/labels";

/**
 * The app's last update ended with the TV's refusal of its key: no failure to report, the page has
 * a question about it instead.
 */
export function refusedForKey(state: StoreState | null, id: string): boolean {
  return (
    state?.failures?.[id]?.code === "INSTALL_REFUSED_AUTHOR" &&
    installedApp(state, id)?.otherKey === true
  );
}

/** The TV an app needs, by its year: a person knows that, and not a Tizen version. */
export function neededTv(tizen: string): string {
  const year = tvYear(tizen);
  return year === null ? t("refuse.tizen") : t("refuse.tizenYear", { year: String(year) });
}
/** Why this TV cannot run the entry; null when it can, or when that is not known. */
export const refusedText = (entry: ListedEntry | null): string | null => {
  if (!entry?.refuse) return null;
  const needs = entry.refuse.tizen;
  return needs === null ? t("fail.NO_FILE_FOR_TV") : neededTv(needs);
};

/** "none": this TV cannot run the app. (One that is on it already still opens.) */
export type Action = "install" | "update" | "open" | "busy" | "none";
export function actionFor(state: StoreState | null, id: string): Action {
  if (state?.queue.some((job) => job.entryId === id)) return "busy";
  const app = installedApp(state, id);
  if (!app) return refusedText(entryById(state, id)) === null ? "install" : "none";
  if (app.status === "installing") return "busy";
  return app.updateVersion !== null ? "update" : "open";
}

/**
 * The catalog's version can be installed over the app, though no update is offered: nobody knows the
 * app's version, or the TV takes its updates only as a new install (another key).
 */
export function canInstallAgain(state: StoreState | null, id: string): boolean {
  const app = installedApp(state, id);
  const entry = entries(state).find((e) => e.id === id);
  if (!app || !entry || app.withdrawn || refusedText(entry) !== null) return false;
  return actionFor(state, id) === "open" && (app.version === "" || app.otherKey === true);
}

export function sizeText(bytes: number): string {
  return bytes >= 1048576
    ? (bytes / 1048576).toFixed(1) + " MB"
    : Math.max(1, Math.round(bytes / 1024)) + " KB";
}
// A formatter in the page's language, else in the browser's own.
const formatter = (lang: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  try {
    return new Intl.DateTimeFormat(lang, options);
  } catch {
    return new Intl.DateTimeFormat(undefined, options);
  }
};
// One formatter per language: building one costs far more than using it (a TV feels it).
let days: { lang: string; format: (d: Date) => string } | null = null;
export function dayText(iso: string): string {
  const lang = language();
  if (days?.lang !== lang) {
    const options = { day: "numeric", month: "short" } as const;
    const f = formatter(lang, options);
    days = { lang: lang, format: (d) => f.format(d) };
  }
  return days.format(new Date(iso));
}
// A version that is a build date ("2026-11-20-1200", "2026.11.20"): year, month, day, and a time.
const DATED = /^v?(\d{4})[-.](\d{2})[-.](\d{2})(?:[-.T_ ]?(\d{2}):?(\d{2}))?$/;
let years: { lang: string; day: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | null = null;
/**
 * A version as a person reads it: a build date becomes the date it names ("Nov 20, 2026, 12:00"
 * in English, in the page's own words elsewhere), anything else stays as the app's author wrote it.
 */
export function versionText(version: string): string {
  const m = DATED.exec(version);
  if (!m) return version;
  const lang = language();
  if (years?.lang !== lang) {
    const day = { day: "numeric", month: "short", year: "numeric" } as const;
    years = {
      lang: lang,
      day: formatter(lang, day),
      time: formatter(lang, { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    };
  }
  const n = m.slice(1).map(Number);
  return m[4]
    ? years.time.format(new Date(n[0], n[1] - 1, n[2], n[3], n[4]))
    : years.day.format(new Date(n[0], n[1] - 1, n[2]));
}
/**
 * A version inside a sentence: a build date reads as "Build of Nov 20" in the page's words; any
 * other version is held left to right, so "1.2.0-beta.1" keeps its order in a right-to-left one.
 */
export function versionWords(version: string): string {
  const v = versionParts(version);
  if (v.kind === "build") return t("myApps.build", { date: dayText(v.date + "T12:00:00") });
  return "\u202a" + v.value + "\u202c";
}

export function timeText(iso: string): string {
  const d = new Date(iso);
  return two(d.getHours()) + ":" + two(d.getMinutes());
}

export function yearsText({ from, to }: TvYears): string {
  if (to === null) return t("app.tvYear", { year: from });
  return from === to ? t("app.tvYearOnly", { year: to }) : t("app.tvYears", { from, to });
}
