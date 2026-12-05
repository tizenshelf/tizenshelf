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

test("app page: route line follows the badge, access list is plain words, debug-start warns", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const { accessFor } = await import("../build/page/privileges.js");
  const { accessRows } = await import("../build/page/app-parts.js");
  const reviewed = entry("tube", "reviewed", { debugStart: true });
  const html = render(
    h(AppParts, { entry: reviewed, state: state([reviewed]), store: view(state([reviewed])) })
  );
  assert.match(html, /From source to your TV/);
  assert.match(html, /Reviewed/);
  assert.match(html, /Starts with its debugger open/);
  assert.match(html, /2\.4 MB/);
  // a community app's "author" is where it comes from, not a person the catalog confirmed
  const community = entry("x", "community", { author: { name: "o/x", confirmed: false } });
  const page = render(
    h(AppParts, { entry: community, state: state([community]), store: view(state([community])) })
  );
  assert.match(page, /Not reviewed by TizenShelf/);
  assert.doesNotMatch(page, /<div class="dev"[^>]*><bdi>/);
  assert.equal(accessFor("http://tizen.org/privilege/internet").title, "The internet");
  assert.equal(accessFor("http://tizen.org/privilege/odd.thing").title, "odd.thing");
  assert.equal(
    accessRows(entry("n", "verified", { privileges: [], hosts: [] }))[0].title,
    "Nothing special"
  );
});

test("each entry kind has its own label", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const labels = {
    wgt: "App, packed by its author",
    "tizenbrew-app": "App for TizenBrew",
    "tizenbrew-mods": "Mod for TizenBrew",
    "tizenbrew-service": "Background service for TizenBrew"
  };
  for (const kind of Object.keys(labels)) {
    const e = entry("k", "reviewed", { kind });
    const html = render(h(AppParts, { entry: e, state: state([e]), store: view(state([e])) }));
    assert.match(html, new RegExp(labels[kind]), kind);
    assert.doesNotMatch(html, /Site mod/, kind);
  }
});

test("hosts are grouped, one per line: declared, seen in the test run, the website's own", async () => {
  const { accessRows } = await import("../build/page/app-parts.js");
  const { hostGroups } = await import("../build/page/entry-info.js");
  const mod = entry("mod", "reviewed", {
    kind: "tizenbrew-mods",
    hosts: ["sponsor.ajay.app", "api.github.com"],
    observedHosts: ["api.github.com", "cdn.sponsor.ajay.app", "i.ytimg.com"],
    siteHosts: ["youtube.com", "googlevideo.com"]
  });
  assert.deepEqual(
    hostGroups(mod).map((group) => [group.title, group.hosts]),
    [
      ["Sites it may reach", ["api.github.com", "sponsor.ajay.app"]],
      ["Reached in TizenShelf's test run", ["i.ytimg.com"]],
      ["The website's own servers", ["googlevideo.com", "youtube.com"]]
    ]
  );
  const html = render(
    h(
      "div",
      null,
      accessRows(mod).map((row) => row.title)
    )
  );
  assert.doesNotMatch(html, /The internet/);
  const any = hostGroups(entry("any", "reviewed", { hosts: ["*"], observedHosts: ["a.test"] }));
  assert.deepEqual(
    any.map((group) => [group.title, group.hosts]),
    [
      ["Any site", []],
      ["Reached in TizenShelf's test run", ["a.test"]]
    ]
  );
  const { ReachPanel } = await import("../build/page/app-parts.js");
  const panel = render(h(ReachPanel, { entry: mod }));
  assert.match(panel, /‪api\.github\.com, sponsor\.ajay\.app‬/);
});

test("what it can reach: the DevTools warning first, any site with no list", async () => {
  const { ReachPanel } = await import("../build/page/app-parts.js");
  const open = entry("open", "reviewed", { hosts: ["*"], debugStart: true, privileges: [] });
  const panel = render(h(ReachPanel, { entry: open }));
  assert.match(panel, /class="g w"[\s\S]*Any site<small>/);
});

test("the app page shows the app's description, licence and links in the page's language", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const { setLanguage } = await import("../build/page/i18n.js");
  const described = entry("doc", "reviewed", {
    description: "Line one.\n\nLine two.",
    license: "GPL-3.0-only",
    links: { homepage: "https://doc.example/", source: "https://github.com/a/doc" },
    localized: { it: { summary: "Riassunto", description: "Descrizione." } }
  });
  const page = (e) => render(h(AppParts, { entry: e, state: state([e]), store: view(state([e])) }));
  const html = page(described);
  assert.match(html, />About</);
  assert.match(html, /Line one\.\n\nLine two\./);
  assert.match(html, /GPL-3\.0-only/);
  assert.match(html, /‪doc\.example‬/);
  assert.match(html, /‪github\.com\/a\/doc‬/);
  assert.doesNotMatch(page(entry("bare", "reviewed")), />About</);
  setLanguage("it");
  try {
    const italian = page(described);
    assert.match(italian, /Riassunto/);
    assert.match(italian, /Descrizione\./);
  } finally {
    setLanguage("en");
  }
});

test("an app icon shows the kept picture once the state names it, the letter until then", async () => {
  const { AppIcon, setIconSources } = await import("../build/page/kit.js");
  const { iconAddresses } = await import("../build/page/entry-info.js");
  assert.match(render(h(AppIcon, { id: "tube", name: "Tube", size: 52 })), />T</);
  setIconSources(iconAddresses("http://127.0.0.1:2790/icon/", { tube: "e".repeat(64) }));
  try {
    const html = render(h(AppIcon, { id: "tube", name: "Tube", size: 52 }));
    assert.match(html, /url\(http:\/\/127\.0\.0\.1:2790\/icon\/e{64}\)/);
    assert.doesNotMatch(html, />T</);
  } finally {
    setIconSources({});
  }
});

test("kept screenshots make a strip; none leaves it out", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const e = entry("tube", "verified");
  const plain = render(h(AppParts, { entry: e, state: state([e]), store: view(null) }));
  assert.doesNotMatch(plain, /Screenshots/);
  const s = state([e], { screenshots: { tube: ["a".repeat(64), "b".repeat(64)] } });
  const html = render(h(AppParts, { entry: e, state: s, store: view(s) }));
  assert.match(html, /Screenshots/);
  assert.equal(html.match(/class="os-shot-t"/g).length, 2);
});

test("About shows the description alone, or the facts alone, or nothing", async () => {
  const { About } = await import("../build/page/app-parts.js");
  const described = render(
    h(About, { entry: entry("d", "verified", { description: "Long text" }) })
  );
  assert.match(described, /Long text/);
  assert.doesNotMatch(described, /<dl>/);
  const facts = render(h(About, { entry: entry("f", "verified", { license: "MIT" }) }));
  assert.match(facts, /<dl>.*MIT/);
  assert.doesNotMatch(facts, /<p>/);
  assert.equal(render(h(About, { entry: entry("n", "verified") })), "");
});

test("entry helpers: npm sources, unknown lines, no snapshot, clock times, a TV that will not say the date", async () => {
  const info = await import("../build/page/entry-info.js");
  const npm = entry("n", "verified", {
    source: { type: "npm", package: "@a/mod", version: "v2.0.0" }
  });
  assert.equal(info.versionOf(npm), "2.0.0");
  assert.deepEqual(info.sourceOf(npm), { place: "@a/mod", tag: "v2.0.0" });
  assert.equal(info.artColor(entry("x", "verified", { category: "no-such-line" })), "224,54,44");
  assert.deepEqual(info.entries(null), []);
  assert.deepEqual(info.communityOf(null), []);
  assert.equal(info.installedApp(null, "x"), null);
  assert.equal(info.actionFor(null, "x"), "install");
  assert.deepEqual(info.entries({ ...state([]), catalog: null }), []);
  const at = (hh, mm) => new Date(2026, 11, 1, hh, mm).toISOString();
  assert.equal(info.timeText(at(9, 5)), "09:05");
  assert.equal(info.timeText(at(21, 45)), "21:45");
  const { setLanguage } = await import("../build/page/i18n.js");
  const own = Intl.DateTimeFormat;
  const asked = [];
  Intl.DateTimeFormat = function (locale, opts) {
    asked.push(locale);
    if (locale !== undefined) throw new RangeError("Incorrect locale information provided");
    return new own("en", opts);
  };
  try {
    setLanguage("it");
    assert.equal(info.dayText("2026-12-08T10:00:00Z"), "Dec 8");
    assert.deepEqual(asked, ["it", undefined], "the browser's own language is the fallback");
    // one formatter per language: the next date reuses it
    assert.equal(info.dayText("2026-12-09T10:00:00Z"), "Dec 9");
    assert.equal(asked.length, 2);
  } finally {
    Intl.DateTimeFormat = own;
    setLanguage("en");
  }
});

test("a withdrawn version on the app page: the reason and what to do", async () => {
  await import("../build/page/screens/index.js");
  const { Withdrawn } = await import("../build/page/install-problem.js");
  const { healthTitle } = await import("../build/page/screens/settings/health.js");
  const html = (canUpdate) => render(h(Withdrawn, { reason: "It sent data home", canUpdate }));
  assert.match(html(true), /This version was withdrawn.*It sent data home<\/p><p>Update it now/);
  assert.match(html(false), /No safe version is offered yet/);
  assert.equal(healthTitle("withdrawn"), "Withdrawn versions");
  assert.equal(healthTitle("self-update"), "Store update");
});
