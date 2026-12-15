// SPDX-License-Identifier: GPL-3.0-only
// The strings a page of its own needs (an app's start screen, the offer in it, the update
// screen), from the store's language files: { "<language code>": "<JSON of its strings>" },
// for esbuild's define.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const store = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "store");
const require = createRequire(import.meta.url);

/** `pick(key)` says which strings to take. */
export function words(pick) {
  const { LANGUAGES } = require(path.join(store, "build", "page", "lang", "index.js"));
  const out = {};
  for (const lang of LANGUAGES) {
    const file = path.join(store, "src", "page", "lang", lang.file + ".json");
    const dict = JSON.parse(readFileSync(file, "utf8"));
    const own = Object.keys(dict).filter(pick);
    out[lang.code] = JSON.stringify(Object.fromEntries(own.map((key) => [key, dict[key]])));
  }
  return JSON.stringify(out);
}
