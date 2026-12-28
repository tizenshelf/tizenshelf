// SPDX-License-Identifier: GPL-3.0-only
// Bundles the store page (tsc has lowered src/page to ES5 in build/esm, as ES modules, so esbuild
// joins them in one scope, renames what is private to the page and drops what nothing uses; the
// tests load the CommonJS copy in build/page) into dist: boot.js (starts
// the service first thing) and page.js as external IIFEs, page.css and page-rtl.css (its
// right-to-left twins) from the tokens, the font and the mark, and each language's strings as
// lang-<file>.js, which the page loads for the language it shows (i18n.ts). The build fails when a
// script is not ES5 or the stylesheet uses what Chromium 47 lacks.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { build, transform } from "esbuild";
import { words } from "../../runtime/scripts/words.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const FORBIDDEN_CSS = [
  /var\(/,
  /display:\s*grid/,
  /\bgap:/,
  /backdrop-filter/,
  /position:\s*sticky/
];

/** The strings the update screen shows. */
const UPDATER_WORDS =
  /^(updater\.|offer\.|ask\.|app\.ready$|fail\.|app\.step\.(download|verify|pack|sign|install|remove)$|app\.version$|start\.retry$|tv\.title$|notice\.failed$)/;

/**
 * The classes `css` styles that no script names: a rule left behind by a screen that changed. A
 * class counts as named when it stands in a script as a whole word, as in `class="hm-card f"`.
 */
export function unusedClasses(css, scripts) {
  const selectors = css.replace(/\{[^{}]*\}/g, "\n");
  const names = new Set(Array.from(selectors.matchAll(/\.(-?[A-Za-z_][\w-]*)/g), (m) => m[1]));
  return [...names].filter(
    (name) => !new RegExp("(^|[^\\w-])" + name + "($|[^\\w-])").test(scripts)
  );
}

/** The other languages' strings as scripts the page loads: `__osStrings(file, dict)`. */
function writeLanguages(outDir) {
  const { LANGUAGES } = require(path.join(root, "build", "page", "lang", "index.js"));
  const names = [];
  for (const lang of LANGUAGES) {
    if (lang.code === "en") continue;
    const dict = readFileSync(path.join(root, "src", "page", "lang", lang.file + ".json"), "utf8");
    // JSON allows U+2028 and U+2029 in strings; ES5 does not.
    const text = (
      "__osStrings(" +
      JSON.stringify(lang.file) +
      "," +
      JSON.stringify(JSON.parse(dict)) +
      ");\n"
    ).replace(/[\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16));
    parse(text, { ecmaVersion: 5 });
    const name = "lang-" + lang.file + ".js";
    writeFileSync(path.join(outDir, name), text);
    names.push(name);
  }
  return names;
}

/**
 * Keeps the stylesheet out of page.js: page.css carries it (built below from the same addCss calls),
 * so in the bundle css.js is a no-op and every top-level `addCss(...)` statement is dropped.
 */
const cssOutOfScript = {
  name: "css-out-of-script",
  setup(b) {
    b.onLoad({ filter: /[\\/]build[\\/]esm[\\/].*\.js$/ }, (args) => {
      if (/[\\/]build[\\/]esm[\\/]css\.js$/.test(args.path))
        return { contents: "export function addCss() {}", loader: "js" };
      let text = readFileSync(args.path, "utf8");
      if (!text.includes("addCss")) return undefined;
      const calls = parse(text, { ecmaVersion: 2015, sourceType: "module" }).body.filter(
        (node) =>
          node.type === "ExpressionStatement" &&
          node.expression.type === "CallExpression" &&
          node.expression.callee.name === "addCss"
      );
      for (const node of calls.reverse()) text = text.slice(0, node.start) + text.slice(node.end);
      return { contents: text, loader: "js" };
    });
  }
};

/**
 * Bundles the page from `entry` (the page's own build/esm/index.js, or a module that imports it)
 * into `outfile` as shipped: ES5, minified, without the stylesheet. Returns the modules it holds.
 */
export async function bundlePage(entry, outfile, names = false) {
  const { metafile } = await build({
    entryPoints: [entry],
    outfile: outfile,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es5",
    // preact's "module" build is ES2015; its "main" build is ES5.
    mainFields: ["main"],
    // The dictionaries stay out of page.js (i18n.ts loads lang-<file>.js instead).
    define: { TIZENSHELF_PAGE: "true" },
    plugins: [cssOutOfScript],
    // tsc imports its ES5 helpers (__assign, __awaiter) from tslib (tsconfig.page.json), so the page
    // holds one copy of each instead of one per module; the ES module build lets esbuild drop the rest.
    alias: { tslib: require.resolve("tslib/tslib.es6.mjs") },
    // (an entry outside the repo, such as the screen checker's, finds preact here too)
    nodePaths: [path.join(root, "..", "..", "node_modules")],
    logLevel: "warning",
    legalComments: "none",
    minifyWhitespace: true,
    minifySyntax: true,
    // (a benchmark keeps the functions' names, so a profile says which one ran)
    minifyIdentifiers: !names,
    metafile: true
  });
  const text = readFileSync(outfile, "utf8");
  parse(text, { ecmaVersion: 5 });
  // One character past U+00FF and the engine keeps the whole script in two bytes a character.
  // esbuild writes such characters as escapes, but not those in a regular expression.
  const wide = /[^\0-\xff]/.exec(text)?.[0];
  if (wide) throw new Error("page.js holds " + wide + ": write it as an escape (\\uXXXX)");
  return Object.keys(metafile.inputs).map((f) => path.resolve(f));
}

/**
 * Writes boot.js, page.js, updater.js, scale.js, page.css, page-rtl.css, overpass.woff2, overpass-vi.woff2,
 * start.css, index.html and lang-*.js into `outDir`;
 * returns the file names. `names` keeps the page's function names (smooth.mjs's profiles).
 */
export async function buildPage(outDir, { names = false } = {}) {
  mkdirSync(outDir, { recursive: true });
  await bundlePage(
    path.join(root, "build", "esm", "index.js"),
    path.join(outDir, "page.js"),
    names
  );
  // The first script: starts the service while page.js is still being read (boot.ts).
  await build({
    entryPoints: [path.join(root, "build", "esm", "boot.js")],
    outfile: path.join(outDir, "boot.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es5",
    logLevel: "warning",
    charset: "utf8",
    legalComments: "none",
    minify: true,
    define: { TIZENSHELF_WORDS: words((key) => /^start\.app/.test(key)) }
  });
  parse(readFileSync(path.join(outDir, "boot.js"), "utf8"), { ecmaVersion: 5 });

  // The update screen, loaded only when there is one to show (boot.ts), and by the updater app.
  await build({
    entryPoints: [path.join(root, "build", "updater", "index.js")],
    outfile: path.join(outDir, "updater.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es5",
    charset: "utf8",
    logLevel: "warning",
    legalComments: "none",
    minify: true,
    define: { TIZENSHELF_WORDS: words((key) => UPDATER_WORDS.test(key)) }
  });
  parse(readFileSync(path.join(outDir, "updater.js"), "utf8"), { ecmaVersion: 5 });
  const { CSS } = require(path.join(root, "build", "updater", "screen.js"));
  for (const pattern of FORBIDDEN_CSS) {
    if (pattern.test(CSS)) throw new Error("updater.js styles what Chromium 47 lacks: " + pattern);
  }

  const { pageCss, rtlCss } = require(path.join(root, "build", "page", "css.js"));
  // Every module that adds CSS at load: the screens, and the shell (notice, start) that wraps them.
  require(path.join(root, "build", "page", "screens", "index.js"));
  require(path.join(root, "build", "page", "shell.js"));
  // page.css, and page-rtl.css with the twins of its rules for a right-to-left language (i18n.ts),
  // minified for the oldest engine the store runs on: no colour or syntax Chromium 47 lacks
  const sheets = { "page.css": pageCss(), "page-rtl.css": rtlCss() };
  const scripts = ["page.js", "boot.js"].map((f) => readFileSync(path.join(outDir, f), "utf8"));
  for (const name in sheets) {
    const { code: css } = await transform(sheets[name], {
      loader: "css",
      minify: true,
      target: "chrome47"
    });
    for (const pattern of FORBIDDEN_CSS) {
      if (pattern.test(css))
        throw new Error(name + " uses something Chromium 47 lacks: " + pattern);
    }
    const unused = unusedClasses(
      css,
      scripts.join("\n") + readFileSync(path.join(root, "widget", "index.html"), "utf8")
    );
    if (unused.length > 0)
      throw new Error(name + " styles classes no script uses: " + unused.join(" "));
    writeFileSync(path.join(outDir, name), css);
  }
  for (const [from, to] of [
    ["Overpass-latin.woff2", "overpass.woff2"],
    ["Overpass-vietnamese.woff2", "overpass-vi.woff2"]
  ])
    copyFileSync(path.join(root, "..", "runtime", "fonts", from), path.join(outDir, to));
  // the start screen of a site mod whose start the store takes over (app-start.ts)
  copyFileSync(
    path.join(root, "..", "runtime", "dist", "start.css"),
    path.join(outDir, "start.css")
  );
  // (scale.js: the thread pictures are scaled on, art.tsx)
  for (const name of ["index.html", "scale.js"])
    copyFileSync(path.join(root, "widget", name), path.join(outDir, name));
  parse(readFileSync(path.join(outDir, "scale.js"), "utf8"), { ecmaVersion: 5 });
  const languages = writeLanguages(outDir);
  return [
    "boot.js",
    "page.js",
    "updater.js",
    "scale.js",
    "page.css",
    "page-rtl.css",
    "overpass.woff2",
    "overpass-vi.woff2",
    "start.css",
    "index.html"
  ].concat(languages);
}
