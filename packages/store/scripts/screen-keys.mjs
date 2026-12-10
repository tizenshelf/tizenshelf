// SPDX-License-Identifier: GPL-3.0-only
// What one screens render depends on, as a key: a render whose key is in the verdict cache passed
// on exactly these inputs before, so verify-screens.mjs skips it. A key hashes
//   - the frame: every page module the shell loads for any screen (the import graph of the
//     ES modules in build/esm the page is bundled from, not entering a screen module), boot.js, index.html, the font, the mark,
//     preact, the checker (verify-screens.mjs, verify-layout.mjs, this file) and the tv-harness;
//   - the screen: the modules its route's screen module requires, transitively;
//   - the render: the fixture state, the language's strings (en.json for English and the long
//     test language, which is made from the English), the width and the text size;
//   - the stylesheet rules that can match it: a rule whose selector names only classes the state
//     drew last time (and rules that name no class). Style is global (any module's rule can reach
//     any screen), so this, not the module graph, decides which style changes a render sees.
// The classes come from the cache: a state with none recorded has no key and is always rendered.
// Anything the graph cannot read (a require that is not a plain string) makes every key new.
//   node screen-keys.mjs merge out.json in.json...   one cache from several (ci.yml, job required)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Bump when what a render checks changes in a way the hashed files do not show. */
export const CHECKER = "1";

const sha = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(typeof p === "string" ? p : p).update("\0");
  return h.digest("hex");
};

// (loaded where a module is read: CI merges the verdicts from this file alone, with no package
// installed)
const acorn = () => createRequire(import.meta.url)("acorn");

/**
 * The built page's import (or require) graph: module (absolute path) to the files it loads. A package
 * (preact) is a leaf, hashed by its resolved file. `dynamic` lists modules whose requires the graph
 * cannot read.
 */
export function requireGraph(buildDir) {
  const edges = new Map();
  const dynamic = [];
  const langDir = path.join(buildDir, "lang") + path.sep;
  const visit = (file) => {
    if (edges.has(file)) return;
    const out = [];
    edges.set(file, out);
    if (!file.startsWith(buildDir)) return;
    const text = readFileSync(file, "utf8");
    const local = createRequire(file);
    // an ES module's imports (the page is bundled from build/esm) and CommonJS requires
    const specs = [...text.matchAll(/\brequire\(([^)]*)\)/g)].map((m) => m[1].trim());
    if (/^(import|export)\b/m.test(text))
      for (const node of acorn().parse(text, { ecmaVersion: 2020, sourceType: "module" }).body)
        if (node.source) specs.push(JSON.stringify(node.source.value));
    if (/\bimport\(/.test(text)) specs.push("import()");
    for (const spec of specs) {
      const arg = /^"([^"]+)"$/.exec(spec);
      if (!arg) {
        dynamic.push(file);
        continue;
      }
      const target = local.resolve(arg[1]);
      // a language's strings are the render's language input (langHash), not code every screen
      // loads: lang/dicts.js requires them all, for Node
      if (target.startsWith(langDir) && target.endsWith(".json")) continue;
      out.push(target);
      visit(target);
    }
  };
  const walk = (dir) =>
    readdirSync(dir).forEach((n) => {
      const f = path.join(dir, n);
      if (statSync(f).isDirectory()) walk(f);
      else if (f.endsWith(".js")) visit(f);
    });
  walk(buildDir);
  return { edges, dynamic };
}

/** Every file reachable from `starts`, never entering a file in `stop` (unless it is a start). */
export function closure(edges, starts, stop = new Set()) {
  const seen = new Set();
  const todo = [...starts];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const g of edges.get(f) ?? []) if (!stop.has(g)) todo.push(g);
  }
  return seen;
}

/** The classes a selector needs present (inside :not() names nothing it needs). */
function needs(selector) {
  return [...selector.replace(/:not\([^)]*\)/g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(
    (m) => m[1]
  );
}

/**
 * The stylesheet as rules: { text, any: [[class, ...] per selector part] }. An at-rule block
 * (@media, @keyframes, @font-face) is one rule that every render sees.
 */
export function cssRules(css) {
  const rules = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) {
      if (css[j] === "{") depth += 1;
      else if (css[j] === "}") depth -= 1;
      j += 1;
    }
    const text = css.slice(i, j).trim();
    rules.push({ text, any: head.startsWith("@") ? null : head.split(",").map(needs) });
    i = j;
  }
  return rules;
}

/** The rules that can match a page whose elements carry only `classes`. */
export function relevantCss(rules, classes) {
  return rules
    .filter((r) => r.any === null || r.any.some((part) => part.every((c) => classes.has(c))))
    .map((r) => r.text)
    .join("\n");
}

/**
 * The parts every key needs, from the built page: `frame` (the hash every render shares),
 * `screenHash(route)` and `langHash(lang)`. `routes` maps a route name to its screen module (the
 * built file that registers it).
 */
export function keyParts({ root, buildDir, dist, routes, harnessCommit, extraFiles }) {
  const { edges, dynamic } = requireGraph(buildDir);
  const screenFiles = new Set(Object.values(routes));
  // a source map comment draws nothing: a build with maps (the coverage build) and one
  // without key the same
  const read = (f) =>
    !existsSync(f)
      ? "missing " + f
      : f.endsWith(".js")
        ? readFileSync(f, "utf8").replace(/\n\/\/# sourceMappingURL=\S*\s*$/, "\n")
        : readFileSync(f);
  // by path relative to `base`: the same files in another output folder or checkout hash the same
  const hashFiles = (files, base = root) =>
    sha(...[...files].sort().flatMap((f) => [path.relative(base, f), read(f)]));
  const starts = [...edges.keys()].filter((f) => f.startsWith(buildDir) && !screenFiles.has(f));
  // the frame: what loads with every screen. Modules no screen and no frame module requires (a
  // screen's own parts) are not frame: they join the screens that require them.
  const owned = new Set();
  for (const s of screenFiles) for (const f of closure(edges, [s])) owned.add(f);
  const frameStarts = starts.filter((f) => !owned.has(f));
  const frameSet = closure(edges, frameStarts, screenFiles);
  const scripts = path.join(root, "scripts");
  const frame = sha(
    CHECKER,
    dynamic.length ? "dynamic " + Date.now() : "",
    hashFiles([...frameSet].map((f) => f)),
    hashFiles([
      ...["verify-screens.mjs", "verify-layout.mjs", "screen-keys.mjs"].map((n) =>
        path.join(scripts, n)
      ),
      path.join(root, "..", "..", "scripts", "calibrate.mjs")
    ]),
    hashFiles(
      readdirSync(dist)
        .filter((n) => !/^(page\.js|page\.css|lang-.*\.js)$/.test(n))
        .map((n) => path.join(dist, n))
        .filter((f) => statSync(f).isFile()),
      dist
    ),
    hashFiles(extraFiles),
    harnessCommit
  );
  const screens = new Map();
  const screenHash = (route) => {
    if (!routes[route]) return sha("unknown route", route, String(Date.now()));
    if (!screens.has(route))
      screens.set(
        route,
        hashFiles([...closure(edges, [routes[route]])].filter((f) => !frameSet.has(f)))
      );
    return screens.get(route);
  };
  const langs = new Map();
  const langHash = (file) => {
    if (!langs.has(file)) {
      const json = path.join(root, "src", "page", "lang", file + ".json");
      const copy = path.join(buildDir, "lang", file + ".json");
      const built = path.join(dist, "lang-" + file + ".js");
      langs.set(
        file,
        sha(hashFiles([json, copy]), hashFiles(existsSync(built) ? [built] : [], dist))
      );
    }
    return langs.get(file);
  };
  return { frame, screenHash, langHash, frameSet, edges, dynamic };
}

/** The languages of a pull request's sweep: every script, the longest words, right to left. */
const PR_LANGS = ["en", "de", "ar", "ja", "ru", "el", "th", "fi"];
/**
 * What a sweep renders when nothing is picked by hand: everything (main, a release), or for a pull
 * request (--pr) the TV's own size at the smallest and largest text, in the languages most likely
 * to break a layout.
 */
export function matrix(pr, { langs, sizes, scales, pseudo }) {
  if (!pr) return { langs: [...langs, pseudo], sizes, scales };
  return {
    langs: [...langs.filter((l) => PR_LANGS.includes(l)), pseudo],
    sizes: ["1920"],
    scales: [Math.min(...scales), Math.max(...scales)]
  };
}

/** A render's key without its style part, and with it (null while no classes are recorded). */
export function renderKey(parts, { route, fxJson, lang, langFile, size, scale }) {
  // (the language's code too: the long test language is drawn from English's file)
  const strings = parts.langHash(langFile);
  return sha(parts.frame, parts.screenHash(route), strings, fxJson, lang, size, scale);
}
export const styleKey = (rules, classes) => sha(relevantCss(rules, classes));

/** The verdict cache: { checker, verdicts: { key: styleKey }, classes: { stateId: [class] } }. */
export function loadCache(file) {
  try {
    const c = JSON.parse(readFileSync(file, "utf8"));
    if (c.checker === CHECKER && c.verdicts && c.classes) return c;
  } catch {
    // none yet, or unreadable: start empty
  }
  return { checker: CHECKER, verdicts: {}, classes: {} };
}
/** Several caches as one (CI restores one per shard of the main branch's sweep). */
export function mergeCaches(caches) {
  const out = { checker: CHECKER, verdicts: {}, classes: {} };
  for (const c of caches) {
    Object.assign(out.verdicts, c.verdicts);
    for (const [id, list] of Object.entries(c.classes))
      out.classes[id] = [...new Set([...(out.classes[id] ?? []), ...list])].sort();
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "merge") {
  const [out, ...inputs] = process.argv.slice(3);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(mergeCaches(inputs.map(loadCache))));
}
