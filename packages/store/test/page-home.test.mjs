import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

const entry = (id, badge, extra = {}) => ({
  id,
  name: id.toUpperCase(),
  summary: "Summary of " + id,
  category: "video",
  kind: "tizenbrew-app",
  source: { type: "github-release", repo: "a/" + id, ownerId: 1, tag: "v1.2.0", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 2516582 },
  author: { name: "Ann", confirmed: true },
  badge,
  privileges: ["http://tizen.org/privilege/internet", "http://tizen.org/privilege/odd.thing"],
  hosts: ["example.com"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" },
  ...extra
});
const state = (entries, extra = {}) => ({
  apps: [],
  queue: [],
  catalog: { entries, fetchedAt: "", expires: "", stale: false },
  settings: { quietStart: "23:30" },
  ...extra
});
const view = (s) => ({ status: "ready", state: s, jobs: {}, api: null });

test("featured picks the first trusted app that is not installed", async () => {
  const { featured } = await import("../build/page/home-hero.js");
  const s = state([entry("a", "community"), entry("b", "reviewed"), entry("c", "verified")], {
    apps: [{ entryId: "b" }]
  });
  assert.equal(featured(s).id, "c");
  assert.equal(featured(state([entry("a", "community")])).id, "a");
  assert.equal(featured(state([])), null);
});

test("the shelf: the featured app first, then the trusted ones, six at most", async () => {
  const { shelfOf, SHELF_MAX } = await import("../build/page/home-tiles.js");
  const all = [
    entry("c1", "community"),
    ...["a", "b", "c", "d", "e", "f", "g"].map((id) => entry(id, "reviewed"))
  ];
  const ids = (list) => list.map((e) => e.id);
  assert.deepEqual(ids(shelfOf(all, all[3])), ["c", "a", "b", "d", "e", "f"]);
  assert.equal(SHELF_MAX, 6);
  // while nothing is trusted, every app may be on it
  const loose = [entry("x", "community"), entry("y", "community")];
  assert.deepEqual(ids(shelfOf(loose, loose[1])), ["y", "x"]);
});

test("a row's strip keeps focus in its slot, and the last item ends at the safe area", async () => {
  const { stripOffset } = await import("../build/page/home-tiles.js");
  // six cards 472 apart, 420 wide: the row is 2780 px, 1052 more than the safe area shows
  assert.equal(stripOffset(0, 6, 472, 420, 2), 0);
  assert.equal(stripOffset(2, 6, 472, 420, 2), 0);
  assert.equal(stripOffset(3, 6, 472, 420, 2), 472);
  assert.equal(stripOffset(5, 6, 472, 420, 2), 1052);
  // a short row never moves
  assert.equal(stripOffset(1, 2, 472, 420, 0), 0);
});

test("the shelf and the icon row: one card or tile per app, moved by a transform, mirrored in Arabic", async () => {
  const { Shelf, AllApps } = await import("../build/page/home-tiles.js");
  const { setLanguage } = await import("../build/page/i18n.js");
  const list = ["a", "b", "c", "d", "e", "f"].map((id) => entry(id, "verified"));
  const shelf = render(h(Shelf, { entries: list, col: 5, shots: { a: ["abc"] } }));
  assert.equal(shelf.match(/id="f-home-card-/g).length, 6);
  assert.match(shelf, /For the evening/);
  assert.match(shelf, /translateX\(-1052px\)/);
  const row = (community) =>
    render(h(AllApps, { entries: list, col: 0, community, onCommunity: () => undefined }));
  assert.equal(row(0).match(/id="f-home-all-/g).length, 6);
  assert.doesNotMatch(row(0), /home-community/);
  assert.match(row(3), /id="f-home-community"[\s\S]*Community · 3/);
  setLanguage("ar");
  try {
    assert.match(render(h(Shelf, { entries: list, col: 5, shots: {} })), /translateX\(1052px\)/);
  } finally {
    setLanguage("en");
  }
});

test("home: the hero shows the app's name, summary and how it was checked; Install waits for the service", async () => {
  const { Hero, MetaWords } = await import("../build/page/home-hero.js");
  const { options } = require("preact");
  const e = entry("tube", "verified");
  const s = state([e]);
  const seen = [];
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && v.props.id === "home-primary") seen.push(v.props);
    if (before) before(v);
  };
  const hero = render(h(Hero, { entry: e, state: s, store: view(s), out: true }));
  options.vnode = before;
  assert.match(hero, /TUBE/);
  assert.match(hero, /Summary of tube/);
  assert.match(hero, /hm-tx out/);
  assert.match(hero, /class="ok"[^>]*>.*Verified/);
  assert.match(hero, /Ann/);
  seen[0].onSelect(); // no service yet (api null): nothing happens, nothing throws
  const reviewed = render(h(MetaWords, { entry: entry("r", "reviewed"), author: false }));
  assert.match(reviewed, /Reviewed/);
  assert.doesNotMatch(reviewed, /Ann/);
  const unconfirmed = entry("c", "community", { author: { name: "o/c", confirmed: false } });
  const words = render(h(MetaWords, { entry: unconfirmed }));
  assert.match(words, /Community/);
  assert.doesNotMatch(words, /o\/c/);
  // a long name is set smaller
  const long = entry("a-very-long-app-name", "verified");
  assert.match(
    render(h(Hero, { entry: long, state: s, store: view(s), out: false })),
    /<h2 class="l"/
  );
});

test("Home draws nothing before the first state arrives", async () => {
  const { fakeIo } = await import("./page-fake.mjs");
  const { sharedStore } = require("../build/page/state.js");
  const { screenFor } = require("../build/page/router.js");
  require("../build/page/screens/home.js");
  const store = sharedStore(fakeIo().io);
  try {
    assert.equal(render(screenFor("home").render({})), "");
  } finally {
    store.stop();
  }
});
