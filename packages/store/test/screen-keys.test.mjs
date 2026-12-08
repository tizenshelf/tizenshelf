// SPDX-License-Identifier: GPL-3.0-only
// The screens check's render keys: which style rules a state can see, the module closure, the cache.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  closure,
  cssRules,
  keyParts,
  loadCache,
  matrix,
  mergeCaches,
  relevantCss,
  renderKey,
  requireGraph,
  styleKey
} from "../scripts/screen-keys.mjs";

test("a state sees the style rules its classes can match, and every rule that names no class", () => {
  const rules = cssRules(
    "html,body{margin:0}.a{color:red}.a .b,.c{top:0}.d:not(.e){left:0}@media (x){.z{top:1px}}" +
      "@keyframes k{0%{opacity:0}}html[dir=rtl] .a{right:0}"
  );
  assert.equal(rules.length, 7);
  const seen = (...c) => relevantCss(rules, new Set(c));
  assert.equal(seen(), "html,body{margin:0}\n@media (x){.z{top:1px}}\n@keyframes k{0%{opacity:0}}");
  assert.match(seen("a"), /\.a\{color:red\}/);
  assert.match(seen("a"), /html\[dir=rtl\] \.a/);
  assert.doesNotMatch(seen("a"), /\.a \.b/, "needs b too");
  assert.match(seen("c"), /\.a \.b,\.c/, "one part of a list is enough");
  assert.match(seen("d"), /\.d:not/, "a class inside :not() is not needed");
  assert.notEqual(styleKey(rules, new Set(["a"])), styleKey(rules, new Set(["c"])));
});

test("a module closure stops at the files it is told to", () => {
  const edges = new Map([
    ["i", ["s", "k"]],
    ["s", ["v"]],
    ["v", ["k"]],
    ["k", []]
  ]);
  assert.deepEqual([...closure(edges, ["i"], new Set(["s"]))].sort(), ["i", "k"]);
  assert.deepEqual([...closure(edges, ["s"])].sort(), ["k", "s", "v"]);
});

test("the cache: a missing or foreign file starts empty, shards merge", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(loadCache(path.join(dir, "none.json")).verdicts, {});
  writeFileSync(path.join(dir, "old.json"), JSON.stringify({ checker: "0", verdicts: { x: "y" } }));
  assert.deepEqual(loadCache(path.join(dir, "old.json")).verdicts, {});
  const merged = mergeCaches([
    { verdicts: { a: "1" }, classes: { s: ["x"] } },
    { verdicts: { b: "2" }, classes: { s: ["w", "x"], t: ["z"] } }
  ]);
  assert.deepEqual(merged.verdicts, { a: "1", b: "2" });
  assert.deepEqual(merged.classes, { s: ["w", "x"], t: ["z"] });
});

test("the shards' verdicts merge from the tool's file alone, with no package installed", (t) => {
  // as CI's verdicts job runs it: only the scripts checked out, nothing to import from
  const dir = mkdtempSync(path.join(tmpdir(), "keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tool = path.join(dir, "screen-keys.mjs");
  copyFileSync(fileURLToPath(new URL("../scripts/screen-keys.mjs", import.meta.url)), tool);
  const checker = loadCache(path.join(dir, "none.json")).checker;
  for (const [name, key] of [
    ["a", "x"],
    ["b", "y"]
  ])
    writeFileSync(
      path.join(dir, name + ".json"),
      JSON.stringify({ checker, verdicts: { [key]: "1" }, classes: {} })
    );
  const out = path.join(dir, "out", "screens.json");
  execFileSync(process.execPath, [
    tool,
    "merge",
    out,
    path.join(dir, "a.json"),
    path.join(dir, "b.json")
  ]);
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")).verdicts, { x: "1", y: "1" });
});

test("a render's key follows what it loads, not the folder it is served from", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    "build/page/app.js":
      'require("./kit.js"); require("./screens/a.js"); require("./lang/dicts.js");',
    "build/page/lang/dicts.js": 'require("./it.json");',
    "build/page/lang/it.json": "{}",
    "build/page/kit.js": "",
    "build/page/screens/a.js": 'require("../kit.js"); require("../a-part.js");',
    "build/page/a-part.js": "",
    "src/page/lang/it.json": "{}",
    "scripts/verify-screens.mjs": ""
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  const parts = (out) => {
    mkdirSync(path.join(dir, out), { recursive: true });
    writeFileSync(path.join(dir, out, "service.js"), "s");
    return keyParts({
      root: dir,
      buildDir: path.join(dir, "build", "page"),
      dist: path.join(dir, out),
      routes: { a: path.join(dir, "build", "page", "screens", "a.js") },
      harnessCommit: "c",
      extraFiles: []
    });
  };
  const one = parts("out-1");
  const two = parts("out-2");
  assert.equal(one.frame, two.frame);
  assert.ok(one.frameSet.has(path.join(dir, "build", "page", "kit.js")));
  // a screen's own part is not frame: a change to it reaches only that screen
  assert.ok(!one.frameSet.has(path.join(dir, "build", "page", "a-part.js")));
  const before = one.screenHash("a");
  writeFileSync(path.join(dir, "build", "page", "a-part.js"), "changed");
  const three = parts("out-1");
  assert.equal(three.frame, one.frame);
  assert.notEqual(three.screenHash("a"), before);
  assert.equal(one.langHash("it"), two.langHash("it"));
  // a language's strings reach only its own renders, though a frame module requires them
  const lang = one.langHash("it");
  writeFileSync(path.join(dir, "build", "page", "lang", "it.json"), '{"a":"b"}');
  const four = parts("out-1");
  assert.equal(four.frame, one.frame);
  assert.notEqual(four.langHash("it"), lang);
});

test("the graph follows an ES module's imports, as the page is bundled from them", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "keys-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    "index.js": '// from "nothing" in a comment\nimport "./screens/a";\nexport { k } from "./kit";',
    "kit.js": "export var k = 1;",
    "screens/a.js": 'import { k } from "../kit";\nexport * from "../a-part";',
    "a-part.js": "export var p = 2;"
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  const { edges, dynamic } = requireGraph(dir);
  const at = (f) => path.join(dir, f);
  assert.deepEqual(edges.get(at("index.js")), [at("screens/a.js"), at("kit.js")]);
  assert.deepEqual(edges.get(at("screens/a.js")), [at("kit.js"), at("a-part.js")]);
  assert.deepEqual(dynamic, []);
});

test("a pull request renders part of the matrix, main and a release all of it", () => {
  const { code, ...has } = {
    code: readFileSync(new URL("../src/page/lang/index.ts", import.meta.url), "utf8"),
    sizes: ["1920", "1280"],
    scales: [100, 115, 130],
    pseudo: "xl"
  };
  const langs = [...code.matchAll(/code: "([^"]+)"/g)].map((m) => m[1]);
  const pr = matrix(true, { ...has, langs });
  assert.deepEqual(pr.langs.sort(), ["ar", "de", "el", "en", "fi", "ja", "ru", "th", "xl"]);
  assert.deepEqual([pr.sizes, pr.scales], [["1920"], [100, 130]]);
  assert.deepEqual(matrix(false, { ...has, langs }), {
    langs: [...langs, "xl"],
    sizes: has.sizes,
    scales: has.scales
  });
});

test("no two renders share a key: one that passed never stands for another", () => {
  const parts = { frame: "f", screenHash: () => "s", langHash: (file) => file };
  const keys = [];
  // (the long test language is drawn from English's file)
  for (const [lang, langFile] of Object.entries({ en: "en", xl: "en", de: "de" }))
    for (const size of ["1920", "1280"])
      for (const scale of ["100", "115", "130"])
        keys.push(renderKey(parts, { route: "r", fxJson: "{}", lang, langFile, size, scale }));
  assert.equal(new Set(keys).size, 18);
});
