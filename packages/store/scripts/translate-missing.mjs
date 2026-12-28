// SPDX-License-Identifier: GPL-3.0-only
// Lists the keys each language file lacks, against the English strings the screens register.
//   node scripts/translate-missing.mjs            a summary: file, count, then "key = English" lines
//   node scripts/translate-missing.mjs --json     { file: { key: english } } for the files that lack keys
//   node scripts/translate-missing.mjs --write-en refreshes src/page/lang/en.json from the screens
//   node scripts/translate-missing.mjs --apply f  merges f ({ file: { key: translation } }, the --json shape
//                                                 with the English replaced by the translation) into the files
// Run `npm run build` first: the English strings are read from the built page.
// Exits 1 when anything is missing (unless --write-en or --apply).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "src", "page", "lang");
const require = createRequire(import.meta.url);

export function englishStrings() {
  require(path.join(root, "build", "page", "screens", "index.js"));
  // what the shell draws over every screen
  require(path.join(root, "build", "page", "compare.js"));
  require(path.join(root, "build", "page", "result-box.js"));
  // the phone page shares the page's languages: its strings are in the same files
  require(path.join(root, "build", "phone", "views.js"));
  // and so are the update screen's and the offer's, which the page does not carry
  require(path.join(root, "build", "updater", "strings.js"));
  const { sourceStrings } = require(path.join(root, "build", "page", "i18n.js"));
  const out = {};
  for (const key of Object.keys(sourceStrings()).sort()) out[key] = sourceStrings()[key];
  return out;
}

export function languageFiles() {
  return readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "en.json");
}

/** { file: { key: english } } for every file that lacks keys. */
export function missing(english = englishStrings()) {
  const out = {};
  for (const file of languageFiles()) {
    const have = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    const lacks = Object.keys(english).filter((key) => !(key in have));
    if (lacks.length) {
      out[file] = {};
      for (const key of lacks) out[file][key] = english[key];
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const english = englishStrings();
  const flag = process.argv[2];
  if (flag === "--write-en") {
    writeFileSync(path.join(dir, "en.json"), JSON.stringify(english, null, 2) + "\n");
    console.log("en.json: " + Object.keys(english).length + " keys");
  } else {
    const gaps = missing(english);
    if (flag === "--json") {
      console.log(JSON.stringify(gaps, null, 2));
    } else if (flag === "--apply") {
      const given = JSON.parse(readFileSync(process.argv[3], "utf8"));
      for (const file of Object.keys(given)) {
        const p = path.join(dir, file);
        const dict = Object.assign(JSON.parse(readFileSync(p, "utf8")), given[file]);
        const sorted = {};
        for (const key of Object.keys(dict).sort()) sorted[key] = dict[key];
        writeFileSync(p, JSON.stringify(sorted, null, 2) + "\n");
        console.log(file + ": " + Object.keys(given[file]).length + " keys");
      }
    } else {
      const files = Object.keys(gaps);
      for (const file of files) {
        console.log(file + ": " + Object.keys(gaps[file]).length + " missing");
        for (const key of Object.keys(gaps[file]))
          console.log("  " + key + " = " + gaps[file][key]);
      }
      console.log(
        files.length ? files.length + " language files incomplete" : "all languages complete"
      );
      if (files.length) process.exitCode = 1;
    }
  }
}
