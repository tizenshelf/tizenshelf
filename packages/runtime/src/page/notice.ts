// SPDX-License-Identifier: GPL-3.0-only
// What the update notice needs to decide, apart from the DOM.

export interface PendingNotice {
  version: string;
}

/**
 * The store writes { "apps": { "<packageId>": { "version": "1.9.0", "notified": false } } }.
 * A notice is due when the app has an entry, it is not marked notified, and this
 * version was not announced before (`shownVersion`, kept by the service).
 */
export function pendingNotice(
  raw: string | null,
  packageId: string,
  shownVersion: string | null
): PendingNotice | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const apps = (parsed as { apps?: unknown }).apps;
  if (typeof apps !== "object" || apps === null) return null;
  const entry = (apps as Record<string, unknown>)[packageId];
  if (typeof entry !== "object" || entry === null) return null;
  const version = (entry as { version?: unknown }).version;
  const notified = (entry as { notified?: unknown }).notified;
  if (typeof version !== "string" || version === "" || version.length > 40 || notified === true)
    return null;
  return version === shownVersion ? null : { version: version };
}
