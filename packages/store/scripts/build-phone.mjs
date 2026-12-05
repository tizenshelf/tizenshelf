// SPDX-License-Identifier: GPL-3.0-only
// Bundles the phone page (src/phone, served to phones by the store service) into `outDir`:
// phone.js as one IIFE for current browsers (ES2017, no ES5 lowering), phone.css from the tokens,
// the font and index.html. Phones run modern browsers; the TV page keeps its ES5 build.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

/** Writes index.html, phone.js, phone.css and overpass.woff2 into `outDir`; returns the file names. */
export async function buildPhone(outDir) {
  mkdirSync(outDir, { recursive: true });
  await build({
    entryPoints: [path.join(root, "src", "phone", "index.tsx")],
    outfile: path.join(outDir, "phone.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2017",
    jsx: "transform",
    jsxFactory: "h",
    jsxFragment: "Fragment",
    logLevel: "warning",
    legalComments: "none",
    minify: true
  });
  parse(readFileSync(path.join(outDir, "phone.js"), "utf8"), { ecmaVersion: 2017 });
  const { phoneCss } = require(path.join(root, "build", "phone", "css.js"));
  writeFileSync(path.join(outDir, "phone.css"), phoneCss());
  copyFileSync(
    path.join(root, "..", "runtime", "fonts", "Overpass-latin.woff2"),
    path.join(outDir, "overpass.woff2")
  );
  writeFileSync(
    path.join(outDir, "index.html"),
    '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n' +
      '    <meta name="viewport" content="width=device-width, initial-scale=1" />\n' +
      '    <meta name="referrer" content="no-referrer" />\n    <title>TizenShelf</title>\n' +
      '    <link rel="stylesheet" href="phone.css" />\n  </head>\n  <body>\n' +
      '    <div id="root"></div>\n    <script src="phone.js"></script>\n  </body>\n</html>\n'
  );
  return ["index.html", "phone.js", "phone.css", "overpass.woff2"];
}
