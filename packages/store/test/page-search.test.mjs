import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { applyKey } from "../build/page/search-keyboard.js";
import { filtersOf, matchIn, searchEntries } from "../build/page/search-model.js";
import { qrPath } from "../build/page/search-qr.js";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

const entry = (id, name, category, summary, more) => ({
  id,
  name,
  category,
  summary,
  badge: "reviewed",
  author: { name: "someone", confirmed: true },
  ...more
});
const app = (entryId, o) => ({
  entryId,
  packageId: entryId + "pkg",
  version: "1.0.0",
  counter: 1,
  status: "installed",
  policy: "auto",
  installedAt: "2026-12-01T20:58:00Z",
  updateVersion: null,
  ...o
});
const state = {
  apps: [
    app("a", { version: "1.8.2", updateVersion: "1.9.0", status: "installing" }),
    app("b", { updateVersion: "2.0.0", status: "installing" }),
    app("c", {
      version: "10.9.6",
      previous: { version: "10.9.4", counter: 1, sha256: "x", expires: "2026-12-08T00:00:00Z" }
    }),
    app("d", { updateVersion: "1.1.0", policy: "ask" }),
    app("e", {})
  ],
  queue: [
    { entryId: "a", kind: "update", reason: "auto", state: "running", percent: 64 },
    { entryId: "b", kind: "update", reason: "auto", state: "queued" }
  ],
  catalog: {
    entries: [
      entry("a", "Alpha", "video", "Plays things"),
      entry("b", "Beta", "audio", "Podcasts"),
      entry("c", "Gamma", "video", "Pod player"),
      entry("d", "Delta", "tools", "x"),
      entry("e", "Epsilon", "games", "x")
    ],
    fetchedAt: "",
    expires: "",
    stale: false
  },
  settings: { quietStart: "23:30", quietEnd: "07:00" }
};

test("search ranks the name's start, a word, a tag, then the rest", () => {
  const list = [
    entry("s", "Summary Pod", "audio", "x"),
    entry("w", "Big Podcasts", "audio", "x"),
    entry("t", "Tagged", "audio", "x", { tags: ["podcast"] }),
    entry("m", "Middle", "audio", "plays a pod now"),
    entry("p", "Pod Player", "audio", "x"),
    entry("n", "None", "audio", "x")
  ];
  assert.deepEqual(
    searchEntries(list, "pod").map((e) => e.id),
    ["p", "w", "s", "t", "m"]
  );
  // accents folded both ways, words anywhere
  assert.deepEqual(
    searchEntries([entry("c", "Café", "tools", "x")], "cafe").map((e) => e.id),
    ["c"]
  );
  assert.deepEqual(
    searchEntries(list, "pod now").map((e) => e.id),
    ["m"]
  );
  // no query: every entry, reviewed ones first, then by name
  const all = searchEntries(
    [
      entry("z", "Zed", "video", "x"),
      entry("c", "Alpha", "video", "x", { badge: "community" }),
      entry("b", "Beta", "games", "x")
    ],
    "  "
  );
  assert.deepEqual(
    all.map((e) => e.id),
    ["b", "z", "c"]
  );
  assert.deepEqual(filtersOf(all), [
    { id: "games", n: 1 },
    { id: "video", n: 2 }
  ]);
  assert.deepEqual(matchIn("Pod Player", "PLA"), [4, 7]);
  assert.equal(matchIn("Pod", ""), null);
  // names whose letters come apart or lose their accents when folded: the part that matches
  for (const [name, query, part] of [
    ["한국 TV", "tv", "TV"],
    ["ガイド Player", "player", "Player"],
    ["한국 TV", "국", "국"],
    ["Cafe\u0301 Pod", "cafe", "Cafe\u0301"],
    ["Cafe\u0301 Pod", "pod", "Pod"],
    ["Café Pod", "pod", "Pod"],
    ["İzle TV", "tv", "TV"]
  ])
    assert.equal(name.slice(...matchIn(name, query)), part, name + " / " + query);
  assert.equal(applyKey("po", "d"), "pod");
  assert.equal(applyKey("pod", "delete"), "po");
  assert.equal(applyKey("a", "space"), "a ");
  assert.equal(applyKey("a ", "space"), "a ");
  assert.equal(applyKey("abc", "clear"), "");
});

test("the QR encodes the phone URL as a real symbol", () => {
  const q = qrPath("http://192.0.2.14:2792/p?c=K7F2");
  assert.ok(q.n >= 21 && (q.n - 21) % 4 === 0);
  assert.match(q.d, /^M\d+ \d+h1v1h-1z/);
  // finder pattern: top-left 7x7 has its corner module dark
  assert.ok(q.d.startsWith("M0 0h1v1h-1z"));
});

test("search shows every app, the phone's address and code, and no title", async () => {
  await import("../build/page/screens/index.js");
  const { SearchView, addressOf, codeText } = await import("../build/page/search-view.js");
  const { t } = await import("../build/page/i18n.js");
  const phone = { url: "http://192.0.2.14:2792/", code: "482913", paired: 0 };
  const search = render(h(SearchView, { state, phone }));
  // a path of "/" is left out; a long address breaks after its dots and slashes
  assert.equal(addressOf("http://192.0.2.14:2792/"), "192.0.2.14:2792");
  assert.equal(addressOf("http://192.0.2.14:2792/p/x/"), "192.0.2.14:2792/p/x");
  assert.equal(codeText("482913"), "482 913");
  assert.match(search, /482 913/);
  assert.doesNotMatch(search, /http:\/\/192/);
  for (const name of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"])
    assert.match(search, new RegExp(name));
  assert.match(search, /chip-all/);
  assert.doesNotMatch(search, /No apps yet|keep typing/);
  const paired = render(h(SearchView, { state, phone: { ...phone, paired: 1 } }));
  assert.ok(paired.includes(t("search.phoneOn")));
  assert.doesNotMatch(paired, /482 913/);
  const typed = render(h(SearchView, { state, phone: null, start: { query: "pod" } }));
  assert.match(typed, /Beta/);
  assert.doesNotMatch(typed, /Delta/);
  const none = render(h(SearchView, { state, phone: null, start: { query: "zzz" } }));
  assert.ok(none.includes(t("search.none", { q: "zzz" })));
  const inGames = render(
    h(SearchView, { state, phone: null, start: { query: "pod", filter: "games" } })
  );
  assert.ok(inGames.includes(t("search.elsewhere", { n: 2 })));
});

test("a result row ends in its state, not in a button's verb", async () => {
  await import("../build/page/screens/index.js");
  const { SearchView } = await import("../build/page/search-view.js");
  const { t } = await import("../build/page/i18n.js");
  const search = render(h(SearchView, { state, phone: null }));
  const row = (id) => search.split('id="f-hit-' + id + '"')[1].split('id="f-hit-')[0];
  assert.match(row("d"), new RegExp('class="st due">' + t("common.updateAvailable") + "<"));
  // The update screen's style sheet is on the same page: a class it styles would move the text
  // to the screen's corner (seen on a TV, where `up` was pinned by `.up{position:fixed}`).
  const { CSS } = await import("../build/updater/screen.js");
  // only a class that starts a selector can match by itself
  const taken = new Set(
    CSS.match(/(?:^|[},])\.[a-z][\w-]*/g).map((name) => name.replace(/^.?\./, ""))
  );
  const used = search
    .match(/class="[^"]*"/g)
    .join(" ")
    .match(/[a-z][\w-]*/g);
  assert.deepEqual(
    used.filter((name) => name !== "class" && taken.has(name)),
    []
  );
  assert.match(row("e"), new RegExp('class="st">' + t("common.installed") + "<"));
});

// Drives the handlers: renders once while recording every vnode, then calls each item's onSelect.
async function press(vnodeRoot, ids) {
  const { options } = require("preact");
  const seen = [];
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && v.props.id && v.props.onSelect) seen.push(v.props);
    if (before) before(v);
  };
  render(vnodeRoot);
  options.vnode = before;
  for (const id of ids) {
    const found = seen.filter((p) => p.id === id).pop();
    assert.ok(found, "no item " + id);
    found.onSelect();
  }
  return seen.map((p) => p.id);
}

test("search handlers: keys type, a result opens and keeps the query", async () => {
  await import("../build/page/screens/index.js");
  const { SearchView } = await import("../build/page/search-view.js");
  const { router } = await import("../build/page/router.js");
  router.go("search");
  const ids = await press(h(SearchView, { state, phone: null }), [
    "kb-q",
    "kb-space",
    "kb-delete",
    "kb-clear"
  ]);
  assert.ok(ids.includes("kb-p") && ids.includes("kb-0"));
  await press(h(SearchView, { state, phone: null, start: { query: "pod" } }), ["hit-b"]);
  assert.deepEqual(router.current(), { name: "app", params: { id: "b" } });
  router.back();
  assert.equal(router.current().params.q, "pod");
  assert.equal(router.current().params.at, "b");
  // "show all" after no match, with and without matches under another filter
  await press(h(SearchView, { state, phone: null, start: { query: "zzz" } }), ["search-show"]);
  await press(h(SearchView, { state, phone: null, start: { query: "pod", filter: "games" } }), [
    "search-show"
  ]);
  // the row of unreviewed apps the query would find leads to where they are turned on
  const hidden = {
    ...state,
    catalog: { ...state.catalog, hidden: [entry("h", "Podium", "audio", "x")] }
  };
  await press(h(SearchView, { state: hidden, phone: null, start: { query: "pod" } }), [
    "hit-hidden"
  ]);
  assert.deepEqual(router.current(), { name: "settings", params: { pane: "unreviewed" } });
  router.go("home");
});

test("the phone's code is worked out after Search's first frame, and kept for the next visit", async () => {
  const { Qr } = await import("../build/page/search-qr.js");
  const preact = require("preact");
  const qr = h(Qr, { text: "http://192.0.2.14:2792/#482913", size: 200 });
  assert.doesNotMatch(render(qr), /<path/, "the first frame has the plate only");
  globalThis.document = fakeDocument();
  try {
    const box = globalThis.document.createElement("div");
    preact.render(qr, box);
    const path = () => box.firstChild.firstChild;
    await until(() => path(), "the code is drawn");
    assert.match(path().getAttribute("d"), /^M0 0h1v1h-1z/);
    preact.render(null, box);
  } finally {
    delete globalThis.document;
  }
  assert.match(render(qr), /<path[^>]*d="M0 0h1v1h-1z/, "opened again: drawn at once");
  // worked out while Home rested: Search's first frame has it
  const { keepQr } = await import("../build/page/search-qr.js");
  keepQr("http://192.0.2.14:2792/#111111");
  const rested = h(Qr, { text: "http://192.0.2.14:2792/#111111", size: 200 });
  assert.match(render(rested), /<path[^>]*d="M0 0h1v1h-1z/);
});

test("a query longer than its line shows its end after an ellipsis", async () => {
  const { Query } = await import("../build/page/search-view.js");
  const preact = require("preact");
  // the line is 400 px wide, a character 20 px
  const doc = fakeDocument((el) => {
    Object.defineProperty(el, "clientWidth", { value: 400 });
    Object.defineProperty(el, "scrollWidth", { get: () => el.textContent.length * 20 });
  });
  globalThis.document = doc;
  try {
    const box = doc.createElement("div");
    preact.render(h(Query, { text: "abcdefghijklmnopqrstuvwxyz0123456789" }), box);
    // each cut renders again until the line fits
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(box.firstChild.textContent, "…" + "lmnopqrstuvwxyz0123456789".slice(-19));
    preact.render(h(Query, { text: "short" }), box);
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(box.firstChild.textContent, "short");
  } finally {
    delete globalThis.document;
  }
});
