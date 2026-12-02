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

test("home: strip shows Now and Next with live percent, or all up to date, or nothing", async () => {
  const { StatusStrip } = await import("../build/page/home-strip.js");
  const entries = [entry("a", "verified"), entry("b", "verified")];
  const busy = state(entries, {
    queue: [
      { entryId: "a", state: "running", percent: 10 },
      { entryId: "b", state: "queued" }
    ]
  });
  const html = render(h(StatusStrip, { state: busy, jobs: { a: { percent: 64 } }, y: 618 }));
  assert.match(html, /Now/);
  assert.match(html, /Next/);
  assert.match(html, /width:64%/);
  assert.match(html, /Quiet from 23:30/);
  const calm = state(entries, { apps: [{ entryId: "a", installedAt: "2026-12-01T20:58:00" }] });
  assert.match(
    render(h(StatusStrip, { state: calm, jobs: {}, y: 618 })),
    /All apps are up to date/
  );
  assert.equal(render(h(StatusStrip, { state: state(entries), jobs: {}, y: 618 })), "");
});

test("home: hero and verified row render the entries", async () => {
  const { Hero } = await import("../build/page/home-hero.js");
  const { VerifiedRow } = await import("../build/page/home-tiles.js");
  const e = entry("tube", "reviewed");
  const hero = render(h(Hero, { entry: e, state: state([e]), store: view(state([e])) }));
  assert.match(hero, /TUBE/);
  assert.match(hero, />Install</);
  assert.match(hero, />Details</);
  const picks = Array.from({ length: 10 }, (_, i) => entry("p" + i, "verified"));
  const row = render(h(VerifiedRow, { entries: picks, y: 734 }));
  assert.equal(row.split('class="os-tile"').length - 1, 8); // eight tiles at most
  assert.equal(render(h(VerifiedRow, { entries: [], y: 734 })), "");
});

test("the picks row shows Verified apps, or the Reviewed ones while none is Verified", async () => {
  const { picksOf } = await import("../build/page/home-tiles.js");
  const mixed = [entry("a", "reviewed"), entry("b", "verified"), entry("c", "community")];
  assert.deepEqual(
    [picksOf(mixed).tier, picksOf(mixed).entries.map((e) => e.id)],
    ["verified", ["b"]]
  );
  const young = [entry("a", "reviewed"), entry("c", "community"), entry("d", "reviewed")];
  assert.deepEqual(
    [picksOf(young).tier, picksOf(young).entries.map((e) => e.id)],
    ["reviewed", ["a", "d"]]
  );
});

test("home strip: an app the catalog lost shows its id, live percent wins, an update says Updated", async () => {
  const { StatusStrip } = await import("../build/page/home-strip.js");
  const lost = state([], {
    queue: [
      { entryId: "lost", state: "running" },
      { entryId: "gone", state: "queued" }
    ],
    apps: [{ entryId: "old", installedAt: "2026-12-01T20:58:00Z", previous: { version: "1" } }],
    settings: {}
  });
  const html = render(h(StatusStrip, { state: lost, jobs: {}, y: 618 }));
  assert.match(html, />lost</);
  assert.match(html, />gone</);
  assert.match(html, /class="os-run"/, "no percent yet: the line runs");
  assert.doesNotMatch(html, /\d%</, "and no percent is shown");
  assert.match(html, /Updated/);
  assert.doesNotMatch(html, /Quiet from/, "no quiet hours set, no moon");
  const live = render(h(StatusStrip, { state: lost, jobs: { lost: { percent: 12 } }, y: 618 }));
  assert.match(live, /width:12%/);
});

test("home: the Reviewed row says so, the hero shows a kept screenshot, Install waits for the service", async () => {
  const { VerifiedRow } = await import("../build/page/home-tiles.js");
  const { Hero } = await import("../build/page/home-hero.js");
  const { options } = require("preact");
  const reviewed = render(
    h(VerifiedRow, { entries: [entry("r", "reviewed")], tier: "reviewed", y: 734 })
  );
  assert.match(reviewed, /os-rowh rv/);
  const e = entry("tube", "verified");
  const s = state([e], { screenshots: { tube: ["abc123"] } });
  const seen = [];
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && v.props.id === "home-primary") seen.push(v.props);
    if (before) before(v);
  };
  const hero = render(h(Hero, { entry: e, state: s, store: view(s) }));
  options.vnode = before;
  assert.match(hero, /abc123/);
  seen[0].onSelect(); // no service yet (api null): nothing happens, nothing throws
});
