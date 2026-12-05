// SPDX-License-Identifier: GPL-3.0-only
// Search as plain data: which catalog entries match a query, and the apps of each category.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";

export const LINES = ["video", "audio", "photos", "tools", "games", "developers"];

/** Entries whose name, id or summary contains every word of `query` (case-insensitive). */
export function searchEntries(entries: CatalogEntry[], query: string): CatalogEntry[] {
  const words = query
    .toLowerCase()
    .split(" ")
    .filter((w) => w !== "");
  if (words.length === 0) return [];
  return entries.filter((e) => {
    const hay = (e.name + " " + e.id + " " + e.summary).toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function inLine(entries: CatalogEntry[], line: string): CatalogEntry[] {
  return entries.filter((e) => e.category === line);
}
