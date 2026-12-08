// SPDX-License-Identifier: GPL-3.0-only
// Search as plain data: which catalog entries match a query and in what order, and the category
// filters over them with their counts.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";

/** Lower case without accents: "Café" finds "cafe" and the other way round. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * How well an entry matches a folded query, lower is better; -1 when it does not. The name
 * starting with it, then a word of the name, then a tag or the author, then every word of the
 * query somewhere in the name, id, summary, tags or author.
 */
export function rankOf(entry: CatalogEntry, q: string): number {
  const name = fold(entry.name);
  if (name.startsWith(q)) return 0;
  if (name.split(/[^a-z0-9]+/).some((w) => w !== "" && w.startsWith(q))) return 1;
  const tags = (entry.tags ?? []).map(fold);
  const author = fold(entry.author.name);
  if (tags.some((tag) => tag.startsWith(q)) || author.includes(q)) return 2;
  const hay = fold([entry.name, entry.id, entry.summary, author].concat(tags).join(" "));
  const words = q.split(" ").filter((w) => w !== "");
  return words.length > 0 && words.every((w) => hay.includes(w)) ? 3 : -1;
}

const byName = (a: CatalogEntry, b: CatalogEntry): number => {
  const x = fold(a.name);
  const y = fold(b.name);
  return x < y ? -1 : x > y ? 1 : 0;
};
const unreviewed = (e: CatalogEntry): number => (e.badge === "community" ? 1 : 0);

/**
 * The entries a query finds, best first. An empty query finds every entry: reviewed ones first,
 * then by name.
 */
export function searchEntries(entries: CatalogEntry[], query: string): CatalogEntry[] {
  const q = fold(query).trim();
  if (q === "")
    return entries.slice().sort((a, b) => unreviewed(a) - unreviewed(b) || byName(a, b));
  return entries
    .map((e) => ({ e: e, r: rankOf(e, q) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || unreviewed(a.e) - unreviewed(b.e) || byName(a.e, b.e))
    .map((x) => x.e);
}

/** The categories among `found`, each with its count, in the order they first appear. */
export function filtersOf(found: CatalogEntry[]): { id: string; n: number }[] {
  const out: { id: string; n: number }[] = [];
  for (const e of found) {
    const f = out.find((x) => x.id === e.category);
    if (f) f.n += 1;
    else out.push({ id: e.category, n: 1 });
  }
  return out;
}

/** Where the query sits in the name, for drawing that part brighter; null when it is not there. */
export function matchIn(name: string, query: string): [number, number] | null {
  const q = fold(query).trim();
  if (q === "") return null;
  // folded, a letter can become several (a Korean syllable) or none (an accent of its own): `from`
  // says which letter of the name each folded one is of
  let folded = "";
  const from: number[] = [];
  for (let i = 0; i < name.length; i += 1) {
    const f = fold(name.charAt(i));
    for (let k = 0; k < f.length; k += 1) from.push(i);
    folded += f;
  }
  const at = folded.indexOf(q);
  if (at < 0) return null;
  let end = from[at + q.length - 1] + 1;
  while (end < name.length && fold(name.charAt(end)) === "") end += 1;
  return [from[at], end];
}
