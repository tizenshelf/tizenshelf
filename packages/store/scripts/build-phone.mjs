// SPDX-License-Identifier: GPL-3.0-only
// Bundles the phone page (src/phone, served to phones by the store service) into `outDir`:
// phone.js.gz as one IIFE for current browsers (ES2017, no ES5 lowering; the server sends it packed),
// phone.css from the tokens, the font and index.html. Phones run modern browsers; the TV page keeps its ES5 build.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { parse } from "acorn";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

/** Each language's file with the words of this page alone: all the store's are ten times the page. */
const ownWords = {
  name: "own-words",
  setup(build) {
    // (asked in a process of its own: this one may have the TV's screens loaded, with their words)
    const list =
      'require("./phone/views.js");' +
      'console.log(JSON.stringify(Object.keys(require("./page/i18n.js").sourceStrings())))';
    const own = JSON.parse(
      execFileSync(process.execPath, ["-e", list], {
        cwd: path.join(root, "build"),
        encoding: "utf8"
      })
    );
    build.onLoad({ filter: /[\\/]lang[\\/][^\\/]+\.json$/ }, ({ path: file }) => {
      const words = JSON.parse(readFileSync(file, "utf8"));
      const kept = own.filter((key) => key in words).map((key) => [key, words[key]]);
      return { contents: JSON.stringify(Object.fromEntries(kept)), loader: "json" };
    });
  }
};

/** Writes index.html, phone.js.gz, phone.css and the fonts into `outDir`; returns the file names. */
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
    minify: true,
    plugins: [ownWords]
  });
  const script = path.join(outDir, "phone.js");
  const text = readFileSync(script);
  parse(text.toString("utf8"), { ecmaVersion: 2017 });
  writeFileSync(script + ".gz", gzipSync(text, { level: 9 }));
  rmSync(script);
  const { phoneCss } = require(path.join(root, "build", "phone", "css.js"));
  writeFileSync(path.join(outDir, "phone.css"), phoneCss());
  for (const [from, to] of [
    ["Overpass-latin.woff2", "overpass.woff2"],
    ["Overpass-vietnamese.woff2", "overpass-vi.woff2"]
  ])
    copyFileSync(path.join(root, "..", "runtime", "fonts", from), path.join(outDir, to));
  writeFileSync(
    path.join(outDir, "index.html"),
    '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n' +
      '    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n' +
      '    <meta name="theme-color" content="#0d0c0b" />\n' +
      '    <meta name="referrer" content="no-referrer" />\n    <title>TizenShelf</title>\n' +
      '    <link rel="stylesheet" href="phone.css" />\n  </head>\n  <body>\n' +
      '    <div id="root"></div>\n    <script src="phone.js"></script>\n  </body>\n</html>\n'
  );
  return ["index.html", "phone.js.gz", "phone.css", "overpass.woff2", "overpass-vi.woff2"];
}
