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

test("the warning beside how an app was checked: the debugger first, then money and your files", async () => {
  const { warningOf } = await import("../build/page/app-trust.js");
  await import("../build/page/app-parts.js"); // (its words for what an app does)
  const priv = (name) => ({ privileges: ["http://tizen.org/privilege/" + name], hosts: [] });
  const billing = ["http://developer.samsung.com/privilege/billing"];
  const of = (extra) => warningOf(entry("s", "reviewed", extra));
  assert.equal(
    of({ debugStart: true, privileges: billing }),
    "Its debugger is open to your home network while it runs."
  );
  assert.match(of({ effects: ["listens"], privileges: billing }), /on your Wi-Fi can connect/);
  assert.equal(
    of({ privileges: priv("application.launch").privileges.concat(billing) }),
    "It can ask you to pay through Samsung and see what you bought."
  );
  assert.equal(of(priv("application.launch")), null);
});

test("app page: route line follows the badge, access list is plain words, debug-start warns", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const { accessFor } = await import("../build/page/privileges.js");
  const { accessRows } = await import("../build/page/app-parts.js");
  const reviewed = entry("tube", "reviewed", { debugStart: true });
  const html = render(
    h(AppParts, { entry: reviewed, state: state([reviewed]), store: view(state([reviewed])) })
  );
  assert.match(html, /How it was checked/);
  assert.match(html, /Its debugger is open to your home network while it runs\./);
  assert.match(html, /Starts with its debugger open/);
  assert.match(html, /2\.4 MB/);
  // an author nobody confirmed is named as the catalog has it, with who listed the app
  const community = entry("x", "community", { author: { name: "o/x", confirmed: false } });
  const page = render(
    h(AppParts, { entry: community, state: state([community]), store: view(state([community])) })
  );
  assert.match(page, /Not reviewed by TizenShelf/);
  assert.match(page, /Made by o\/x<\/bdi><\/span><span class="it">Listed by TizenShelf/);
  assert.doesNotMatch(page, /<svg[^>]*>[^<]*<path d="m5 12\.5[^"]*"\/><\/svg><span><bdi>Made by/);
  assert.equal(accessFor("http://tizen.org/privilege/internet").title, "The internet");
  assert.equal(accessFor("http://tizen.org/privilege/odd.thing").title, "odd.thing");
  assert.equal(
    accessFor("http://developer.samsung.com/privilege/productinfo").detail,
    "It can read the TV's model and its ID."
  );
  // What the packer adds for each kind is listed too.
  const added = await import("@tizenshelf/core/dist/privileges.js");
  for (const kind of ["wgt", "tizenbrew-app", "tizenbrew-mods", "tizenbrew-service"]) {
    const given = kind === "wgt" ? added.REPACK_PRIVILEGES : added.RUNTIME_PRIVILEGES;
    assert.deepEqual(
      accessRows(entry("n", "verified", { kind, privileges: [], hosts: [] })),
      given.map(accessFor),
      kind
    );
  }
});

test("every privilege an app can carry has plain words", async () => {
  const { accessFor } = await import("../build/page/privileges.js");
  const { PUBLIC_PRIVILEGES } = await import("@tizenshelf/core");
  const added = await import("@tizenshelf/core/dist/privileges.js");
  const unknown = accessFor("http://tizen.org/privilege/odd.thing").detail;
  const all = PUBLIC_PRIVILEGES.concat(added.RUNTIME_PRIVILEGES, added.REPACK_PRIVILEGES);
  // (what is warned of says so with its tone; its sign is no triangle)
  assert.deepEqual(
    all.filter((name) => accessFor(name).icon === "warn"),
    []
  );
  assert.deepEqual(
    all.filter((name) => accessFor(name).detail === unknown),
    []
  );
});

test("a native app: its machine code in one line, and its privileges in words", async () => {
  const { accessRows, Effects } = await import("../build/page/app-parts.js");
  const { accessFor } = await import("../build/page/privileges.js");
  const listed = entry("n", "reviewed", {
    kind: "tpk",
    effects: ["machine-code"],
    hosts: ["*"],
    privileges: ["internet", "appmanager.launch", "system", "systeminfo"].map(
      (n) => "http://tizen.org/privilege/" + n
    )
  });
  const html = render(h(Effects, { entry: listed }));
  assert.match(html, /Contains machine code that we can only check in part/);
  assert.doesNotMatch(html, /<small>|app\.fx/);
  assert.deepEqual(
    accessRows(listed).map((row) => row.title),
    ["Any site", "Start other apps", "TV details"]
  );
  assert.equal(
    accessFor("http://tizen.org/privilege/packagemanager.info").title,
    "Details of your apps"
  );
});

test("only a site mod says what it is; no kind names TizenBrew", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  for (const kind of ["wgt", "tpk", "tizenbrew-app", "tizenbrew-mods", "tizenbrew-service"]) {
    const e = entry("k", "reviewed", { kind });
    const html = render(h(AppParts, { entry: e, state: state([e]), store: view(state([e])) }));
    assert.equal(/Changes a website/.test(html), kind === "tizenbrew-mods", kind);
    assert.doesNotMatch(html, /TizenBrew/, kind);
  }
});

test("the ribbon says when it was released and which TVs it works on", async () => {
  const { Ribbon, worksOn } = await import("../build/page/app-parts.js");
  const html = render(h(Ribbon, { entry: entry("r", "verified", { released: "2026-12-04" }) }));
  assert.match(html, /<bdi>Updated Dec 4<\/bdi>/);
  assert.match(html, /2017 TVs and newer/);
  assert.equal(worksOn({ minTizen: "5.5" }), "2020 TVs and newer");
  assert.equal(worksOn({ minTizen: "4.0", maxTizen: "5.5" }), "2018 to 2020 TVs");
  assert.equal(worksOn({ minTizen: "5.5", maxTizen: "5.5" }), "2020 TVs");
  assert.equal(worksOn({ minTizen: "12.0" }), "Tizen 12.0+");
  assert.doesNotMatch(render(h(Ribbon, { entry: entry("o", "verified") })), /Updated/);
  // an app found on the TV: no version is claimed for it
  assert.match(html, /Version/);
  const on = (status, version) =>
    render(h(Ribbon, { entry: entry("o", "verified"), installed: { status, version } }));
  assert.doesNotMatch(on("installed", ""), /Version/);
  assert.match(on("installing", ""), /Version/, "its first install: the version that comes");
});

test("you need and new in show only when the entry says so", async () => {
  const { Needs, NewIn } = await import("../build/page/app-parts.js");
  const e = entry("j", "verified", {
    requires: ["own-server", "gamepad"],
    changes: "Plays HDR.",
    released: "2026-12-01"
  });
  assert.match(render(h(Needs, { entry: e })), /Your own media server.*A gamepad/);
  assert.equal(render(h(Needs, { entry: entry("n", "verified") })), "");
  const day = Date.parse("2026-12-03T12:00:00Z");
  assert.match(render(h(NewIn, { entry: e, updateReady: false, now: day })), /New in.*Plays HDR\./);
  const later = day + 30 * 86400000;
  assert.equal(render(h(NewIn, { entry: e, updateReady: false, now: later })), "");
  assert.match(render(h(NewIn, { entry: e, updateReady: true, now: later })), /Plays HDR\./);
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
  const { ReachList } = await import("../build/page/app-parts.js");
  const panel = render(h(ReachList, { entry: mod }));
  assert.match(panel, /\u202aapi\.github\.com, sponsor\.ajay\.app\u202c/);
});

test("what it can reach: the debugger warning first, any site with no list", async () => {
  const { ReachList } = await import("../build/page/app-parts.js");
  const open = entry("open", "reviewed", { hosts: ["*"], debugStart: true, privileges: [] });
  const panel = render(h(ReachList, { entry: open }));
  assert.match(panel, /class="g w"[\s\S]*Any site<small>/);
});

test("a long list of languages is one line with Read more, which shows them all", async () => {
  const { About } = await import("../build/page/app-parts.js");
  const codes =
    "en af ar be bg bn ca cs cy da de el eo es et eu fa fi fil fr gl gsw he hi hr hu".split(" ");
  const about = (languages, open) =>
    render(h(About, { entry: entry("a", "reviewed", { languages }), open, onOpen() {} })).replace(
      /<\/?bdi>/g,
      ""
    );
  const cut = about(codes, false);
  assert.match(cut, /English, Afrikaans, .*Català…<.*Read more/, "whole names");
  assert.doesNotMatch(cut, /Magyar/);
  const all = about(codes, true);
  assert.match(all, /English, Afrikaans, .*Esperanto, .*Schwiizerdütsch, .*Magyar</);
  assert.doesNotMatch(all, /Read more|…/);
  assert.doesNotMatch(about(["en", "it"], false), /Read more/);
});

test("the app page shows the app's description, facts and phone links in its language", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const { setLanguage } = await import("../build/page/i18n.js");
  const described = entry("doc", "reviewed", {
    description: "Line one.\n\nLine two.",
    license: "GPL-3.0-only",
    languages: ["en", "it", "bg", "bn", "pt", "zh-CN", "xx"],
    listed: "2026-10-02",
    links: { homepage: "https://doc.example/", source: "https://github.com/a/doc" },
    localized: { it: { summary: "Riassunto", description: "Descrizione." } }
  });
  const page = (e) => render(h(AppParts, { entry: e, state: state([e]), store: view(state([e])) }));
  const html = page(described);
  assert.match(html, />About</);
  assert.match(html, /Line one\.\n\nLine two\./);
  assert.match(html, /GPL-3\.0-only/);
  assert.match(
    html.replace(/<\/?bdi>/g, ""),
    /English, Italiano, Български, বাংলা, Português, 中文（简体）</
  );
  assert.match(html, /Listed since.*Oct 2/);
  assert.match(html, /<span>Links<\/span>/);
  const { linksOf } = await import("../build/page/app-extra.js");
  assert.deepEqual(linksOf(described), [
    ["Website", "https://doc.example/"],
    ["Source code", "https://github.com/a/doc"]
  ]);
  // a website that is the source code is listed once
  const same = { ...described, links: { homepage: "https://g/x", source: "https://g/x" } };
  assert.deepEqual(linksOf(same), [["Source code", "https://g/x"]]);
  assert.doesNotMatch(page(entry("bare", "reviewed")), /<span>Links<\/span>|On your phone/);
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

test("an icon on its way is a quiet plate, not a letter; given up, the letter", async () => {
  const { AppIcon, setIconSources } = await import("../build/page/kit.js");
  setIconSources({}, ["tube"]);
  try {
    assert.doesNotMatch(render(h(AppIcon, { id: "tube", name: "Tube", size: 52 })), />T</);
    setIconSources({}, []);
    assert.match(render(h(AppIcon, { id: "tube", name: "Tube", size: 52 })), />T</);
  } finally {
    setIconSources({});
  }
});

test("kept screenshots make a strip; none leaves it out", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const e = entry("tube", "verified");
  const plain = render(h(AppParts, { entry: e, state: state([e]), store: view(null) }));
  assert.doesNotMatch(plain, /ap-shots/);
  const s = state([e], { screenshots: { tube: ["a".repeat(64), "b".repeat(64)] } });
  const html = render(h(AppParts, { entry: e, state: s, store: view(s) }));
  assert.equal(html.match(/class="ap-shot[ "]/g).length, 2);
});

test("the store's own page offers no Open, and Remove last", async () => {
  await import("../build/page/screens/index.js");
  const { AppParts } = await import("../build/page/app-view.js");
  const e = entry("tizenshelf", "verified");
  const buttons = (updateVersion) => {
    const app = { entryId: e.id, version: "1.0.0", status: "installed", updateVersion };
    const s = state([e], { apps: [app] });
    const html = render(h(AppParts, { entry: e, state: s, store: view(s) }));
    return html
      .match(/id="f-app-(primary|open|more|report-btn|remove)"/g)
      .map((id) => id.slice(10, -1));
  };
  assert.deepEqual(buttons(null), ["report-btn", "remove"]);
  assert.deepEqual(buttons("1.1.0"), ["primary", "report-btn", "remove"]);
});

test("a kept copy the engine will not decode ahead still shows; one decoded after Back joins nothing", async (t) => {
  const { fakeDocument, until } = await import("./page-fake.mjs");
  const preact = require("preact");
  // every picture's decode is held here, settled by the test
  const held = [];
  const doc = fakeDocument((el) => {
    if (el.localName === "img")
      el.decode = () => new Promise((yes, no) => held.push({ el, yes, no }));
  });
  globalThis.document = doc;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const { Screenshots } = await import("../build/page/app-shots.js");
  const { setMade } = await import("../build/page/art.js");
  // the store keeps each one's copy at the strip's size: the strip shows that file, never the
  // whole screenshot
  setMade(["a", "b", "c", "d"].map((sha) => sha + ".shot1.jpg"));
  t.after(() => setMade([]));
  const root = doc.body.appendChild(doc.createElement("div"));
  const e = entry("tube", "verified");
  const strip = (shas) => preact.render(h(Screenshots, { entry: e, shas, onOpen() {} }), root);
  // the pictures in each box (its plate and badge stay), without the copies that lift
  const all = (el) =>
    el.childNodes.filter((c) => c.localName === "img" || c.localName === "canvas");
  const shown = (el) => all(el).filter((c) => c.className !== "lf");
  const pics = () => root.querySelectorAll(".ap-pic").map((el) => shown(el).length);
  strip(["a", "b", "c"]);
  await until(() => held.length === 3, "each screenshot asked for its decode");
  assert.deepEqual(
    held.map((x) => x.el.src.replace(/^.*\//, "")),
    ["a.shot1.jpg", "b.shot1.jpg", "c.shot1.jpg"]
  );
  assert.deepEqual(pics(), [0, 0, 0]);
  // decoded: it joins. Loaded but not decoded ahead: it joins as loaded. Broken: its plate stays.
  held[0].yes();
  Object.assign(held[1].el, { complete: true, naturalWidth: 1 });
  held[1].no(new Error("no decode"));
  Object.assign(held[2].el, { complete: true, naturalWidth: 0 });
  held[2].no(new Error("broken"));
  await until(() => pics()[1] === 1, "the loaded picture joined");
  assert.deepEqual(pics(), [1, 1, 0]);
  // what the focus lifts is there before the focus comes
  assert.equal(all(root.querySelector(".ap-pic")).length, 2);
  // Back before the decode: the page is gone, the picture joins nothing
  strip(["d"]);
  await until(() => held.length === 4, "the next screenshot asked for its decode");
  const box = root.querySelector(".ap-pic");
  preact.render(null, root);
  held[3].yes();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(held[3].el.parentNode, null);
  assert.equal(all(box).length, 0);
  assert.equal(root.querySelector("img"), null);
});

test("About: the description, its facts, or nothing; a long one is cut", async () => {
  const { About, cutText } = await import("../build/page/app-parts.js");
  const about = (e, open = false) => render(h(About, { entry: e, open, onOpen: () => {} }));
  const described = about(entry("d", "verified", { description: "Long text" }));
  assert.match(described, /Long text/);
  assert.doesNotMatch(described, /ap-rib|Read more/);
  const facts = about(entry("f", "verified", { license: "MIT" }));
  assert.match(facts, /ap-rib small.*MIT/);
  assert.doesNotMatch(facts, /<p/);
  assert.equal(about(entry("n", "verified")), "");
  const long = Array.from(
    { length: 12 },
    () => "A line of sixty letters or so, written to fill the column."
  ).join("\n");
  assert.match(about(entry("l", "verified", { description: long })), /Read more/);
  assert.doesNotMatch(about(entry("l", "verified", { description: long }), true), /Read more/);
  assert.equal(cutText("short"), null);
  assert.equal(cutText(long).split("\n").length, 8);
  assert.match(cutText(long), /column\u2026$/);
  assert.match(cutText("word ".repeat(200)), /^(word ){95,}word\u2026$/);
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
  const { AppParts } = await import("../build/page/app-view.js");
  const { healthTitle } = await import("../build/page/screens/settings/health.js");
  const e = entry("w", "verified");
  const html = (updateVersion) => {
    const app = {
      entryId: "w",
      version: "1.0.0",
      status: "installed",
      updateVersion,
      withdrawn: "It sent data home"
    };
    const s = state([e], { apps: [app] });
    return render(h(AppParts, { entry: e, state: s, store: view(s) }));
  };
  // two sentences: the fact, then the reason ended with a full stop and what to do
  assert.match(html("1.1.0"), /This version was withdrawn.*It sent data home\..*Update it now/);
  assert.match(html(null), /No safe version is offered yet/);
  assert.equal(healthTitle("withdrawn"), "Withdrawn versions");
  assert.equal(healthTitle("self-update"), "Store update");
});
