// SPDX-License-Identifier: GPL-3.0-only
// The catalog tv-store-check.mjs --look publishes: every entry in a folder, plus one whose name and
// summary are long enough to pan on a card and in a row. Pictures stay where the entries pin them
// (absolute https addresses, the catalog's own site included): the TV fetches them from there, as
// the real store does, and checks each against its pin.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** The id of the entry with the long name. */
export const LONG_ID = "look-long-name";

/** The entries in `dir` (each checked with core.validateEntry), then the long one. */
export function lookEntries(dir, core) {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  if (files.length === 0) throw new Error("no entry files in " + dir);
  const entries = files.map((name) =>
    core.validateEntry(JSON.parse(readFileSync(path.join(dir, name), "utf8")))
  );
  const long = core.validateEntry({
    ...entries[0],
    id: LONG_ID,
    name: "A Rather Long Application Name That Pans Across Its Card",
    summary:
      "A summary written long on purpose, so that it runs past the end of a card and of a row " +
      "and the store has to pan it to show the whole line on the television."
  });
  return entries.concat([long]);
}
