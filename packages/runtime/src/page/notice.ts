// SPDX-License-Identifier: GPL-3.0-only
// What the update notice needs to decide, apart from the TV.

export interface PendingNotice {
  version: string;
  /** The store's language setting: a code, or "auto". */
  language: string;
}

// The store's look at its catalog counts for this long, before or after the app's own clock.
export const FRESH_MS = 15 * 60 * 1000;

// Any app can write the file, and the version is shown: it must look like one.
const VERSION = /^v?\d[0-9A-Za-z.+_-]{0,38}$/;
const LANGUAGE = /^[A-Za-z]{2,4}(?:-[A-Za-z]{2,4})?$/;

function readNotice(raw: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The store writes { "apps": { "<packageId>": { "version": "1.9.0", "notified": false } },
 * "checkedAt": <ms>, "language": "auto" }. A notice is due when the app has an entry, it is not
 * marked notified, and this version was not announced before (`shownVersion`, kept by the service).
 */
export function pendingNotice(
  raw: string | null,
  packageId: string,
  shownVersion: string | null
): PendingNotice | null {
  const file = readNotice(raw);
  const apps = file.apps;
  if (typeof apps !== "object" || apps === null) return null;
  const entry = (apps as Record<string, unknown>)[packageId];
  if (typeof entry !== "object" || entry === null) return null;
  const { version, notified } = entry as { version?: unknown; notified?: unknown };
  if (typeof version !== "string" || !VERSION.test(version) || notified === true) return null;
  if (version === shownVersion) return null;
  const language = file.language;
  return {
    version: version,
    language: typeof language === "string" && LANGUAGE.test(language) ? language : "auto"
  };
}

/** Whether the store looked at its catalog lately; a time far ahead (a clock set back) does not count. */
export function isFresh(raw: string | null, now: number): boolean {
  const at = readNotice(raw).checkedAt;
  return typeof at === "number" && Math.abs(now - at) < FRESH_MS;
}
