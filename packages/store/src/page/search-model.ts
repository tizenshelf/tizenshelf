// SPDX-License-Identifier: GPL-3.0-only
// Search as plain data: which catalog entries match a query and in what order, how the first match
// completes what was typed, and the apps opened from Search last.

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { SELF_ID } from "./board-model";
import { isPreview } from "./entry-info";

/** Lower case without accents: "Café" finds "cafe" and the other way round. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Folded words with one space before each: a word of it starts with `q` when it holds " " + q. */
const words = (texts: string[]): string =>
  " " +
  fold(texts.join(" "))
    .split(/[\s!-/:-@[-`{-~]+/)
    .filter((w) => w !== "")
    .join(" ");

/** An entry's own words, worked out once: every key of the keyboard asks for all of them. */
interface Words {
  name: string;
  own: string;
  more: string;
}
const known = new WeakMap<CatalogEntry, Words>();
function wordsOf(entry: CatalogEntry): Words {
  const kept = known.get(entry);
  if (kept) return kept;
  const made = {
    name: words([entry.name]),
    own: words([entry.name].concat(entry.tags ?? [])),
    more: words([entry.author.name, entry.summary])
  };
  known.set(entry, made);
  return made;
}

/** The query is the whole number of the pull request that an app in Testing came with. */
const isPull = (entry: CatalogEntry, q: string): boolean =>
  isPreview(entry) && entry.tags?.includes(q.slice(1)) === true;

/**
 * How well an entry matches a query (its words, `words()`), lower is better; -1 when it does not.
 * The name starting with it, then words of the name, then words of the name and the tags, then
 * the category's too. Words match from their first letter: "t" is not in "Jellyfin on the TV", it
 * starts no word a person would search it by. Only a query that finds nothing so is looked for in
 * the author and the summary too (`deep`).
 */
function rankOf(entry: CatalogEntry, q: string, category: string, deep: boolean): number {
  const w = wordsOf(entry);
  if (w.name.startsWith(q) || isPull(entry, q)) return 0;
  if (w.name.includes(q)) return 1;
  const asked = q.split(" ").slice(1);
  const has = (text: string): boolean => asked.every((x) => text.includes(" " + x));
  if (has(w.own)) return 2;
  return has(w.own + words([entry.category, category]) + (deep ? w.more : "")) ? 3 : -1;
}

const byName = (a: CatalogEntry, b: CatalogEntry): number => {
  const x = fold(a.name);
  const y = fold(b.name);
  return x < y ? -1 : x > y ? 1 : 0;
};
const unreviewed = (e: CatalogEntry): number => (e.badge === "community" ? 1 : 0);
/** The store itself is in its catalog, for its own updates: nobody looks for it, so it goes last. */
const self = (e: CatalogEntry): number => (e.id === SELF_ID ? 1 : 0);

/** Apps in Testing come after the store's own, however well they match. */
const waits = (e: CatalogEntry): number => (isPreview(e) ? 1 : 0);

/**
 * The entries a query finds, best first. An empty query finds every entry: reviewed ones first,
 * then by name. `categoryName` gives a category in the page's language.
 */
export function searchEntries(
  entries: CatalogEntry[],
  query: string,
  categoryName: (category: string) => string = (c) => c
): CatalogEntry[] {
  const q = words([query]);
  const find = (deep: boolean): CatalogEntry[] =>
    entries
      .map((e) => ({ e: e, r: q === " " ? 0 : rankOf(e, q, categoryName(e.category), deep) }))
      .filter((x) => x.r >= 0)
      .sort(
        (a, b) =>
          self(a.e) - self(b.e) ||
          waits(a.e) - waits(b.e) ||
          a.r - b.r ||
          unreviewed(a.e) - unreviewed(b.e) ||
          byName(a.e, b.e)
      )
      .map((x) => x.e);
  const found = find(false);
  return found.length > 0 ? found : find(true);
}

/** Where the query sits in the name; null when it is not there. */
function matchIn(name: string, query: string): [number, number] | null {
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

/**
 * The name as the query begins it: what was typed, as the name writes it, and the rest; null when
 * the name does not begin with the query. A space typed at the end is the name's own.
 */
export function completed(name: string, query: string): [string, string] | null {
  const m = matchIn(name, query);
  if (m?.[0] !== 0) return null;
  const end = m[1] + (/\s$/.test(query) && /\s/.test(name.charAt(m[1])) ? 1 : 0);
  return [name.slice(0, end), name.slice(end)];
}

/** localStorage: the ids of the apps opened from Search last (JSON), newest first. */
const LAST = "os-searched";
/** How many of them lead the row while nothing is typed. */
const LAST_MAX = 2;
export function lastSearched(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(LAST) ?? "[]") as unknown;
    return Array.isArray(ids) ? ids.map(String).slice(0, LAST_MAX) : [];
  } catch {
    return [];
  }
}
/** An app opened from Search: kept when a query found it (`typed`), or when it is one of them already. */
export function keepSearched(id: string, typed: boolean): void {
  try {
    const last = lastSearched();
    if (!typed && !last.includes(id)) return;
    const ids = [id].concat(last.filter((x) => x !== id));
    localStorage.setItem(LAST, JSON.stringify(ids.slice(0, LAST_MAX)));
  } catch {
    // no storage: the row starts with every app
  }
}
