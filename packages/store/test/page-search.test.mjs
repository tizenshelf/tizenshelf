import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { applyKey } from "../build/page/search-keyboard.js";
import { inLine, searchEntries } from "../build/page/search-model.js";
import { qrPath } from "../build/page/search-qr.js";
import { colX } from "../build/page/tokens.js";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

const entry = (id, name, category, summary) => ({ id, name, category, summary });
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

test("search matches words in name, id and summary; keys edit the query", () => {
  const entries = state.catalog.entries;
  assert.deepEqual(
    searchEntries(entries, "pod").map((e) => e.id),
    ["b", "c"]
  );
  assert.deepEqual(
    searchEntries(entries, "pod player").map((e) => e.id),
    ["c"]
  );
  assert.deepEqual(searchEntries(entries, "  "), []);
  assert.deepEqual(
    inLine(entries, "video").map((e) => e.id),
    ["a", "c"]
  );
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

test("search renders on the grid", async () => {
  await import("../build/page/screens/index.js");
  const { SearchView } = await import("../build/page/search-view.js");
  const phone = {
    url: "http://192.0.2.14:2792/p/0123456789abcdef/",
    code: "K7F2"
  };
  const search = render(h(SearchView, { state, phone }));
  // an address without a path is one line
  const { addressLines } = await import("../build/page/search-view.js");
  assert.equal(
    render(h("div", null, addressLines("http://192.0.2.14:2792"))),
    "<div><span>192.0.2.14:2792</span></div>"
  );
  // the TV's address, then the path on a line of its own
  assert.match(search, /<span>192\.0\.2\.14:2792<\/span><span>\/p\/0123456789abcdef\/<\/span>/);
  assert.doesNotMatch(search, /http:\/\/192/);
  assert.doesNotMatch(search, /tizenshelf\.local/);
  assert.match(search, /<path[^>]*d="M0 0h1v1h-1z/);
  assert.match(search, />K<\/b><b>7<\/b><b>F<\/b><b>2</);
  const none = render(h(SearchView, { state, phone: null }));
  assert.doesNotMatch(none, /Phone page coming soon/);
  assert.match(render(h(SearchView, { state, phone: null, dev: true })), /Phone page coming soon/);
  const typed = render(h(SearchView, { state, phone, start: { keyboard: true, query: "pod" } }));
  assert.match(typed, /Results for “pod”/);
  assert.match(typed, /Beta/);
  assert.doesNotMatch(typed, /Delta/);
  // grid: the right column starts at column 6; the QR text follows the QR one gutter later, on
  // column 3 (the left column flows: QR spanW(3), then the text)
  assert.ok(search.indexOf("left:" + colX(6)) > 0);
  assert.match(search, /class="sr-pair"/);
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

test("search handlers: keys type, categories browse, Done and results open", async () => {
  await import("../build/page/screens/index.js");
  const { SearchView } = await import("../build/page/search-view.js");
  const { router } = await import("../build/page/router.js");
  const phone = { url: "http://192.0.2.14:2792/p/0123456789abcdef/", code: "K7F2" };
  await press(h(SearchView, { state, phone }), ["remote", "line-video", "line-tools"]);
  const ids = await press(h(SearchView, { state, phone, start: { keyboard: true } }), [
    "kb-q",
    "kb-space",
    "kb-delete",
    "kb-clear",
    "kb-done"
  ]);
  assert.ok(ids.includes("kb-p") && ids.includes("kb-0"));
  await press(h(SearchView, { state, phone, start: { line: "video" } }), ["hit-a"]);
  assert.deepEqual(router.current(), { name: "app", params: { id: "a" } });
  router.go("home");
});

test("before the catalog arrives, every category says it has no apps and a query finds none", async () => {
  await import("../build/page/screens/index.js");
  const { SearchView } = await import("../build/page/search-view.js");
  const { t } = await import("../build/page/i18n.js");
  const empty = { ...state, catalog: null };
  const lines = render(h(SearchView, { state: empty, phone: null }));
  assert.ok(lines.split(t("search.noApps")).length > 3);
  const typed = render(h(SearchView, { state: empty, phone: null, start: { query: "pod" } }));
  // nothing found: the categories, under a heading that says so
  assert.ok(typed.includes(t("search.nothing", { q: "pod" })));
  assert.ok(typed.includes(t("common.video")));
});
