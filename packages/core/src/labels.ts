// SPDX-License-Identifier: GPL-3.0-only
// How a version and a minimum Tizen version read to people. Apart from catalog.ts, so the store's
// service, which only checks entries, does not carry them. And which app asks before its install.

import type { CatalogEntry } from "./catalog";

/** An app nobody reviewed, or one that any device on the Wi-Fi can reach, asks before it installs. */
export function asksFirst(entry: Pick<CatalogEntry, "badge" | "effects">): boolean {
  return entry.badge === "community" || entry.effects?.includes("listens") === true;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * What a version is, for a surface to say in its own language: a build stamped with its date,
 * such as "2026-12-04-1941", is `{ kind: "build", date: "2026-12-04" }`; any other version is
 * `{ kind: "version", value }` with a leading "v" dropped ("v1.0.1" is "1.0.1").
 */
export type VersionParts = { kind: "build"; date: string } | { kind: "version"; value: string };

export function versionParts(version: string): VersionParts {
  const stamp = /^v?(\d{4})-(\d{2})-(\d{2})(?:[-T._]\w*)?$/.exec(version);
  const month = stamp ? Number(stamp[2]) : 0;
  if (stamp && month >= 1 && month <= 12) {
    return { kind: "build", date: stamp[1] + "-" + stamp[2] + "-" + stamp[3] };
  }
  return { kind: "version", value: version.replace(/^v(?=\d)/, "") };
}

/** The parts in English: "1.0.1", or "Build of 4 Dec 2026" (the site and the catalog page). */
export function versionLabel(version: string): string {
  const parts = versionParts(version);
  if (parts.kind === "version") return parts.value;
  const day = parts.date.split("-");
  return "Build of " + String(Number(day[2])) + " " + MONTHS[Number(day[1]) - 1] + " " + day[0];
}

/** The model year of the first Samsung TVs that came with each Tizen version. */
export const TIZEN_TV_YEARS: [string, number][] = [
  ["3.0", 2017],
  ["4.0", 2018],
  ["5.0", 2019],
  ["5.5", 2020],
  ["6.0", 2021],
  ["6.5", 2022],
  ["7.0", 2023],
  ["8.0", 2024],
  ["9.0", 2025]
];

function tizenNumber(version: string): number {
  const parts = version.split(".");
  return Number(parts[0]) * 100 + Number(parts[1] || 0);
}

/**
 * The oldest TV model year an app with this `minTizen` runs on, for "2020 TVs and newer". The
 * store itself needs Tizen 3.0, so anything older reads as 2017; null past the table's end.
 */
export function tvYear(minTizen: string): number | null {
  const wanted = tizenNumber(minTizen);
  for (let i = 0; i < TIZEN_TV_YEARS.length; i += 1) {
    if (tizenNumber(TIZEN_TV_YEARS[i][0]) >= wanted) return TIZEN_TV_YEARS[i][1];
  }
  return null;
}
