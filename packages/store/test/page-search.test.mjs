import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { applyKey } from "../build/page/search-keyboard.js";
import {
  completed,
  keepSearched,
  lastSearched,
  searchEntries
} from "../build/page/search-model.js";
import { qrPath } from "../build/service/qr.js";
import { replaceShared } from "../build/page/state.js";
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

const ids = (list) => list.map((e) => e.id);

test("search finds words by their start, the best match first", () => {
  const list = [
    entry("s", "Summary Pod", "audio", "x"),
    entry("w", "Big Podcasts", "audio", "x"),
    entry("t", "Tagged", "audio", "x", { tags: ["podcast"] }),
    entry("m", "Middle", "audio", "plays a pod now"),
    entry("p", "Pod Player", "audio", "x"),
    entry("tizenshelf", "Pod Store", "tools", "x"),
    entry("n", "Tripod", "video", "x")
  ];
  // the name's start, a word of it, a tag; inside a word or in the summary only is no match; the
  // store's own entry is last
  assert.deepEqual(ids(searchEntries(list, "pod")), ["p", "w", "s", "t", "tizenshelf"]);
  assert.deepEqual(ids(searchEntries(list, "p")), ["p", "w", "s", "t", "tizenshelf"]);
  // a category, by its id or its name in the page's language
  assert.deepEqual(ids(searchEntries(list, "vid")), ["n"]);
  assert.deepEqual(ids(searchEntries(list, "film", (c) => (c === "video" ? "Filme" : c))), ["n"]);
  // what only the author or the summary has is found when nothing else is
  assert.deepEqual(ids(searchEntries(list, "pod now")), ["m"]);
  assert.equal(searchEntries(list, "someone").length, list.length);
  assert.deepEqual(searchEntries(list, "zz"), []);
  // accents folded both ways, a tag's second word, a name with a sign in it, another script
  const more = [
    entry("c", "Caf\u00e9", "tools", "x", { tags: ["live-tv"] }),
    entry("f", "FAKE-08", "games", "x"),
    entry("k", "\ud55c\uad6d TV", "video", "x")
  ];
  for (const [query, found] of [
    ["cafe", ["c"]],
    ["caf\u00e9", ["c"]],
    ["tv", ["k", "c"]],
    ["fake 0", ["f"]],
    ["fake-08", ["f"]],
    ["\ud55c", ["k"]]
  ])
    assert.deepEqual(ids(searchEntries(more, query)), found, query);
  // no query: every entry, reviewed ones first, then by name
  const all = [
    entry("z", "Zed", "video", "x"),
    entry("c", "Alpha", "video", "x", { badge: "community" }),
    entry("b", "Beta", "games", "x")
  ];
  assert.deepEqual(ids(searchEntries(all, "  ")), ["b", "z", "c"]);
});

test("an app in Testing comes after the store's own, however well it matches", () => {
  const entries = [
    entry("try_1", "Pod", "audio", "", { badge: "community", preview: true }),
    entry("c", "Gamma", "video", "Pod player", { tags: ["pod"] })
  ];
  assert.deepEqual(ids(searchEntries(entries, "pod")), ["c", "try_1"]);
});

test("the first match completes what was typed", () => {
  for (const [name, query, parts] of [
    ["TizenTube", "ti", ["Ti", "zenTube"]],
    ["Free My TV", "free ", ["Free ", "My TV"]],
    ["Cafe\u0301 Pod", "cafe", ["Cafe\u0301", " Pod"]],
    ["\u0130zle TV", "izle t", ["\u0130zle T", "V"]],
    ["Big Podcasts", "pod", null],
    ["Pod", "", null]
  ])
    assert.deepEqual(completed(name, query), parts, name + " / " + query);
  assert.equal(applyKey("po", "d"), "pod");
  assert.equal(applyKey("pod", "delete"), "po");
  assert.equal(applyKey("a", "space"), "a ");
  assert.equal(applyKey("a ", "space"), "a ");
  assert.equal(applyKey("abc", "clear"), "");
  assert.equal(applyKey("x".repeat(40), "y").length, 40);
});

test("the last two apps opened from Search are kept, newest first", () => {
  const kept = {};
  globalThis.localStorage = {
    getItem: (k) => kept[k] ?? null,
    setItem: (k, v) => {
      kept[k] = v;
    }
  };
  try {
    keepSearched("a", false);
    assert.deepEqual(lastSearched(), [], "opened from the list of every app: not searched");
    for (const id of ["a", "b", "c"]) keepSearched(id, true);
    keepSearched("b", false);
    assert.deepEqual(lastSearched(), ["b", "c"]);
    kept["os-searched"] = "{broken";
    assert.deepEqual(lastSearched(), []);
  } finally {
    delete globalThis.localStorage;
  }
});

const view = async (start, of = state) => {
  await import("../build/page/screens/index.js");
  const { SearchView } = await import("../build/page/search-view.js");
  return h(SearchView, { state: of, start });
};
const text = (html) => html.replace(/<[^>]*>/g, "");

test("search shows every app, or the ones found with the first of them in large", async () => {
  const { t } = await import("../build/page/i18n.js");
  const empty = render(await view());
  for (const name of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"])
    assert.ok(empty.includes(name), name);
  assert.ok(empty.includes(t("search.try")));
  const typed = render(await view({ query: "al" }));
  assert.match(text(typed), /Alpha/);
  assert.match(typed, /class="t"[^>]*>Al<\/span>/);
  assert.ok(typed.includes("Plays things") && typed.includes(t("search.count", { n: 1 })));
  assert.doesNotMatch(typed, /Delta/);
  // the query is text, never markup
  assert.ok(render(await view({ query: "<b>x" })).includes("&lt;b>x"));
});

test("nothing found, hidden apps and no list each say so", async () => {
  const { t } = await import("../build/page/i18n.js");
  const none = render(await view({ query: "zzz" }));
  assert.ok(none.includes(t("search.none")) && none.includes("Alpha"));
  const catalog = { ...state.catalog, hidden: [entry("h", "Zebra", "audio", "x")] };
  const hidden = render(await view({ query: "zeb" }, { ...state, catalog }));
  assert.ok(hidden.includes(t("search.hidden", { n: 1 })) && hidden.includes("f-hit-hidden"));
  assert.doesNotMatch(hidden, /Zebra/);
  const waits = render(
    await view({ query: "al" }, { ...state, catalog: null, catalogLoading: true })
  );
  assert.ok(waits.includes(t("search.reading")) && waits.includes("os-run"));
  const failed = render(await view({}, { ...state, catalog: null }));
  assert.ok(failed.includes(t("home.emptyTitle")) && !failed.includes("os-run"));
});

test("a card says its app's state, not a button's verb", async () => {
  const { t } = await import("../build/page/i18n.js");
  const search = render(await view());
  const card = (id) => text(search.split('id="f-hit-' + id + '"')[1].split('id="f-hit-')[0]);
  assert.ok(card("d").includes(t("common.updateAvailable")));
  assert.ok(card("e").includes(t("common.installed")));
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
  const { router } = await import("../build/page/router.js");
  router.go("search");
  globalThis.document = { querySelector: () => null, getElementById: () => null };
  const items = await press(await view(), ["kb-q", "kb-space", "kb-delete", "kb-clear", "kb-123"]);
  assert.ok(items.includes("kb-p") && items.includes("kb-tv"));
  await press(await view({ query: "bet" }), ["hit-b"]);
  assert.deepEqual(router.current(), { name: "app", params: { id: "b" } });
  router.back();
  assert.equal(router.current().params.q, "bet");
  // the card of unreviewed apps the query would find leads to where they are turned on
  const hidden = {
    ...state,
    catalog: { ...state.catalog, hidden: [entry("h", "Podium", "audio", "x")] }
  };
  await press(await view({ query: "podi" }, hidden), ["hit-hidden"]);
  assert.deepEqual(router.current(), { name: "settings", params: { pane: "unreviewed" } });
  router.go("home");
  delete globalThis.document;
});

test("a code comes from the service after the first frame, and is kept", async () => {
  const { Qr } = await import("../build/page/search-qr.js");
  const preact = require("preact");
  const asked = [];
  const api = { qr: (text) => (asked.push(text), Promise.resolve(qrPath(text))) };
  replaceShared({ view: () => ({ api }) });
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
  assert.equal(asked.length, 1, "a code is asked for once");
  replaceShared(null);
});

test("an address is shown without its scheme, in groups", async () => {
  const { addressOf } = await import("../build/page/search-view.js");
  assert.equal(addressOf("http://192.0.2.14:2792/"), "192.0.2.14:2792");
  assert.equal(addressOf("http://192.0.2.14:2792/p/x/"), "192.0.2.14:2792/p/x");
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
