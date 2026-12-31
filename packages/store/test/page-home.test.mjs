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

test("featured picks a reviewed app with key art, one not installed first", async () => {
  const { featured } = await import("../build/page/home-hero.js");
  const s = state([entry("a", "community"), entry("b", "reviewed"), entry("c", "verified")], {
    apps: [{ entryId: "b" }]
  });
  assert.equal(featured(s).id, "c");
  assert.equal(featured(state([entry("a", "community")])).id, "a");
  assert.equal(featured(state([])), null);
  // the store itself, open already, only when there is no other app
  const own = entry("tizenshelf", "verified");
  assert.equal(featured(state([own, entry("a", "community")])).id, "a");
  assert.equal(featured(state([own])).id, "tizenshelf");
  // screenshots do not bring an app to the front: art prepared for the store does
  const shots = state([entry("c", "verified"), entry("d", "reviewed")], {
    apps: [{ entryId: "d" }],
    screenshots: { d: ["abc"] }
  });
  assert.equal(featured(shots).id, "c");
  const art = { hero: { url: "u", sha256: "f".repeat(64), size: 1 } };
  assert.equal(featured(state([entry("c", "verified"), entry("e", "reviewed", { art })])).id, "e");
});

test("the featured app stays put once installed while Home is open", async () => {
  const { heldFeatured } = await import("../build/page/home-hero.js");
  const all = [entry("b", "reviewed"), entry("c", "verified")];
  // c was featured (b installed); now c is installed too: c stays first
  const after = state(all, { apps: [{ entryId: "b" }, { entryId: "c" }] });
  assert.equal(heldFeatured(after, "c").id, "c");
  // Home opened afresh picks again; an app gone from the catalog is not held
  assert.equal(heldFeatured(after, "").id, "b");
  assert.equal(heldFeatured(after, "gone").id, "b");
});

test("an app this TV cannot run keeps its card, but has no large place unless it is on the TV", async () => {
  const { featured, heldFeatured, offered } = await import("../build/page/home-hero.js");
  const { actionFor, listed } = await import("../build/page/entry-info.js");
  const all = [
    entry("new", "verified", { refuse: { tizen: "5.5" } }),
    entry("b", "reviewed", { refuse: null }),
    entry("c", "reviewed")
  ];
  const ids = (list) => list.map((e) => e.id);
  const s = state(all);
  assert.equal(featured(s).id, "b");
  assert.equal(heldFeatured(s, "new").id, "b");
  assert.deepEqual(ids(offered(s)), ["b", "c"]);
  assert.deepEqual(ids(listed(s)), ["new", "b", "c"]);
  assert.equal(actionFor(s, "new"), "none");
  assert.equal(actionFor(s, "b"), "install");
  // it was installed before: it opens as any other
  const has = state(all, { apps: [{ entryId: "new", status: "installed", updateVersion: null }] });
  assert.equal(actionFor(has, "new"), "open");
  assert.deepEqual(ids(offered(has)), ["new", "b", "c"]);
});

test("the TV an app needs is named by its year, and not when no TV of that year is known", async () => {
  const { refusedText } = await import("../build/page/entry-info.js");
  const needs = (tizen) => refusedText(entry("a", "reviewed", { refuse: { tizen } }));
  assert.equal(needs("5.5"), "It needs a 2020 TV");
  assert.equal(needs("99.0"), "It needs a newer TV");
  assert.equal(needs(null), "It has no version for this TV.");
  assert.equal(refusedText(entry("a", "reviewed")), null);
});

test("with the unreviewed switch off, Home and Search list only reviewed apps", async () => {
  const { listed, unlisted } = await import("../build/page/entry-info.js");
  const all = [entry("a", "community"), entry("b", "reviewed")];
  const off = state(all, { settings: { unreviewed: false } });
  assert.deepEqual(
    listed(off).map((e) => e.id),
    ["b"]
  );
  assert.deepEqual(
    unlisted(off).map((e) => e.id),
    ["a"]
  );
  assert.deepEqual(listed(state(all, { settings: { unreviewed: true } })).length, 2);
  // the featured app comes from the listed ones
  const { featured } = await import("../build/page/home-hero.js");
  assert.equal(
    featured(state([entry("a", "community")], { settings: { unreviewed: false } })),
    null
  );
});

test("the shelf: reviewed apps, filled to a row of six with the newest others; none under three apps", async () => {
  const { shelfOf, SHELF_MAX } = await import("../build/page/home-tiles.js");
  const ids = (list) => list.map((e) => e.id);
  const all = [
    entry("c1", "community"),
    ...["a", "b", "c", "d", "e", "f", "g"].map((id) => entry(id, "reviewed"))
  ];
  assert.deepEqual(ids(shelfOf(all, all[3])), ["c", "a", "b", "d", "e", "f"]);
  assert.equal(SHELF_MAX, 6);
  const on = (day) => ({
    rollout: { approvedBy: "human", mergedAt: "2026-11-" + day + "T10:00:00Z" }
  });
  const few = [
    entry("r", "reviewed"),
    entry("old", "community", on("01")),
    entry("new", "community", on("20")),
    entry("mid", "community", on("10")),
    entry("x", "community", on("05"))
  ];
  assert.deepEqual(ids(shelfOf(few, few[0])), ["r", "new", "mid", "x", "old"]);
  assert.deepEqual(shelfOf(few.slice(0, 2), few[0]), []);
});

test("a row's strip keeps focus in its slot and moves by whole cards", async () => {
  const { stripOffset } = await import("../build/page/home-tiles.js");
  // six cards 472 apart, 420 wide: the row is 2780 px, 1052 more than the safe area shows
  assert.equal(stripOffset(0, 6, 472, 420, 2), 0);
  assert.equal(stripOffset(2, 6, 472, 420, 2), 0);
  assert.equal(stripOffset(3, 6, 472, 420, 2), 472);
  assert.equal(stripOffset(5, 6, 472, 420, 2), 1416);
  // four cards, 108 px more than the safe area: on the fourth the strip moves a whole card, so
  // the first leaves past the margin instead of stopping in it with its name cut
  assert.equal(stripOffset(3, 4, 472, 420, 2), 472);
  // a short row never moves
  assert.equal(stripOffset(1, 2, 472, 420, 0), 0);
});

test("the shelf and All apps: one card per app with its category, the shelf mirrored in Arabic", async () => {
  const { Shelf, AllApps } = await import("../build/page/home-tiles.js");
  const { setLanguage } = await import("../build/page/i18n.js");
  const list = ["a", "b", "c", "d", "e", "f"].map((id) => entry(id, "verified"));
  // six square cards fill the safe area: the row never moves
  assert.match(render(h(Shelf, { entries: list, col: 5 })), /translateX\(0px\)/);
  // eight: on the last the strip has moved two whole cards (296 px apart)
  const more = list.concat(["g", "h"].map((id) => entry(id, "verified")));
  const shelf = render(h(Shelf, { entries: more, col: 7 }));
  assert.equal(shelf.match(/id="f-home-card-/g).length, 8);
  assert.match(shelf, /<h4>Reviewed<\/h4>/);
  assert.match(shelf, /class="cat"><span class="os-mq[^>]*><span>Video</);
  assert.match(shelf, /translateX\(-592px\)/);
  const mixed = render(h(Shelf, { entries: [list[0], entry("z", "community")], col: 0 }));
  assert.match(mixed, /Reviewed, then the newest/);
  const grid = (community) =>
    render(h(AllApps, { entries: list, community, row: 0, onCommunity: () => undefined }));
  assert.equal(grid(0).match(/id="f-home-all-/g).length, 6);
  assert.match(grid(0), /class="hm-grid"/);
  assert.doesNotMatch(grid(0), /home-community/);
  assert.match(grid(3), /id="f-home-community"[\s\S]*Not reviewed · 3/);
  setLanguage("ar");
  try {
    assert.match(render(h(Shelf, { entries: more, col: 7 })), /translateX\(592px\)/);
  } finally {
    setLanguage("en");
  }
});

test("All apps moves the page a row at a time, its title where the hero's top was", async () => {
  const { pageShift } = await import("../build/page/screens/home.js");
  assert.equal(pageShift(-1, 1000), 0);
  assert.equal(pageShift(0, 1004), 873);
  assert.equal(pageShift(11, 1004), 873);
  assert.equal(pageShift(12, 1004), 1270);
  assert.equal(pageShift(0, 604), 473);
  // rows drawn taller (a larger text size) move the page further per row
  assert.equal(pageShift(12, 1004, 400), 1273);
});

test("home: the hero shows the app's name, summary and how it was checked; Install waits for the service", async () => {
  const { Hero, checkedPart } = await import("../build/page/home-hero.js");
  await import("../build/page/community.js"); // (its words for an app nobody reviewed)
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
  assert.match(hero, /class="ok".*Verified.*Video/);
  seen[0].onSelect(); // no service yet (api null): nothing happens, nothing throws
  assert.equal(checkedPart(entry("r", "reviewed")).text, "Reviewed");
  assert.equal(checkedPart(entry("c", "community")).text, "Not reviewed");
  // a long name is set smaller
  const long = entry("a-very-long-app-name", "verified");
  assert.match(
    render(h(Hero, { entry: long, state: s, store: view(s), out: false })),
    /<h2 class="os-clamp l"/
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

test("an Arabic sentence that begins with a Latin name still runs from the right", async () => {
  const { directionOf } = await import("../build/page/entry-info.js");
  assert.equal(directionOf("YouTube على التلفاز"), "rtl");
  assert.equal(directionOf("YouTube on the TV"), "auto");
});

test("an app whose install failed: the hero tries again and says so, its card says so", async () => {
  const { Hero } = await import("../build/page/home-hero.js");
  const { AllApps } = await import("../build/page/home-tiles.js");
  const { t } = await import("../build/page/i18n.js");
  const a = entry("a", "verified");
  const s = state([a]);
  const failed = {
    ...view(s),
    failed: { a: { kind: "install", code: "NO_IDENTITY" } },
    dismiss: () => undefined
  };
  const hero = render(h(Hero, { entry: a, state: s, store: failed }));
  assert.match(hero, new RegExp(t("start.retry")));
  assert.match(hero, new RegExp(t("fail.title")));
  assert.doesNotMatch(
    render(h(Hero, { entry: a, state: s, store: view(s) })),
    new RegExp(t("fail.title"))
  );
  const card = (f) =>
    render(h(AllApps, { entries: [a], community: 0, row: -1, onCommunity() {}, failed: f }));
  const said = new RegExp(t("home.notInstalled"));
  assert.match(card({ a: { kind: "install", code: "NO_IDENTITY" } }), said);
  assert.doesNotMatch(card({}), said);
  // an app that could not be removed, or put back to its older version, is installed: its button
  // and its card are as before (the app's page says what failed)
  const mine = { ...s, apps: [{ entryId: "a", status: "installed", updateVersion: null }] };
  for (const kind of ["remove", "undo"]) {
    const f = { a: { kind, code: "SDB_TIMEOUT" } };
    const still = render(h(Hero, { entry: a, state: mine, store: { ...view(mine), failed: f } }));
    assert.match(still, new RegExp(t("common.open")));
    assert.doesNotMatch(still, new RegExp(t("fail.title")));
    assert.doesNotMatch(card(f), new RegExp(t("fail.title")));
  }
});

test("an update waits: Home's large app has Update, Open and Details, as its own page", async () => {
  const { Hero } = await import("../build/page/home-hero.js");
  const buttons = (id, app) => {
    const e = entry(id, "verified");
    const s = { ...state([e]), apps: [{ entryId: id, status: "installed", version: "1", ...app }] };
    return render(h(Hero, { entry: e, state: s, store: view(s) })).match(
      /(?<=id="f-)home-(primary|open|details)(?=")/g
    );
  };
  assert.deepEqual(buttons("a", { updateVersion: "2" }), [
    "home-primary",
    "home-open",
    "home-details"
  ]);
  assert.deepEqual(buttons("a", { updateVersion: null }), ["home-primary", "home-details"]);
  // the store itself is open already
  assert.deepEqual(buttons("tizenshelf", { updateVersion: "2" }), ["home-primary", "home-details"]);
});

test("a failed update of an app that is on the TV: no place says that it did not install", async () => {
  const { Hero } = await import("../build/page/home-hero.js");
  const { AllApps } = await import("../build/page/home-tiles.js");
  const { AppParts } = await import("../build/page/app-view.js");
  const { t } = await import("../build/page/i18n.js");
  const a = entry("a", "verified");
  const failed = { a: { kind: "update", code: "FETCH_FAILED" } };
  const texts = (apps) => {
    const s = { ...state([a]), apps };
    const store = { ...view(s), failed, dismiss: () => undefined };
    const owned = apps.length ? { a: "Update" } : {};
    return [
      h(Hero, { entry: a, state: s, store }),
      h(AllApps, { entries: [a], community: 0, row: -1, onCommunity() {}, failed, owned }),
      h(AppParts, { entry: a, state: s, store })
    ].map((node) => render(node));
  };
  // (a tile has no room for the sentence)
  const update = [t("updater.failed"), t("home.notUpdated"), t("updater.failed")];
  const install = [t("fail.title"), t("home.notInstalled"), t("fail.title")];
  texts([{ entryId: "a", status: "installed", version: "1", updateVersion: "2" }]).forEach(
    (html, i) => {
      assert.ok(html.includes(update[i]));
      assert.ok(!html.includes(install[i]));
    }
  );
  // the update took the app off the TV first: it is not there
  texts([]).forEach((html, i) => assert.ok(html.includes(install[i])));
});
