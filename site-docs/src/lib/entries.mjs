// SPDX-License-Identifier: GPL-3.0-only
// The catalog's entries as the website shows them. Text from an entry is somebody else's: it is
// one line of a bounded length here, Astro escapes it, and an entry that the store would refuse is
// left out, so a wrong entry never breaks the site.

const RANK = ["verified", "reviewed", "community"];

/** One line of plain text, at most `max` characters, cut at a word. */
export function line(text, max) {
  // control and format characters go: a right-to-left override would turn the words round it
  const flat = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  if ([...flat].length <= max) return flat;
  const cut = [...flat].slice(0, max - 1).join("");
  return cut.replace(/\s+\S*$/, "") + "…";
}

const https = (url) => (typeof url === "string" && url.startsWith("https://") ? url : undefined);

/** The store's own entry updates the store; it is not one of the apps. */
export const isApp = (entry) => entry.id !== "tizenshelf";
export const isReviewed = (entry) => entry.badge !== "community";

/**
 * The apps, those that a person read first, then by name.
 * @param {{ name: string, text: string }[]} files the catalog's entry files
 * @param {(entry: unknown) => object} validate validateEntry of packages/core
 * @param {(message: string) => void} skipped told about each entry that is left out
 */
export function readApps(files, validate, skipped) {
  const apps = [];
  for (const { name, text } of files) {
    try {
      const entry = validate(JSON.parse(text));
      if (!isApp(entry)) continue;
      apps.push({
        ...entry,
        name: line(entry.name, 40),
        summary: line(entry.summary, 120),
        maker: line(entry.author.name, 60),
        links: {
          source: https(entry.links?.source),
          support: https(entry.links?.support),
          homepage: https(entry.links?.homepage)
        }
      });
    } catch (err) {
      skipped(`${line(name, 60)}: left out, ${line(String(err?.message), 200)}`);
    }
  }
  return apps.sort(
    (a, b) => RANK.indexOf(a.badge) - RANK.indexOf(b.badge) || a.name.localeCompare(b.name, "en")
  );
}
