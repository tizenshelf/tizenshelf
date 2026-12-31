// SPDX-License-Identifier: GPL-3.0-only
// The catalog's values in the website's words.
import { tvYears, versionLabel, versionParts } from "../../../packages/core/src/labels.ts";
import { accessFor } from "../../../packages/store/src/page/privileges.ts";

export const CATEGORY = {
  video: "Video",
  audio: "Audio",
  photos: "Photos",
  tools: "Tools",
  games: "Games",
  developers: "Developers"
};

const EFFECTS = {
  listens: {
    icon: "wifi",
    title: "Devices on your Wi-Fi can connect to it while it runs",
    warn: true
  },
  "home-network": { icon: "home", title: "Connects to devices in your home" },
  "comes-forward": { icon: "undo", title: "Comes back when you close another app" },
  service: { icon: "refresh", title: "Keeps running after you leave it" },
  "machine-code": { icon: "lock", title: "Contains machine code that we can only check in part" }
};

/** What an app can do on any TV, as rows; what needs attention is first and has `warn`. */
export function accessOf(app) {
  // (a native app can have another file for newer TVs)
  const all = [app, ...(app.files ?? [])];
  const effects = new Set(all.flatMap((file) => file.effects ?? []));
  const privileges = new Set(all.flatMap((file) => file.privileges));
  const anySite =
    app.hosts.includes("*") ||
    all.slice(1).some((file) => file.privileges.some((name) => name.endsWith("/internet")));
  const rows = [...effects].map((name) => EFFECTS[name]).filter(Boolean);
  if (app.debugStart)
    rows.push({
      icon: "warn",
      title: "Its debugger is open to your home network while it runs",
      warn: true
    });
  if (app.background?.includes("service-start"))
    rows.push({ icon: "power", title: "Starts when the TV turns on" });
  const sites = app.hosts.length + (app.siteHosts?.length ?? 0);
  rows.push({
    icon: "globe",
    title: anySite
      ? "Connects to any site"
      : `Connects to ${String(sites)} sites that the list names`
  });
  for (const privilege of privileges) {
    const row = accessFor(privilege);
    // (a native app can ask for one thing under two names)
    if (!privilege.endsWith("/internet") && !rows.some((other) => other.title === row.title))
      rows.push(row);
  }
  return rows.sort((a, b) => Number(b.warn ?? false) - Number(a.warn ?? false));
}

/** "Version 1.6.5", or "Build of 16 Dec 2026". */
export function versionText(app) {
  const version = app.source.tag ?? app.source.version;
  const label = versionLabel(version);
  return versionParts(version).kind === "build" ? label : `Version ${label}`;
}

/** The size as the store shows it. */
export const sizeText = (bytes) =>
  bytes >= 1048576
    ? `${(bytes / 1048576).toFixed(1)} MB`
    : `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;

export function tvsText(app) {
  const years = tvYears(app);
  if (!years) return `Tizen ${app.minTizen} and newer`;
  const { from, to } = years;
  if (!to) return `${String(from)} TVs and newer`;
  return from === to ? `${String(from)} TVs` : `${String(from)} to ${String(to)} TVs`;
}
