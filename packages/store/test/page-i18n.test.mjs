import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { englishStrings, languageFiles, missing } from "../scripts/translate-missing.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageDir = path.join(here, "..", "src", "page");
const langDir = path.join(pageDir, "lang");
const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");
const read = (file) => JSON.parse(readFileSync(path.join(langDir, file), "utf8"));
const names = (text) => [...text.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1]).sort();

test("one language file per TizenBrew locale but Klingon", () => {
  const files = readdirSync(langDir).filter((f) => f.endsWith(".json"));
  assert.equal(files.length, 27);
  const tizenbrew = [
    ..."ar-sa bs_BA cat cs da de el en es fi fr hr_HR hu it ja lt nl pl pt-br pt-pt ru sr_SP sr_SR th tr vi zh".split(
      " "
    )
  ].map((n) => n + ".json");
  assert.deepEqual(files.sort(), tizenbrew.sort());
});

test("the Traditional Chinese texts have no Simplified letters", () => {
  // The letters of the words that the store uses most, in the script of the mainland.
  const simplified = /[这为电视应还没开备检图测试发显请输录装队从]/;
  const found = Object.entries(read("zh.json")).filter(([, text]) => simplified.test(text));
  assert.deepEqual(found, []);
});

test("every language has every English key, no extras, and the same placeholders", async () => {
  const english = englishStrings();
  assert.deepEqual(
    read("en.json"),
    english,
    "lang/en.json is stale: run translate-missing.mjs --write-en"
  );
  assert.deepEqual(missing(english), {}, "keys missing: run translate-missing.mjs");
  for (const file of languageFiles()) {
    const dict = read(file);
    for (const key of Object.keys(dict)) {
      assert.ok(key in english, file + " has an unknown key " + key);
      assert.ok(dict[key].trim() !== "", file + " " + key + " is empty");
      assert.deepEqual(
        names(dict[key]),
        names(english[key]),
        file + " " + key + ": placeholders differ"
      );
      if (/plural/.test(english[key])) assert.match(dict[key], /other\s*\{/, file + " " + key);
    }
    // a language is listed only when it is complete
    assert.equal(Object.keys(dict).length, Object.keys(english).length, file);
  }
});

test("no screen draws user-visible text outside t()", () => {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".tsx")) scan(full);
    }
  };
  const SHOWN = ["aria-label", "title", "alt", "placeholder", "label"];
  const words = (text) => /\p{L}{2,}/u.test(text.replace(/TizenShelf/g, ""));
  const scan = (file) => {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.ES2020,
      true,
      ts.ScriptKind.TSX
    );
    const where = (node) =>
      path.relative(pageDir, file) +
      ":" +
      (source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    const visit = (node) => {
      // The unbuilt screens' stubs print their own name; the real screen replaces the stub.
      const stub = ts.isJsxText(node) && node.parent.openingElement.getText().includes("os-stub");
      if (ts.isJsxText(node) && !stub && words(node.text))
        found.push(where(node) + " text " + node.text.trim());
      if (ts.isJsxAttribute(node) && SHOWN.includes(node.name.getText()) && node.initializer) {
        const value = ts.isJsxExpression(node.initializer)
          ? node.initializer.expression
          : node.initializer;
        if (value && ts.isStringLiteralLike(value) && words(value.text))
          found.push(where(node) + " " + node.name.getText());
      }
      // {"text"} as a child
      if (
        ts.isJsxExpression(node) &&
        (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
      ) {
        const e = node.expression;
        if (e && ts.isStringLiteralLike(e) && words(e.text))
          found.push(where(node) + " literal " + e.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  };
  walk(pageDir);
  assert.deepEqual(found, [], "user-visible text outside t():\n" + found.join("\n"));
});

/**
 * The keys a source file names: each string that starts as a key does ("settings.", "fail.") or that
 * t() is given, also inside a choice or a table. `prefix`: the start of a key made at run time.
 */
function keysNamed(file, text, spaces) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
  const out = [];
  const visit = (node, given) => {
    // the argument of t(), through a choice: t(a ? "x" : "y")
    if (ts.isCallExpression(node)) {
      visit(node.expression, false);
      const t = node.expression.getText() === "t";
      node.arguments.forEach((arg, i) => visit(arg, t && i === 0));
      return;
    }
    if (ts.isConditionalExpression(node)) {
      visit(node.condition, false);
      visit(node.whenTrue, given);
      visit(node.whenFalse, given);
      return;
    }
    if (ts.isStringLiteralLike(node)) {
      const own = /^[a-z]\w*(\.[\w-]*)+$/i.test(node.text) && spaces.has(node.text.split(".")[0]);
      if (given || own) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const prefix = ts.isBinaryExpression(node.parent) && node.parent.left === node;
        out.push({ key: node.text, prefix, where: file + ":" + line });
      }
    }
    ts.forEachChild(node, (child) => visit(child, given && ts.isParenthesizedExpression(node)));
  };
  visit(source, false);
  return out;
}

test("every key the screens name has an English text", () => {
  const keys = Object.keys(englishStrings());
  const spaces = new Set(keys.map((key) => key.split(".")[0]));
  // strings that start as a key does and are not one: the TV privileges' names, a file's
  const OTHER = [
    "tv.audio",
    "tv.channel",
    "tv.display",
    "tv.inputdevice",
    "tv.window",
    "updater.js"
  ];
  const wrong = [];
  let seen = 0;
  for (const dir of ["page", "phone", "updater"]) {
    const top = path.join(here, "..", "src", dir);
    for (const name of readdirSync(top, { recursive: true })) {
      if (!/\.tsx?$/.test(name)) continue;
      const text = readFileSync(path.join(top, name), "utf8");
      for (const { key, prefix, where } of keysNamed(path.join(dir, name), text, spaces)) {
        seen += 1;
        const known = prefix ? keys.some((k) => k.startsWith(key)) : keys.includes(key);
        if (!known && !OTHER.includes(key)) wrong.push(where + " " + key);
      }
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(seen > 300, "the scan reads the screens");
  assert.deepEqual(
    keysNamed(
      "x.tsx",
      'const K = { a: "app.b" }; t(x ? "odd" : "app.c"); t("app." + y); f("odd")',
      new Set(["app"])
    ).map((k) => k.key),
    ["app.b", "odd", "app.c", "app."]
  );
});

test("every row of the health check has a title, whatever the service sends", () => {
  const keys = Object.keys(englishStrings());
  const health = readFileSync(path.join(here, "..", "src", "service", "health.ts"), "utf8");
  const ids = /interface HealthRow \{\s*id:([^;]*);/.exec(health)[1].match(/[\w-]+/g);
  assert.ok(ids.length > 8);
  // ("port" is never a row: with its port taken the service does not answer)
  for (const id of ids.filter((x) => x !== "port"))
    assert.ok(keys.includes("settings.health." + id), id);
});

test("every failure and health row has its help section", () => {
  const { FAIL_HELP, HEALTH_HELP } = require("../build/page/help-link.js");
  const doc = readFileSync(path.join(here, "..", "..", "..", "docs", "troubleshooting.md"), "utf8");
  // the ids the site gives the headings (GitHub's rule; a repeated heading would get "-1")
  const ids = [...doc.matchAll(/^#{2,4} (.+)$/gm)].map((m) =>
    m[1]
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/ /g, "-")
  );
  assert.equal(new Set(ids).size, ids.length, "no heading repeats another");
  // fail.title, fail.remove, fail.undo and fail.gone are titles: the code under them follows the cause
  const causes = Object.keys(read("en.json"))
    .filter(
      (key) =>
        key.startsWith("fail.") && !["title", "remove", "undo", "gone"].includes(key.slice(5))
    )
    .map((key) => key.slice(5));
  const health = readFileSync(path.join(here, "..", "src", "service", "health.ts"), "utf8");
  const rows = /interface HealthRow \{\s*id:([^;]*);/.exec(health)[1].match(/[\w-]+/g);
  const anchors = causes
    .map((key) => [key, FAIL_HELP[key]])
    .concat(rows.filter((id) => id !== "port").map((id) => [id, HEALTH_HELP[id]]));
  for (const [key, anchor] of anchors) assert.ok(ids.includes(anchor), key + " -> " + anchor);
});

test("the scan itself catches a literal", () => {
  const source = ts.createSourceFile(
    "x.tsx",
    'const a = <b title="Hello">Save {x}</b>;',
    ts.ScriptTarget.ES2020,
    true,
    ts.ScriptKind.TSX
  );
  let texts = 0;
  const visit = (n) => {
    if (ts.isJsxText(n) && /\p{L}{2,}/u.test(n.text)) texts++;
    ts.forEachChild(n, visit);
  };
  visit(source);
  assert.equal(texts, 1);
});

test("messages: values, plurals per language, fallbacks", async () => {
  const i18n = await import("../build/page/i18n.js");
  i18n.resetStrings();
  i18n.addStrings({
    "x.hi": "Hi {name}, {n}",
    "x.apps": "{count, plural, =0 {No apps} one {# app} other {# apps in {place}}}",
    "x.closed": "Closed on {day}. No more.",
    "x.only-en": "Only English",
    "common.back": "Back"
  });
  assert.equal(i18n.t("x.hi", { name: "Ann", n: 2 }), "Hi Ann, 2");
  assert.equal(i18n.t("x.hi", { name: "Ann" }), "Hi Ann, {n}");
  assert.equal(i18n.t("x.closed", { day: "nov. 30." }), "Closed on nov. 30. No more.");
  assert.equal(i18n.t("x.closed", { day: "Nov 30" }), "Closed on Nov 30. No more.");
  assert.equal(i18n.t("x.apps", { count: 0, place: "A" }), "No apps");
  assert.equal(i18n.t("x.apps", { count: 1, place: "A" }), "1 app");
  assert.equal(i18n.t("x.apps", { count: 5, place: "Den" }), "5 apps in Den");
  i18n.setLanguage("it");
  assert.equal(i18n.t("common.back"), "Indietro");
  assert.equal(i18n.t("x.only-en"), "Only English");
  assert.equal(i18n.t("x.missing"), "x.missing");
  const cats = (code, ns) => ns.map((n) => i18n.pluralCategory(code, n));
  assert.deepEqual(cats("ru", [1, 2, 5, 11, 21, 22, 111]), [
    "one",
    "few",
    "many",
    "many",
    "one",
    "few",
    "many"
  ]);
  assert.deepEqual(cats("pl", [1, 2, 5, 12, 22]), ["one", "few", "many", "many", "few"]);
  assert.deepEqual(cats("cs", [1, 3, 5]), ["one", "few", "other"]);
  assert.deepEqual(cats("hr", [1, 2, 5, 11]), ["one", "few", "other", "other"]);
  assert.deepEqual(cats("lt", [1, 2, 11, 21]), ["one", "few", "other", "one"]);
  assert.deepEqual(cats("ar", [0, 1, 2, 3, 11, 100]), [
    "zero",
    "one",
    "two",
    "few",
    "many",
    "other"
  ]);
  assert.deepEqual(cats("fr", [0, 1, 2]), ["one", "one", "other"]);
  assert.deepEqual(cats("it", [0, 1, 2]), ["other", "one", "other"]);
  assert.deepEqual(cats("ja", [1, 2]), ["other", "other"]);
  i18n.resetStrings();
});

test("language choice: tags, saved setting, the TV's locale, document direction", async () => {
  const i18n = await import("../build/page/i18n.js");
  const pick = i18n.pickLanguage;
  assert.deepEqual(
    [
      "it_IT",
      "en_GB",
      "pt_BR",
      "pt-PT",
      "pt",
      "ar_SA",
      "sr_RS",
      "sr-Latn-RS",
      "zh_TW",
      "zh_CN",
      "ca_ES",
      "hr",
      "tlh",
      "sv_SE",
      ""
    ].map(pick),
    [
      "it",
      "en",
      "pt-BR",
      "pt-PT",
      "pt-BR",
      "ar",
      "sr",
      "sr-Latn",
      "zh",
      "zh",
      "ca",
      "hr",
      "en",
      "en",
      "en"
    ]
  );
  const root = { lang: "", dir: "" };
  globalThis.document = { documentElement: root };
  globalThis.window = globalThis; // a TV browser has window; Node does not
  try {
    globalThis.tizen = {
      systeminfo: { getPropertyValue: (p, ok) => ok({ language: p === "LOCALE" ? "ar_SA" : "" }) }
    };
    let done = 0;
    i18n.detectTvLocale(() => done++);
    assert.equal(done, 1);
    i18n.applyLanguage("auto");
    assert.equal(i18n.language(), "ar");
    assert.equal(i18n.isRtl(), true);
    assert.deepEqual(root, { lang: "ar", dir: "rtl" });
    i18n.applyLanguage("de"); // an explicit choice wins over the TV
    assert.equal(i18n.language(), "de");
    assert.deepEqual(root, { lang: "de", dir: "ltr" });
    // The module keeps the last tag it read, so the test names the TV's locale instead of
    // relying on navigator.language (Node 18 has none, Node 21 and later do).
    globalThis.tizen = { systeminfo: { getPropertyValue: (p, ok) => ok({ language: "en_US" }) } };
    i18n.detectTvLocale();
    i18n.applyLanguage("auto");
    assert.equal(i18n.language(), "en");
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.tizen;
    i18n.setLanguage("en");
  }
});

test("right to left: the top bar and the start screen mirror, translated", async () => {
  const i18n = await import("../build/page/i18n.js");
  const { TopBar } = await import("../build/page/rail.js");
  const { StartFrame } = await import("../build/page/start-frame.js");
  const html = () =>
    render(h("div", null, [h(TopBar, { selected: "home" }), h(StartFrame, { reads: false })]));
  assert.match(html(), /class="os-brand" style="position:absolute;top:58px;left:96px;"/);
  i18n.setLanguage("ar");
  const rtl = html();
  assert.match(rtl, /class="os-brand" style="position:absolute;top:58px;right:96px;"/); // the mark on the right
  assert.match(rtl, /<span>الرئيسية<\/span>/);
  assert.match(rtl, /aria-label="بحث"/);
  assert.ok(rtl.includes(i18n.t("start.starting")));
  assert.notEqual(i18n.t("start.starting"), "Starting");
  i18n.setLanguage("en");
});

test("the stylesheet gets a right-to-left twin for every rule that names a side", async () => {
  const { mirrored, pageCss, repeatedTwins, rtlCss, shared } = await import("../build/page/css.js");
  // rules alike become one, unless a rule between them sets one of their properties
  assert.equal(
    shared(
      ".a{color:red}.b{margin:0}.c{color:red}.d{color:blue}.e{color:red}@media x{.f{top:0}}.g{margin-left:0}.h{margin:0}"
    ),
    ".a,.c{color:red}\n.b{margin:0}\n.d{color:blue}\n.e{color:red}\n@media x{.f{top:0}}\n.g{margin-left:0}\n.h{margin:0}"
  );
  // a twin written by hand that sets only what the build's twin sets is reported
  assert.deepEqual(
    repeatedTwins(
      ".a{margin-left:8px}html[dir=rtl] .a{margin:0 8px 0 0}.b{left:0}html[dir=rtl] .b{transform:scaleX(-1)}"
    ),
    ["html[dir=rtl] .a"]
  );
  assert.equal(
    mirrored(
      ".a,.b>*+*{margin-left:14px;color:red}.c{left:0;right:0;top:1px}.d{right:-8px}.e{text-align:left}.f{color:red}@font-face{src:url(x)}html[dir=rtl] .g{margin-left:0}.h{margin-left:auto;margin-right:auto;left:0}.i{left:0;width:1920px}"
    ),
    [
      "html[dir=rtl] .a,html[dir=rtl] .b>*+*{margin-right:14px;margin-left:0}",
      "html[dir=rtl] .d{left:-8px;right:auto}",
      "html[dir=rtl] .e{text-align:right}",
      "html[dir=rtl] .h{right:0;left:auto}"
    ].join("\n")
  );
  // the twins are a stylesheet of their own, which names <html> by its attribute alone
  assert.match(rtlCss(), /(^|\n)\[dir=rtl\] \.os-btn>\*\+\*\{margin-right:14px;margin-left:0\}/);
  assert.doesNotMatch(pageCss(), /margin-right:14px;margin-left:0/);
  assert.doesNotMatch(pageCss() + rtlCss(), /html\[dir=rtl\]/);
});

// A copy of i18n.js of its own, as the TV page has it (TIZENSHELF_PAGE set by the page build), so
// what it loads and the TV language it reads stay out of the copy the other tests share.
function pageI18n() {
  const file = require.resolve("../build/page/i18n.js");
  const shared = require.cache[file];
  delete require.cache[file];
  try {
    return require(file);
  } finally {
    require.cache[file] = shared;
  }
}

test("the TV page loads only the strings it shows, in English until they arrive", () => {
  const scripts = [];
  globalThis.TIZENSHELF_PAGE = true;
  globalThis.window = globalThis;
  globalThis.document = {
    documentElement: {},
    head: { appendChild: (el) => scripts.push(el) },
    createElement: () => ({})
  };
  try {
    const i18n = pageI18n();
    i18n.addStrings({ "x.hello": "Hello" });
    let draws = 0;
    const stop = i18n.onStrings(() => draws++);
    i18n.setLanguage("it");
    assert.deepEqual(
      scripts.map((s) => s.src),
      ["lang-it.js"]
    );
    assert.equal(i18n.stringsPending(), true, "the first screen waits for its strings");
    assert.equal(i18n.t("x.hello"), "Hello");
    i18n.setLanguage("en");
    i18n.setLanguage("it");
    assert.equal(scripts.length, 1, "a file is asked for once");
    // lang-it.js calls this as it runs
    globalThis.__osStrings("it", { "x.hello": "Ciao" });
    assert.equal(draws, 1);
    assert.equal(i18n.t("x.hello"), "Ciao");
    assert.equal(i18n.stringsPending(), false);
    // A file that fails to load leaves English, and the screen is drawn again all the same.
    i18n.setLanguage("de");
    assert.equal(scripts[1].src, "lang-de.js");
    scripts[1].onerror();
    assert.equal(draws, 2);
    assert.equal(i18n.t("x.hello"), "Hello");
    assert.equal(i18n.stringsPending(), false, "once shown, the page never waits again");
    stop();
    stop();
    globalThis.__osStrings("fr", {});
    assert.equal(draws, 2);
  } finally {
    delete globalThis.TIZENSHELF_PAGE;
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.__osStrings;
  }
});

test("the TV page turns right to left only once the right-to-left rules are there", () => {
  const added = [];
  globalThis.TIZENSHELF_PAGE = true;
  globalThis.window = globalThis;
  const html = {};
  globalThis.document = {
    documentElement: html,
    head: { appendChild: (el) => added.push(el) },
    createElement: () => ({})
  };
  try {
    const i18n = pageI18n();
    i18n.addStrings({ "x.hello": "Hello" });
    i18n.setLanguage("ar");
    assert.deepEqual(
      added.map((el) => el.href ?? el.src),
      ["page-rtl.css", "lang-ar-sa.js"]
    );
    globalThis.__osStrings("ar-sa", { "x.hello": "مرحبا" });
    // the words wait for the layout: English, left to right, the first screen held
    assert.equal(i18n.t("x.hello"), "Hello");
    assert.equal(html.dir, "ltr");
    assert.equal(i18n.isRtl(), false);
    assert.equal(i18n.stringsPending(), true);
    added[0].onload();
    assert.equal(i18n.t("x.hello"), "مرحبا");
    assert.equal(html.dir, "rtl");
    assert.equal(i18n.stringsPending(), false);
  } finally {
    delete globalThis.TIZENSHELF_PAGE;
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.__osStrings;
  }
});

test("a TV that cannot say its language leaves the browser's", () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: { language: "fr-FR" },
    configurable: true
  });
  globalThis.window = globalThis;
  try {
    for (const getPropertyValue of [
      (p, ok, fail) => fail(),
      () => {
        throw new Error("no systeminfo");
      }
    ]) {
      globalThis.tizen = { systeminfo: { getPropertyValue } };
      const i18n = pageI18n();
      let done = 0;
      i18n.detectTvLocale(() => done++);
      assert.equal(done, 1);
      i18n.applyLanguage("auto");
      assert.equal(i18n.language(), "fr");
    }
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
    delete globalThis.window;
    delete globalThis.tizen;
  }
});

test("messages with a brace left open stay as written; plural branches fall back to other, then nothing", async () => {
  const i18n = await import("../build/page/i18n.js");
  i18n.resetStrings();
  i18n.addStrings({
    "x.open": "Hi {name and more",
    "x.few": "{n, plural, one {# app}}",
    "x.other": "{n, plural, one {# app} other {# apps}}"
  });
  try {
    assert.equal(i18n.t("x.open", { name: "Ann" }), "Hi {name and more");
    assert.equal(i18n.t("x.few", { n: 3 }), "", "no branch for 3 and no other: nothing");
    assert.equal(i18n.t("x.other", { n: 3 }), "3 apps");
    const cats = (code, ns) => ns.map((n) => i18n.pluralCategory(code, n));
    assert.deepEqual(cats("hr", [22, 25]), ["few", "other"]);
    assert.deepEqual(cats("lt", [22, 15]), ["few", "other"]);
    assert.deepEqual(cats("no-such-code", [1, 2]), ["one", "other"], "counted as English");
  } finally {
    i18n.resetStrings();
  }
});

test("a language added at run time (the screen checker's pseudo language) shows its own strings, or English", async () => {
  const i18n = await import("../build/page/i18n.js");
  i18n.resetStrings();
  i18n.addStrings({ "x.hello": "Hello" });
  const own = {
    code: "xx",
    file: "xx",
    name: "Pseudo",
    rtl: false,
    plural: "one",
    dict: { "x.hello": "Hellooo" }
  };
  const bare = { code: "yy", file: "yy", name: "Bare", rtl: false, plural: "one" };
  i18n.LANGUAGES.push(own, bare);
  try {
    i18n.setLanguage("xx");
    assert.equal(i18n.t("x.hello"), "Hellooo");
    i18n.setLanguage("yy"); // no strings of its own anywhere
    assert.equal(i18n.t("x.hello"), "Hello");
  } finally {
    i18n.LANGUAGES.splice(i18n.LANGUAGES.indexOf(own), 2);
    i18n.resetStrings();
  }
});

test("the TV's language: a browser without tizen, a locale without a language, no window or navigator", async () => {
  const i18n = pageI18n();
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const browser = (language) =>
    Object.defineProperty(globalThis, "navigator", {
      value: language && { language },
      configurable: true
    });
  try {
    browser("it-IT");
    globalThis.window = {}; // a browser, not a TV
    i18n.detectTvLocale();
    i18n.applyLanguage("auto");
    assert.equal(i18n.language(), "it");
    globalThis.window = { tizen: { systeminfo: { getPropertyValue: (p, ok) => ok({}) } } };
    browser("de-DE");
    i18n.detectTvLocale();
    i18n.applyLanguage("auto");
    assert.equal(i18n.language(), "de", "a locale with no language leaves the browser's");
    delete globalThis.window;
    delete globalThis.navigator;
    let done = 0;
    i18n.detectTvLocale(() => done++);
    assert.equal(done, 0, "the same language: nothing to draw again");
    i18n.applyLanguage("auto");
    assert.equal(i18n.language(), "de", "nothing to read: the last known language stays");
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
    delete globalThis.window;
  }
});

test("the code of a TV that refuses installs carries its address after the #, or opens the help", () => {
  const { tvHelp, failHelp } = require("../build/page/help-link.js");
  const no = { takes: false, code: "SDB_CLOSED", restart: false, address: "10.0.0.50" };
  assert.equal(tvHelp(no), "https://tizenshelf.github.io/tizenshelf/tv/#10.0.0.50");
  assert.equal(tvHelp({ ...no, address: null }), failHelp("SDB_CLOSED"));
  assert.equal(tvHelp(null), failHelp("SDB_CLOSED"));
});
