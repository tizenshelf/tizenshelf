// SPDX-License-Identifier: GPL-3.0-only
// Layout, alignment and budget check of every store screen state, in every shipped language (plus a
// pseudo language "xl" whose strings are 40 % longer than English), at 1920x1080 and 1280x720, at
// text scales 100, 115 and 130 %, on the tv-harness's Chromium. A render whose inputs passed before
// is skipped (screen-keys.mjs: the verdict cache, --cache file[,more], default
// node_modules/.cache/tizenshelf/screens.json); --full renders every one (the release sweep),
// --pr part of them (a pull request's sweep: 1920x1080, the smallest and largest text, nine
// languages), and --screens, --locales (or --lang) and --sizes (or --size) pick the matrix by hand. --no-build uses
// build/ as it is. Beside them the phone page's states (phone-shots.mjs) in the same languages,
// unless --screens leaves "phone" out or --only narrows the sweep.
//
//   npm run verify:screens -- [shots-dir] [--full] [--pr] [--screens home,settings] [--only text]
//       [--locales it,de] [--sizes 1920,1280] [--scale 100,130] [--shard 1/4] [--jobs 8] [--shots fail|all|none] [--no-perf]
//       [--full-speed] [--calibrate] [--profile tizen-9] [--fixtures dir] [--icons dir] [--key]
//       [--contrast]
//   npm run verify:screens -- --starts 20 --against <checkout> [--only my-apps-default] [--no-build]
//   npm run verify:screens -- --starts 3 --against <checkout of v0.10.1> --judge [--only home-default]
//
// Builds the page and serves it with a fake store service answering the states in
// test/fixtures/screens/*.json. For each render it checks text (cut off, outside its box), sibling
// boxes overlapping, content past its panel or the safe area, grid alignment, page errors, and that
// every scroll region ([data-scroll]) reaches its end with the D-pad and shows its hint
// (verify-layout.mjs). Any failure exits 1. The base renders (en, 1920x1080, 100 %) of each
// fixture's first state also measure the key latency and heap on the
// profile's throttled CPU (skip with --no-perf). PNGs (failed renders, plus the en and it base
// renders; --shots all for every one) and report.json go to the shots folder, never inside the
// repo (default: <tmp>/tizenshelf-screens). --fixtures renders another folder of fixtures (the
// screenshots in site/ use docs/screens) and --icons serves <dir>/<sha256> for an app icon. Needs the tv-harness checkout (TV_HARNESS, default:
// next to the repo's parent folder) for its Playwright and profiles.
//
// Fixture file: { "screen": "home", "state": {shared /state overrides}, "states": [ {
//   "name": "default", "route": "home" (default: screen), "params": {}, "langs": ["en"] (default all),
//   "state": {overrides}, "saved": "auto" (saved language; default the render's),
//   "entries": [{id, ...overrides}] (first in the catalog; an id of a sample, e.g. "long-app", moves it),
//   "only": [ids] (the catalog holds just these apps),
//   "testing": {overrides} (GET /testing), "health": [GET /health rows], "events": [{type,data}] (sent once the page has drawn the first state; each one
//   makes it read /state again), "later": {overrides} (/state from the second read on: what changed
//   while the page showed), "shows": ".rb" (checked once this shows: what the change brings),
//   "keys": ["ArrowDown"] ("ArrowEnd" and "ArrowStart" go along the reading direction), "perf": true,
//   "focus": "rail-search" (the item the keys must leave focused), "open": "search" (the screen
//   they must leave open), "lands": true (the last key puts the focus there in one frame: no other
//   item lights up in between), "still": true (the screen fits, so the keys must not have moved it nor hidden
//   the top bar), "reads": ".ap-tv li" (long text: each of these is whole on the screen at some stop on
//   the way down with Down alone, and again on the way up),
//   "fresh": true (on a page where no key was pressed yet: what opens by itself opens only there;
//   false: on one where a key was, so nothing does),
//   "kept": "img.os-art" (opened again until it shows this: pictures drawn before and kept),
//   "tizen": "6.5" (the TV says that it has this version; without it, none),
//   "pending": ["/health"] (routes that never answer: the loading state), "fail": ["/health"] (routes
//   that answer 500, with "code": "BUSY_APP_RUNNING" when it is given), "service": "starting" | "impostor" | "port" (the start screen: /state never
//   answers, /whoami fails its proof, or the service's port note says another program holds its port) } ] }
//
// --contrast renders with the TV's high contrast on (each render's name ends in "hc"): the focus
// ring is then one solid white edge, and a tab at rest has white words as the open one has.
//
// --starts measures no layout: it times that many throttled starts of one state in this build and as
// many in the build of another checkout (a path from the repository's root), five of each in turn,
// and prints when each step of the start came (ms, medians). It has no limit and never fails on a
// number. Both builds get this script, its fixtures and one throttle, so only the page differs.
// With --judge the start of each fixture's first state is held to its budget. The same page starts up
// to twice as fast on another machine, whatever a reference work takes there, so the yardstick is a
// page: Home of the release v0.10.1 (PINNED), started in turn with each state. CI does it in ci.yml
// (smooth-part); a red line names the starts of both, so it shows which of them was slow.
//
// Also: [--cache file[,more]] [--no-build] [--snapshot] (the report gets each render's DOM and
// style digest: selection-check.mjs compares them).
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import {
  BROWSER_REFERENCE_MS,
  browserReference,
  median,
  throttle
} from "../../../scripts/calibrate.mjs";
import { buildPage, bundlePage } from "./build-page.mjs";
import { buildWidget } from "./build-widget.mjs";
import {
  KEY_ROOM,
  focusRing,
  focusWalk,
  labelAt,
  liftCut,
  lineRoom,
  measure,
  plateRoom,
  scrollRegions,
  wholeInPage
} from "./verify-layout.mjs";
/** Clear room around a focused, lifted plate (px in the 1920 frame): navigation rule. */
const PLATE_ROOM = 12;
/** Least room from a focused row icon's ring to the edge of the row's plate (px in the 1920 frame). */
const RING_ROOM = 12;
import { listenFree, routeService } from "./service-route.mjs";
import {
  cssRules,
  keyParts,
  loadCache,
  matrix,
  mergeCaches,
  renderKey,
  styleKey
} from "./screen-keys.mjs";

const core = createRequire(import.meta.url)("@tizenshelf/core");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.join(root, "..", "..");
const ownFixtures = path.join(root, "test", "fixtures", "screens");
const TOKEN = "tok";
// Every render's day and time, so the fixtures' dates (a catalog fetched on 1 December) read the
// same on any machine, on any day and in any time zone: UTC, and a clock that runs on from here.
const CLOCK = `(function () {
  var D = Date, off = ${Date.parse("2026-12-01T18:00:00Z")} - D.now();
  function F() {
    if (!(this instanceof F)) return new D(D.now() + off).toString();
    if (arguments.length === 0) return new D(D.now() + off);
    return new (Function.prototype.bind.apply(D, [null].concat([].slice.call(arguments))))();
  }
  F.prototype = D.prototype;
  F.now = function () { return D.now() + off; };
  F.parse = D.parse;
  F.UTC = D.UTC;
  Date = F;
})();`;
const BUDGET = { startMs: 1500, keyP95Ms: 100, heapMB: 60, presses: 50 };
/**
 * The page that --judge measures with, and what its Home counts as (ms). On 8 of GitHub's machines
 * the Home of 27 December 2026 started in 1,172 ms, and took 1.01 times as long as this one.
 */
const PINNED = { release: "v0.10.1", state: "home-default", startMs: 1160 };
const KEY_ROUNDS = 3;
const GRID = { left: 96, col: 122, gutter: 24 };
const SAFE = { top: 54, bottom: 1026, left: 96, right: 1824 };
const SIZES = { 1920: { width: 1920, height: 1080 }, 1280: { width: 1280, height: 720 } };
const SCALES = [100, 115, 130];
const PSEUDO = "xl";

const args = process.argv.slice(2);
const VALUED = [
  "--only",
  "--profile",
  "--screens",
  "--lang",
  "--locales",
  "--size",
  "--sizes",
  "--scale",
  "--shard",
  "--jobs",
  "--shots",
  "--fixtures",
  "--icons",
  "--starts",
  "--against"
];
const flag = (name) => args.includes(name);
const contrast = args.includes("--contrast");
const option = (name, fallback) => (flag(name) ? args[args.indexOf(name) + 1] : fallback);
const list = (name) => option(name)?.split(",").filter(Boolean);
const positional = args.filter((a, i) => !a.startsWith("--") && !VALUED.includes(args[i - 1]));
const outDir = path.resolve(positional[0] ?? path.join(tmpdir(), "tizenshelf-screens"));
if (!path.relative(repo, outDir).startsWith("..")) {
  console.error("the shots folder must be outside the repo: " + outDir);
  process.exit(2);
}
const fixtureDir = path.resolve(option("--fixtures", ownFixtures));
const iconDir = option("--icons");
const starts = Number(option("--starts", "0"));
const judge = flag("--judge");
if (flag("--starts") && !(starts > 0 && option("--against"))) {
  console.error("usage: --starts <number> --against <checkout>");
  process.exit(2);
}
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const harnessRequire = createRequire(path.join(harness, "package.json"));
const { chromium } = harnessRequire("playwright-core");
const { applyToPage, browserExecutable, chromiumArgs } = await import(
  pathToFileURL(path.join(harness, "src", "performance.mjs")).href
);
const { loadProfile } = await import(pathToFileURL(path.join(harness, "src", "profiles.mjs")).href);

const results = []; // { render, check, ok, detail }
const record = (render, check, ok, detail) =>
  results.push({ render, check, ok, detail: detail ?? "" });

// ---- build, static checks ----
mkdirSync(outDir, { recursive: true });
if (!flag("--no-build"))
  execFileSync("npm", ["run", "build", "--silent"], { cwd: repo, stdio: "inherit" });
const dist = path.join(outDir, "dist");
await buildPage(dist);
// The policy the TV puts on the page: read from the config.xml the store ships, never copied.
const { stage } = await buildWidget({ outDir: path.join(outDir, "widget"), env: {} });
const POLICY = core.configXml.readConfigXml(
  readFileSync(path.join(stage, "config.xml"), "utf8")
).csp;
if (!POLICY) throw new Error("The store's config.xml has no content security policy");
const css = readFileSync(path.join(dist, "page.css"), "utf8");
const html = readFileSync(path.join(dist, "index.html"), "utf8");
for (const [what, pattern] of [
  ["var(", /var\(/],
  ["grid", /display:\s*(inline-)?grid|grid-template|grid-area/],
  ["gap", /(^|[;{\s])(grid-)?gap:/],
  ["backdrop-filter", /backdrop-filter/]
]) {
  record("static", "css " + what, !pattern.test(css));
}
record(
  "static",
  "inline scripts",
  !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html) && !/\son\w+\s*=/i.test(html)
);

/** The stylesheet with every font size (and px line height in `font:`) times `scale` %. */
function scaledCss(scale) {
  const k = scale / 100;
  const px = (v) => String(Math.round(parseFloat(v) * k * 10) / 10) + "px";
  return css
    .replace(/font-size:\s*([\d.]+)px/g, (_, v) => "font-size:" + px(v))
    .replace(
      /(font:[^;}]*?)([\d.]+)px(\/([\d.]+)px)?/g,
      (_, head, size, slash, lh) => head + px(size) + (slash ? "/" + px(lh) : "")
    );
}

// The served page.js is the shipped bundle plus a hook module that runs first: it adds the pseudo
// language and exposes the router and focus to this tool. Both are joined by build-page.mjs's own
// bundlePage from the same build/esm modules, so the page checked holds every module of the page
// that ships (checked below) and each module once (singletons are shared).
const buildDir = path.join(root, "build", "page");
const esmDir = path.join(root, "build", "esm");
const esm = (f) => JSON.stringify(path.join(esmDir, f));
writeFileSync(
  path.join(outDir, "verify-hook.js"),
  `import { h, render } from "preact";
import { sourceStrings } from ${esm("i18n.js")};
import { LANGUAGES } from ${esm("lang/index.js")};
import { router, screenFor } from ${esm("router.js")};
import { focus } from ${esm("focus.js")};
import { createStore, replaceShared, sharedStore } from ${esm("state.js")};
import { browserIo } from ${esm("api.js")};
import { Shell } from ${esm("shell.js")};
import { timing } from ${esm("result-box.js")};
// a box that says what ended stays while the render is checked (on the TV it leaves after 5 s)
timing.showMs = 3600000;
if (window.__verifyLang === ${JSON.stringify(PSEUDO)}) {
  var words = "lunghe parole di prova per allungare ogni frase".split(" ");
  var src = sourceStrings(), dict = {};
  Object.keys(src).forEach(function (key) {
    var s = src[key], add = Math.ceil(s.length * 0.4), extra = "";
    for (var i = 0; extra.length < add; i += 1) extra += " " + words[i % words.length];
    dict[key] = s + extra;
  });
  LANGUAGES.push({ code: ${JSON.stringify(PSEUDO)}, file: "xl", name: "Pseudo lungo", rtl: false, plural: "one", dict: dict });
}
// Each render is a TV of its own: what the page kept in its storage on another render (failures
// it dismissed, what it told) is not this fixture's, so storage starts empty at each load and swap.
var forget = function () {
  try { localStorage.clear(); } catch (e) {}
};
forget();
// The next render in place: a new store on the render's fixture (r= tag), the route, and a fresh
// Shell (every screen and overlay mounted anew, so no state, focus, history or scroll offset is left
// over). Screens take the shared store, so they get the new one.
// The last moves of the focus, the keys, the screens and the items, with the time of each: a check that
// finds the focus elsewhere says how it got there.
window.__trail = [];
var trail = window.__step = function (what) {
  window.__trail.push(Math.round(performance.now()) + " " + what);
  if (window.__trail.length > 24) window.__trail.shift();
};
focus.onChange(function (id) { trail(String(id)); });
// (an item that goes and one that comes: either can move the focus)
var there = {}, reg = focus.register, unreg = focus.unregister;
focus.register = function (id) {
  if (!there[id]) trail("+" + id);
  there[id] = 1;
  return reg.apply(focus, arguments);
};
focus.unregister = function (id) {
  if (there[id]) trail("-" + id);
  delete there[id];
  return unreg.apply(focus, arguments);
};
router.subscribe(function () { there = {}; trail("> " + router.current().name); });
document.addEventListener("keydown", function (e) { trail("[" + e.key + "]"); }, true);
var go = router.go;
window.__os = { router: router, screenFor: screenFor, focus: focus,
  end: function () { render(null, document.getElementById("root")); sharedStore().stop(); },
  swap: function (r, route, params) {
    var root = document.getElementById("root");
    // unmounted first, so the old Shell does not see the route change (it would restore its focus)
    render(null, root);
    window.__trail = [];
    there = {};
    sharedStore().stop();
    forget();
    window.__r = r;
    var store = createStore(browserIo());
    replaceShared(store);
    store.start();
    router.go = go; // (labelsMoved holds the page on its screen)
    router.go(route, params);
    focus.clear();
    render(h(Shell, null), root);
    return router.current().name;
  } };
`
);
// the hook first: an ES module's imports run in order, the page's entry after it
writeFileSync(
  path.join(outDir, "verify-entry.js"),
  'import "./verify-hook.js";\nimport ' + esm("index.js") + ";\n"
);
const shipped = await bundlePage(
  path.join(root, "build", "esm", "index.js"),
  path.join(outDir, "shipped-page.js")
);
const served = new Set(
  await bundlePage(path.join(outDir, "verify-entry.js"), path.join(dist, "page.js"))
);
const missing = shipped.filter((f) => !served.has(f));
record(
  "static",
  "the page checked holds every module that ships",
  missing.length === 0,
  missing.join(" ")
);
const { LANGUAGES } = await import(
  pathToFileURL(path.join(buildDir, "lang", "index.js")).href
).then((m) => m.default ?? m);

// ---- fixtures and registered screens ----
const walk = (dir, ext) =>
  readdirSync(dir).flatMap((n) => {
    const f = path.join(dir, n);
    return statSync(f).isDirectory() ? walk(f, ext) : f.endsWith(ext) ? [f] : [];
  });
// --key: what the sweep's result depends on, hashed (CI skips a sweep that passed on the same key):
// the served page, the fixtures, this tool, the tv-harness's commit and the language files.
if (flag("--key")) {
  const hash = createHash("sha256");
  const scripts = path.join(root, "scripts");
  for (const [dir, files] of [
    [dist, walk(dist, "")],
    [fixtureDir, walk(fixtureDir, ".json")],
    [repo, walk(path.join(root, "src", "page", "lang"), ".json")],
    // the phone page, checked after the TV screens
    [repo, walk(path.join(root, "src", "phone"), "")],
    [repo, walk(path.join(root, "test", "fixtures", "phone"), ".json")],
    [
      repo,
      [
        path.join(scripts, "verify-screens.mjs"),
        path.join(scripts, "verify-layout.mjs"),
        path.join(scripts, "screen-keys.mjs"),
        path.join(scripts, "phone-shots.mjs")
      ]
    ]
  ])
    for (const f of files) hash.update(path.relative(dir, f) + "\0").update(readFileSync(f));
  hash.update(execFileSync("git", ["rev-parse", "HEAD"], { cwd: harness, encoding: "utf8" }));
  console.log("screens key " + hash.digest("hex"));
  process.exit(0);
}
const registered = walk(path.join(root, "src", "page", "screens"), ".tsx").flatMap((f) =>
  [...readFileSync(f, "utf8").matchAll(/registerScreen\(\{\s*name:\s*"([^"]+)"/g)].map((m) => m[1])
);
/** What GET /testing answers while nothing waits and no computer is known. */
const NO_TESTING = {
  on: true,
  list: { state: "ok", made: "2026-12-01T17:00:00Z", checked: "2026-12-01T17:30:00Z", left: 0 },
  rows: [],
  pictures: [],
  apps: [],
  computer: { open: false, ended: false, ask: null, known: [] },
  log: []
};
const states = [];
for (const file of walk(fixtureDir, ".json").sort()) {
  const fx = JSON.parse(readFileSync(file, "utf8"));
  (fx.states ?? []).forEach((s, i) =>
    states.push({
      ...s,
      screen: fx.screen,
      route: s.route ?? fx.route ?? fx.screen,
      id: fx.screen + "-" + s.name,
      state: { ...(fx.state ?? {}), ...(s.state ?? {}) },
      testing: { ...NO_TESTING, ...(fx.testing ?? {}), ...(s.testing ?? {}) },
      perf: s.perf ?? i === 0
    })
  );
}
for (const name of fixtureDir === ownFixtures ? registered : []) {
  record(
    "fixtures",
    "screen " + name,
    states.some((s) => s.route === name),
    "no fixture state routes to it"
  );
}

// ---- fake store service ----
// A realistic snapshot: three real apps, five labelled samples, some installed, one install running.
const entry = (id, name, category, badge, extra = {}) => ({
  id,
  name,
  summary: "Summary of " + name + " for the verify screens",
  category,
  kind: "tizenbrew-app",
  source: { type: "github-release", repo: "sample/" + id, ownerId: 1, tag: "v1.2.0", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 2516582 },
  author: { name: "Sample author", confirmed: true },
  badge,
  privileges: ["http://tizen.org/privilege/internet"],
  hosts: ["example.com"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" },
  ...extra
});
// A kept app icon drawn here (never the store's own mark, which no app has), so the screens show
// both an icon and letter tiles: a teal to blue field with a light ring.
const ICON_SHA = "1".repeat(64);
// Screenshots: PNGs drawn here, a gradient with a bar and tiles in a hue of their own, served as kept
// pictures under the hashes "2...", "3...", "4...", "5..." (1920x1080, a TV's screen), "6..."
// (1920x1440, a photo of a TV, 4:3) and "7..." (1920x822, a film frame, 21:9): the art must fill
// the frame with both, with no edge showing. The bar carries
// one-pixel lines like a line of text, so a picture scaled or re-encoded too small shows as soft.
const crc32 = (buf) => {
  let c = -1;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
};
const screenshotPng = (rgb, hgt = 1080) => {
  const w = 1920;
  const rows = Buffer.alloc((w * 3 + 1) * hgt);
  for (let y = 0; y < hgt; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const bar = y < 135;
      const text = y > 40 && y < 95 && x > 60 && x < 900 && (x % 6 === 0 || y % 9 === 0);
      const tile = y > 450 && y < 840 && x % 450 > 90 && x % 450 < 420;
      const k = text ? 1 : bar ? 0.35 : tile ? 0.9 : 0.25 + (0.35 * (hgt - y)) / hgt;
      const at = y * (w * 3 + 1) + 1 + x * 3;
      rgb.forEach((v, i) => (rows[at + i] = Math.round(v * k)));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(hgt, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0))
  ]);
};
const ICON_PNG = (() => {
  const n = 256;
  const rows = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const t = (x + y) / (2 * n);
      const r = Math.hypot(x - n / 2, y - n / 2);
      const ring = r > 62 && r < 86;
      const at = y * (n * 3 + 1) + 1 + x * 3;
      const rgb = ring
        ? [236, 250, 246]
        : [Math.round(20 + 30 * t), Math.round(170 - 90 * t), Math.round(160 + 70 * t)];
      rgb.forEach((v, i) => (rows[at + i] = v));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(n, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0))
  ]);
})();
/** A w x h PNG, RGB or (with `alpha`) RGBA, each pixel from `at(x, y)`. */
const png = (w, hgt, alpha, at) => {
  const k = alpha ? 4 : 3;
  const rows = Buffer.alloc((w * k + 1) * hgt);
  for (let y = 0; y < hgt; y += 1)
    for (let x = 0; x < w; x += 1) rows.set(at(x, y), y * (w * k + 1) + 1 + x * k);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(hgt, 4);
  ihdr.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0))
  ]);
};
// (a fixed sequence, so a picture is the same on every run and its render key holds)
const noise = (x, y) => {
  let v = (x * 374761393 + y * 668265263) | 0;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
};
// Pictures as a real catalog has them, unlike the calm ones above: "9..." a bright photo (sky and
// sunlit ground, nearly white at the top), "a..." a dark busy one (fine speckle with bright
// points, like a poster wall at night), "b..." a tall one (1080x1920, a phone's screen)
const REAL = [
  png(1920, 1080, false, (x, y) => {
    const sky = y < 620;
    const t = sky ? y / 620 : (y - 620) / 460;
    const cloud = sky && noise(x >> 5, y >> 5) > 0.7 ? 18 : 0;
    return sky
      ? [Math.min(255, 238 + cloud), Math.min(255, 244 + cloud - 20 * t), 255 - 30 * t]
      : [230 - 60 * t, 214 - 70 * t, 150 - 60 * t];
  }),
  png(1920, 1080, false, (x, y) => {
    const n = noise(x, y);
    const block = noise(x >> 4, y >> 4);
    const v = n > 0.985 ? 250 : 20 + 110 * block * n;
    return [v, v * 0.9, v * (0.7 + 0.6 * block)];
  }),
  png(1080, 1920, false, (x, y) => {
    const band = Math.floor(y / 240) % 2 === 0;
    return band ? [250, 238, 210] : [40 + x / 12, 90, 150];
  })
];
// An icon whose picture keeps a transparent margin a fifth of its size, around a light triangle
// (as some catalog icons are drawn, with no plate of their own)
const MARGIN_ICON_SHA = "c".repeat(64);
const MARGIN_ICON_PNG = png(256, 256, true, (x, y) => {
  const inside = y > 52 && y < 204 && Math.abs(x - 128) < (y - 52) / 2;
  return inside ? [150, 110, 240, 255] : [0, 0, 0, 0];
});
// Icons with rounded corners of their own, opaque inside them: "d..." a gradient plate (radius a
// quarter of its size) with a light ring near its edges, "e..." a dark plate (radius a fifth) with a
// light disc whose top is 4 % from the icon's top edge. Neither may be cut nor show a notch.
const roundedIcon = (radius, at) =>
  png(256, 256, true, (x, y) => {
    const r = 256 * radius;
    const dx = Math.max(0, Math.abs(x + 0.5 - 128) - (128 - r));
    const dy = Math.max(0, Math.abs(y + 0.5 - 128) - (128 - r));
    return Math.hypot(dx, dy) > r ? [0, 0, 0, 0] : at(x, y).concat(255);
  });
const ROUNDED_ICON_SHA = "d".repeat(64);
const PLATE_ICON_SHA = "e".repeat(64);
const ROUNDED_ICONS = [
  [
    ROUNDED_ICON_SHA,
    roundedIcon(0.25, (x, y) => {
      const t = (x + y) / 512;
      const ring = Math.abs(Math.hypot(x - 128, y - 128) - 96) < 10;
      return ring ? [240, 248, 250] : [Math.round(60 + 90 * t), Math.round(200 - 110 * t), 220];
    })
  ],
  [
    PLATE_ICON_SHA,
    roundedIcon(0.2, (x, y) => (Math.hypot(x - 128, y - 82) < 72 ? [235, 236, 240] : [38, 40, 46]))
  ]
];
/** How each fixture icon fits a card (art.tsx Fit): read from its pixels, never from its name. */
const FIT_OF = {
  ["1".repeat(64)]: "square",
  [MARGIN_ICON_SHA]: "logo",
  [ROUNDED_ICON_SHA]: "rounded",
  [PLATE_ICON_SHA]: "rounded"
};
const SHOTS = new Map([
  ...[
    [224, 54, 44],
    [63, 175, 243],
    [95, 220, 159],
    [255, 199, 44],
    [170, 120, 230],
    [240, 130, 70]
  ].map((rgb, i) => [
    String(i + 2).repeat(64),
    screenshotPng(rgb, [1080, 1080, 1080, 1080, 1440, 822][i])
  ]),
  ...REAL.map((body, i) => ["9ab"[i].repeat(64), body]),
  [MARGIN_ICON_SHA, MARGIN_ICON_PNG],
  ...ROUNDED_ICONS
]);
const ENTRIES = [
  entry("tizentube", "TizenTube", "video", "verified", {
    kind: "tizenbrew-mods",
    hosts: ["sponsor.ajay.app", "dearrow-thumb.ajay.app", "i.ytimg.com"],
    observedHosts: ["sponsor.ajay.app", "api.github.com"],
    siteHosts: ["youtube.com", "googlevideo.com", "ytimg.com"],
    description:
      "Removes the ads from YouTube's TV site and adds SponsorBlock and DeArrow.\n\nRuns as a site modification: the TV opens YouTube and the module's script runs inside it.",
    license: "GPL-3.0-only",
    links: { homepage: "https://tizentube.app", source: "https://github.com/reisxd/TizenTube" }
  }),
  entry("nuvio", "Nuvio", "video", "verified"),
  entry("jellyfin", "Jellyfin", "video", "verified"),
  entry("sample-player", "Sample Player", "audio", "verified"),
  entry("sample-photos", "Sample Photos", "photos", "reviewed"),
  entry("sample-tools", "Sample Tools", "tools", "reviewed"),
  entry("sample-game", "Sample Game", "games", "community"),
  entry("sample-dev", "Sample Dev Kit", "developers", "community"),
  // Everything long at once: name, summary, author, source, version, 60 hosts, every privilege.
  entry("long-app", "Sample Media Centre Extended Edition Pro", "video", "verified", {
    summary:
      "Plays local and network media, keeps a watch history across rooms, syncs with your phone and shows subtitles in every language the TV knows, with a remote-friendly layout.",
    kind: "tizenbrew-mods",
    author: { name: "The Sample Collective of Independent Developers", confirmed: true },
    source: {
      type: "github-release",
      repo: "sample-collective-of-independent-developers/media-centre-extended",
      ownerId: 1,
      tag: "v12.34.567-beta.12",
      asset: "x"
    },
    artifact: { url: "u", sha256: "s", size: 123456789 },
    privileges: core.PUBLIC_PRIVILEGES,
    hosts: Array.from(
      { length: 60 },
      (_, i) =>
        ["api", "cdn", "images", "stream", "auth", "metadata"][i % 6] +
        "-" +
        i +
        ".media-centre-extended-example.org"
    ),
    observedHosts: Array.from(
      { length: 20 },
      (_, i) => "telemetry-region-" + i + ".observed-only.media-centre-extended-example.org"
    ),
    siteHosts: ["media-centre-extended-example.org", "very-long-content-delivery-network.example"],
    description: Array.from(
      { length: 6 },
      () =>
        "Plays local and network media, keeps a watch history across rooms and syncs with your phone."
    ).join("\n\n"),
    license: "GPL-3.0-or-later WITH Classpath-exception-2.0",
    links: {
      homepage:
        "https://media-centre-extended.sample-collective-of-independent-developers.example/",
      source: "https://github.com/sample-collective-of-independent-developers/media-centre-extended"
    },
    minTizen: "5.5",
    debugStart: true,
    rollout: { approvedBy: "auto", mergedAt: "2026-11-28T10:00:00Z" }
  })
];
const app = (entryId, extra = {}) => ({
  entryId,
  packageId: "sample." + entryId,
  version: "1.1.0",
  counter: 3,
  status: "installed",
  policy: "ask",
  installedAt: "2026-11-30T20:58:00",
  updateVersion: null,
  ...extra
});
const baseState = {
  apps: [app("nuvio", { updateVersion: "1.2.0" }), app("jellyfin"), app("sample-tools")],
  queue: [
    {
      entryId: "tizentube",
      kind: "install",
      reason: "user",
      state: "running",
      step: "download",
      percent: 40
    }
  ],
  catalog: {
    entries: ENTRIES,
    fetchedAt: "2026-12-01T00:00:00Z",
    version: 37,
    expires: "2027-01-01T00:00:00Z",
    stale: false
  },
  icons: { tizentube: ICON_SHA, jellyfin: ICON_SHA, "long-app": ICON_SHA },
  settings: {
    quietStart: "02:00",
    quietEnd: "06:00",
    unreviewed: true,
    language: "en",
    earlyGroup: false,
    defaultPolicy: "ask",
    firstRunDone: true
  },
  certificate: {
    validUntil: "2027-06-01T00:00:00Z",
    deviceIds: [],
    signsApps: true,
    sharedCopyPresent: false,
    present: true
  },
  health: { ok: true, problems: 0 }
};
const HEALTH = [
  { id: "developer-mode", ok: true, code: "dev-on" },
  { id: "install-service", ok: true, code: "service-ok" },
  { id: "free-space", ok: true, code: "space-ok", args: { mb: "1228" } },
  { id: "certificate", ok: true, code: "cert-valid", args: { date: "2027-06-01" } },
  {
    id: "catalog",
    ok: true,
    code: "catalog-ok",
    args: { date: "2026-12-01" },
    fix: "refresh-catalog"
  }
];
// Each document counts its own reads (`doc`, tagged by the page): the shared page still shows the
// render while the render's own page (the walk, the labels) starts, and its store reads again
// after an action (Home's QR code, 2.5 s after it rests). Counted together, that read made the
// own page's first read "later": a phone that paired before the page started, so no box.
const snapshot = (render, doc) => {
  const fx = render.fx;
  render.reads[doc] = (render.reads[doc] ?? 0) + 1;
  const merged = { ...baseState, ...fx.state, ...(render.reads[doc] > 1 ? fx.later : {}) };
  if (fx.entries) {
    // listed entries go first (a sample with the same id is moved there, with the overrides)
    const ids = fx.entries.map((e) => e.id);
    const added = fx.entries.map((e) => ({
      ...(ENTRIES.find((x) => x.id === e.id) ?? entry(e.id, e.name, "video", "verified")),
      ...e
    }));
    const rest = merged.catalog.entries.filter((e) => !ids.includes(e.id));
    merged.catalog = { ...merged.catalog, entries: added.concat(rest) };
  }
  if (fx.hidden) {
    // unreviewed apps while Settings hides them: the service sends them apart, for Search's count
    const hide = (e) => fx.hidden.includes(e.id);
    merged.catalog = {
      ...merged.catalog,
      entries: merged.catalog.entries.filter((e) => !hide(e)),
      hidden: merged.catalog.entries.filter(hide)
    };
  }
  if (fx.only) {
    // a catalog of just these apps
    merged.catalog = {
      ...merged.catalog,
      entries: merged.catalog.entries.filter((e) => fx.only.includes(e.id))
    };
  }
  // The render's language is the saved one (the TV's own for "saved": "auto"), or the shell resets
  // the page to the base one.
  merged.settings = {
    ...baseState.settings,
    ...merged.settings,
    language: fx.saved ?? render.lang
  };
  return merged;
};

const renders = new Map(); // id -> render, for the service
const service = createServer((req, res) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "X-TizenShelf-Token, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  };
  const url = new URL(req.url, "http://x");
  const render = renders.get(url.searchParams.get("r"));
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  const json = (body) => {
    res.writeHead(200, { ...cors, "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/icon/" + ICON_SHA) {
    // with CORS like the service's own icons: the page reads its colours for the key art
    res.writeHead(200, { ...cors, "Content-Type": "image/png" });
    return res.end(ICON_PNG);
  }
  const shot = SHOTS.get(url.pathname.slice("/icon/".length));
  if (shot) {
    res.writeHead(200, { ...cors, "Content-Type": "image/png" });
    return res.end(shot);
  }
  const icon = /^\/icon\/([0-9a-f]{64})$/.exec(url.pathname);
  if (icon && iconDir) {
    try {
      const body = readFileSync(path.join(iconDir, icon[1]));
      // with CORS, as the service serves them: the key art reads the icon's colours
      res.writeHead(200, { ...cors, "Content-Type": "image/png" });
      return res.end(body);
    } catch {
      return res.writeHead(404).end();
    }
  }
  if (url.pathname === "/whoami") {
    if (render?.fx.service === "impostor") return json({ proof: "0" });
    const nonce = url.searchParams.get("nonce") ?? "";
    return json({ proof: createHmac("sha256", TOKEN).update(nonce).digest("hex") });
  }
  const token = req.headers["x-tizenshelf-token"] ?? url.searchParams.get("token");
  if (token !== TOKEN || !render) return res.writeHead(403, cors).end();
  if (render.fx.service === "starting" || render.fx.service === "port")
    return res.writeHead(503, cors).end();
  // a loading state: the page keeps waiting for this route (dropped once the render is checked)
  if (render.fx.pending?.includes(url.pathname)) return void render.hanging.push(res);
  if (render.fx.fail?.includes(url.pathname)) {
    res.writeHead(500, { ...cors, "Content-Type": "application/json" });
    return res.end(
      JSON.stringify({ code: render.fx.code ?? "INTERNAL", message: "verify: failed on purpose" })
    );
  }
  if (url.pathname === "/state") return json(snapshot(render, url.searchParams.get("doc")));
  if (url.pathname === "/health") return json(render.fx.health ?? HEALTH);
  if (url.pathname === "/tv") return json({ ...render.fx.state, ...render.fx.later }.tv ?? null);
  // (what "testing" of a state says goes over what the fixture says of every state)
  if (url.pathname === "/testing") return json(render.fx.testing);
  if (url.pathname === "/events") {
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
    res.write(": open\n\n");
    const tell = () => {
      for (const e of render.fx.events ?? [])
        res.write("event: " + e.type + "\ndata: " + JSON.stringify(e.data) + "\n\n");
    };
    return void (render.untold ? render.untold.push(tell) : tell());
  }
  if (url.pathname === "/qr") {
    // the service's own encoder: the codes drawn are the ones the TV shows
    const { qrPath } = createRequire(import.meta.url)("../build/service/qr.js");
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    return void req.on("end", () => json(qrPath(JSON.parse(body).text)));
  }
  if (req.method === "POST") {
    req.resume();
    return json({ ok: true });
  }
  res.writeHead(404, cors).end();
});
const servicePort = await listenFree(service);
const cssByScale = new Map(SCALES.map((s) => [String(s), scaledCss(s)]));
const startDirs = { this: path.join(outDir, "this"), against: path.join(outDir, "against") };
const pageServer = createServer((req, res) => {
  // /s<scale>/<file>: page.css with that text scale, every other file as built;
  // /this/<file> and /against/<file>: the two builds that --starts compares
  const parts = req.url.split("?")[0].split("/").filter(Boolean);
  const scale = (parts[0] ?? "").replace(/^s/, "");
  const name = parts[parts.length - 1] ?? "index.html";
  const types = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".woff2": "font/woff2"
  };
  try {
    const body =
      name === "page.css" && cssByScale.has(scale)
        ? cssByScale.get(scale)
        : readFileSync(path.join(startDirs[parts[0]] ?? dist, path.basename(name)));
    res.writeHead(200, {
      "Content-Type": types[path.extname(name)] ?? "application/octet-stream",
      ...(path.extname(name) === ".html" ? { "Content-Security-Policy": POLICY } : {})
    });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => pageServer.listen(0, "127.0.0.1", resolve));
const pageBase = "http://127.0.0.1:" + pageServer.address().port;

// ---- the matrix ----
const only = option("--only", starts && !judge ? "my-apps-default" : undefined);
const screens = list("--screens");
const picked = (s) => (!only || s.id.includes(only)) && (!screens || screens.includes(s.screen));
const full = flag("--full") || starts > 0;
const sweep = matrix(flag("--pr") && !full, {
  langs: LANGUAGES.map((l) => l.code),
  sizes: Object.keys(SIZES).reverse(),
  scales: SCALES,
  pseudo: PSEUDO
});
const langs = starts ? ["en"] : (list("--locales") ?? list("--lang") ?? sweep.langs);
const sizes = starts ? ["1920"] : (list("--sizes") ?? list("--size") ?? sweep.sizes);
const scales = starts ? [100] : (list("--scale") ?? sweep.scales).map(Number);
const [shard, shards] = (option("--shard", "1/1") ?? "1/1").split("/").map(Number);
const jobs = Number(option("--jobs", String(Math.max(2, cpus().length))));
const shots = option("--shots", "fail");
const all = [];
for (const size of sizes)
  for (const scale of scales)
    for (const lang of langs)
      for (const fx of states) {
        if (!picked(fx) && !(judge && fx.id === PINNED.state)) continue;
        if (fx.langs && !fx.langs.includes(lang)) continue;
        all.push({ fx, lang, size: Number(size), scale });
      }
const sharded = all.filter((_, i) => i % shards === shard - 1);

// ---- the verdict cache: renders whose inputs passed before are skipped (screen-keys.mjs) ----
const cacheFiles = (
  option("--cache") ?? path.join(repo, "node_modules", ".cache", "tizenshelf", "screens.json")
).split(",");
const cache = mergeCaches(cacheFiles.map(loadCache));
const rules = cssRules(css);
const routeFiles = Object.fromEntries(
  walk(path.join(root, "src", "page", "screens"), ".tsx").flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/registerScreen\(\{\s*name:\s*"([^"]+)"/g)].map((m) => [
      m[1],
      path.join(esmDir, path.relative(path.join(root, "src", "page"), f)).replace(/\.tsx$/, ".js")
    ])
  )
);
const parts = keyParts({
  root,
  // the modules the served page is bundled from, so a key follows what renders
  buildDir: esmDir,
  dist,
  routes: routeFiles,
  harnessCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: harness, encoding: "utf8" }),
  extraFiles: [
    path.join(root, "..", "runtime", "assets", "mark.png"),
    ...(iconDir ? walk(iconDir, "") : [])
  ]
});
const langFile = (lang) => LANGUAGES.find((l) => l.code === lang)?.file ?? "en";
const styleOf = new Map(); // one per state: its classes are the state's
for (const r of all) {
  r.key = renderKey(parts, {
    route: r.fx.route,
    fxJson: JSON.stringify(r.fx),
    lang: r.lang,
    langFile: langFile(r.lang),
    size: String(r.size),
    scale: String(r.scale) + (contrast ? " hc" : "")
  });
  const seen = cache.classes[r.fx.id];
  if (seen && !styleOf.has(r.fx.id)) styleOf.set(r.fx.id, styleKey(rules, new Set(seen)));
  r.cached = !full && seen !== undefined && cache.verdicts[r.key] === styleOf.get(r.fx.id);
}
const todo = sharded.filter((r) => !r.cached);
const skipped = sharded.length - todo.length;
todo.forEach((r, i) => {
  r.id = String(i);
  r.name = r.fx.id + " " + r.lang + " " + r.size + " " + r.scale + "%" + (contrast ? " hc" : "");
  r.file = [r.fx.id, r.lang, r.size, r.scale].concat(contrast ? ["hc"] : []).join("_") + ".png";
  r.hanging = [];
  r.reads = {};
  renders.set(r.id, r);
});
// what a page loads with before a render opens in place: Home at rest, in each language (the
// render's own first read of the state, the one before `later`, is then still to come)
const loadsWith = Object.fromEntries(
  langs.map((lang, i) => {
    const id = String(todo.length + i);
    renders.set(id, { id, lang, reads: {}, fx: { route: "home", testing: NO_TESTING } });
    return [lang, id];
  })
);

const initScript = (lang) => `window.__verifyLang = ${JSON.stringify(lang)};
var renders = ${JSON.stringify(Object.fromEntries([...renders].map(([id, r]) => [id, r.fx.service ?? ""])))};
var tizens = ${JSON.stringify(Object.fromEntries([...renders].map(([id, r]) => [id, r.fx.tizen])))};
window.__r = (location.search.match(/[?&]r=(\\d+)/) || [])[1];
var doc = crypto.getRandomValues(new Uint32Array(1))[0];
var tag = function (u) { return u + (u.indexOf("?") < 0 ? "?" : "&") + "r=" + window.__r + "&doc=" + doc; };
var open = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (m, u) { var a = [].slice.call(arguments); a[1] = tag(u); return open.apply(this, a); };
var ES = window.EventSource;
window.EventSource = function (u) { return new ES(tag(u)); };
window.tizen = {
  tvinputdevice: { registerKeyBatch: function () {}, registerKey: function () {} },
  filesystem: { resolve: function (p, ok, err) {
    if (/port-problem/.test(p)) {
      var held = renders[window.__r] === "port";
      return held ? ok({ readAsText: function (cb) { cb(JSON.stringify({ at: new Date().toISOString() })); } }) : err(new Error("none"));
    }
    ok({ readAsText: function (cb) { cb(${JSON.stringify(TOKEN)} + "\\n"); } });
  } },
  systeminfo: {
    getPropertyValue: function (p, ok) { ok({ language: ${JSON.stringify(lang)} }); },
    getCapability: function () { return tizens[window.__r]; }
  }
};
window.__mut = 0;
window.__cls = {};
var note = window.__note = function (el) { var c = el && el.getAttribute && el.getAttribute("class"); if (c) c.split(/\\s+/).forEach(function (k) { if (k) window.__cls[k] = 1; }); };
new MutationObserver(function (ms) {
  window.__mut += 1;
  ms.forEach(function (m) {
    note(m.target);
    if (m.addedNodes) for (var i = 0; i < m.addedNodes.length; i += 1) {
      var n = m.addedNodes[i];
      if (n.nodeType === 1) { note(n); var all = n.getElementsByTagName("*"); for (var j = 0; j < all.length; j += 1) note(all[j]); }
    }
  });
}).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
// __usable: the screen is there and takes keys, its arrival may still run (start-frame.tsx: a key
// ends it); __ready: the arrival is over
window.__usable = window.__ready = 0;
(function poll() {
  var frame = document.querySelector(".os-frame"), start = document.querySelector(".os-start");
  if (!window.__usable && frame && (!start || /\\barr/.test(frame.className))) window.__usable = performance.now();
  if (frame && !start) window.__ready = performance.now();
  else requestAnimationFrame(poll);
})();`;

// --snapshot: what a render shows, as text to compare (selection-check.mjs): each element with a
// box, its classes, its own text (a clock's time left out), its box and the style properties a
// change of style shows in; sorted, as layers that fade over each other swap places.
const SNAPSHOT = `(function () {
  var out = [], all = document.getElementsByTagName("*");
  var props = ["color", "backgroundColor", "fontSize", "fontWeight", "outlineStyle", "display", "opacity", "transform"];
  for (var i = 0; i < all.length; i += 1) {
    var el = all[i], r = el.getBoundingClientRect(), cs = getComputedStyle(el), text = "";
    if (!r.width || !r.height) continue;
    for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) text += c.nodeValue;
    out.push([el.tagName, el.getAttribute("class"), el.getAttribute("data-mut"), text.replace(/\\d\\d?:\\d\\d/g, "h:mm"),
      r.left, r.top, r.width, r.height].join(",") + "|" + props.map(function (p) { return cs[p]; }).join("|"));
  }
  return out.sort().join("\\n");
})()`;

// At rest: no focus lift, no marquee, no transitions, so boxes are where the layout puts them.
/** A PNG as Chromium writes a screenshot (8-bit RGB or RGBA): { w, h, k, px } with filters undone. */
function readPng(buf) {
  let at = 8;
  let w = 0;
  let hgt = 0;
  let k = 3;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("ascii", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      hgt = data.readUInt32BE(4);
      k = data[9] === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const line = w * k;
  const px = Buffer.alloc(line * hgt);
  let up = Buffer.alloc(line);
  // (a loop for each filter: a sweep reads thousands of pictures, in Node's one thread)
  for (let y = 0; y < hgt; y += 1) {
    const start = y * (line + 1);
    const filter = raw[start];
    const from = raw.subarray(start + 1, start + 1 + line);
    const row = px.subarray(y * line, (y + 1) * line);
    if (filter === 0) row.set(from);
    else if (filter === 1)
      for (let i = 0; i < line; i += 1) row[i] = from[i] + (i < k ? 0 : row[i - k]);
    else if (filter === 2) for (let i = 0; i < line; i += 1) row[i] = from[i] + up[i];
    else if (filter === 3)
      for (let i = 0; i < line; i += 1)
        row[i] = from[i] + (((i < k ? 0 : row[i - k]) + up[i]) >> 1);
    else
      for (let i = 0; i < line; i += 1) {
        const a = i < k ? 0 : row[i - k];
        const b = up[i];
        const c = i < k ? 0 : up[i - k];
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        row[i] = from[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
    up = row;
  }
  return { w, h: hgt, k, px };
}

/**
 * The part of the page that holds `boxes` ({ l, t, r, b }) and `room` px around them, as
 * page.screenshot's clip: a check reads a few boxes, and a whole page costs it ten times as much.
 */
function around(page, boxes, room) {
  const { width, height } = page.viewportSize();
  const inPage = (v, end) => Math.min(end, Math.max(0, v));
  const x = inPage(Math.floor(Math.min(...boxes.map((b) => b.l)) - room), width - 1);
  const y = inPage(Math.floor(Math.min(...boxes.map((b) => b.t)) - room), height - 1);
  const right = inPage(Math.ceil(Math.max(...boxes.map((b) => b.r)) + room), width);
  const bottom = inPage(Math.ceil(Math.max(...boxes.map((b) => b.b)) + room), height);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** The colour at a place of the page, from a picture of its part `clip`; null outside the part. */
function colourAt(png, clip) {
  const shot = readPng(png);
  return (x, y) => {
    const left = Math.round(x) - clip.x;
    const top = Math.round(y) - clip.y;
    if (left < 0 || top < 0 || left >= shot.w || top >= shot.h) return null;
    const i = (top * shot.w + left) * shot.k;
    return [shot.px[i], shot.px[i + 1], shot.px[i + 2]];
  };
}

const lum = (c) => {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};

/**
 * The words beside the large picture and of the top bar against what is behind them: their boxes are
 * measured, the words made transparent, and every pixel behind the middle of each line (above any
 * underline, below any accent) is read from a screenshot. The ratio is the text's colour (with its
 * alpha, over that pixel) against the pixel, the lowest in the box: under 4.5:1 fails, whatever
 * picture is there. Returns "<words> <ratio>" for each that fails, and the lowest of all.
 */
async function wordsContrast(page) {
  const boxes = await page.evaluate(`(function () {
    var out = [];
    // (only over the light: elsewhere the words are on the plain ground the tokens were set on)
    var light = document.querySelector(".room-l");
    if (!light || !(+getComputedStyle(light).opacity > 0)) return out;
    var seen = function (el) {
      for (var a = el; a; a = a.parentElement) {
        var s = getComputedStyle(a);
        if (s.visibility === "hidden" || s.display === "none" || +s.opacity < 0.5) return false;
      }
      return true;
    };
    var all = document.querySelectorAll(".hm-hero *, .ap-wd *, .ap-st *, .ap-low *, #os-bar *");
    for (var i = 0; i < all.length; i += 1) {
      var el = all[i];
      var text = Array.prototype.filter.call(el.childNodes, function (n) {
        return n.nodeType === 3 && n.textContent.trim();
      });
      // (an icon's letter is part of its picture, not words)
      if (!text.length || !seen(el) || el.closest(".os-appicon")) continue;
      // (under the plate of the focus, which has these words again on it: plate.ts)
      if (el.closest(".os-tab.f")) continue;
      var r = document.createRange();
      text.forEach(function (n) {
        r.selectNodeContents(n);
        Array.prototype.forEach.call(r.getClientRects(), function (q) {
          // the part that shows: a box that hides overflow (a clamped or ellipsed line) cuts it
          var b = { left: q.left, right: q.right, top: q.top, bottom: q.bottom };
          for (var a = el; a; a = a.parentElement) {
            var st = getComputedStyle(a);
            if (st.overflowX === "visible" && st.overflowY === "visible") continue;
            var c = a.getBoundingClientRect();
            b.left = Math.max(b.left, c.left);
            b.right = Math.min(b.right, c.right);
            // a line cut off below a clamp shows nothing: it is not measured at all
            if (q.top < c.top || q.bottom > c.bottom + 1) return;
          }
          if (b.right - b.left < 2) return;
          var m = /rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?/.exec(getComputedStyle(el).color);
          out.push({ words: el.textContent.trim().slice(0, 24), l: b.left, r: b.right,
            t: b.top + (b.bottom - b.top) * 0.3, b: b.top + (b.bottom - b.top) * 0.7,
            c: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : +m[4] });
        });
      });
    }
    return out;
  })()`);
  if (boxes.length === 0) return { weak: [], lowest: null };
  const hide = await page.addStyleTag({
    content:
      ".hm-hero *, .ap-wd *, .ap-st *, .ap-low *, #os-bar *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}"
  });
  const clip = around(page, boxes, 1);
  const colour = colourAt(await page.screenshot({ type: "png", clip }), clip);
  await hide.evaluate((el) => el.remove());
  const weak = [];
  let lowest = 21;
  for (const b of boxes) {
    let worst = 21;
    for (let y = Math.round(b.t); y < Math.round(b.b); y += 1)
      for (let x = Math.round(b.l); x < Math.round(b.r); x += 1) {
        const bg = colour(x, y);
        if (!bg) continue;
        const fg = b.c.map((v, j) => b.a * v + (1 - b.a) * bg[j]);
        const lf = lum(fg);
        const lb = lum(bg);
        worst = Math.min(worst, (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05));
      }
    if (worst < 4.5) weak.push(b.words + " " + worst.toFixed(2));
    lowest = Math.min(lowest, worst);
  }
  return { weak, lowest };
}

/**
 * The focused card's or row icon's ring, at rest (no transition running), read from a screenshot
 * in the middle of each side: the ring 6 px outside the box (4 px gap, 4 px ring) against the gap
 * 2 px out and the page 11 px out; the lowest of the four sides; and under a card, the room from
 * the ring to its name (8 px at least). Null when neither has focus. In high contrast the ring is
 * solid, 8 px with no gap: there 2 px out is the ring too, and stands out from the page as well.
 */
async function ringOf(page) {
  const rest = await page.addStyleTag({ content: "*{transition:none!important}" });
  try {
    const box = await page.evaluate(`(${focusRing.toString()})()`);
    if (!box) return null;
    // (the gap and the ring scale with the box: 4 px at rest)
    const k = (box.r - box.l) / box.w;
    const clip = around(page, [box], 11 * k + 2);
    const colour = colourAt(await page.screenshot({ type: "png", clip }), clip);
    // (a side that is off the page has no ring to see: no ratio, and the check fails)
    const at = (x, y) => lum(colour(x, y) ?? [NaN, NaN, NaN]);
    const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const mx = (box.l + box.r) / 2;
    const my = (box.t + box.b) / 2;
    const sides = [
      (d) => [box.l - d, my],
      (d) => [box.r - 1 + d, my],
      (d) => [mx, box.t - d],
      (d) => [mx, box.b - 1 + d]
    ];
    let inner = 21;
    let outer = 21;
    for (const side of sides) {
      const ring = at(...side(6 * k));
      inner = Math.min(
        inner,
        contrast ? ratio(at(...side(2 * k)), at(...side(11 * k))) : ratio(ring, at(...side(2 * k)))
      );
      outer = Math.min(outer, ratio(ring, at(...side(11 * k))));
    }
    return { ...box, inner, outer };
  } finally {
    await rest.evaluate((el) => el.remove());
  }
}

/**
 * Each card in sight but the focused one, read from a screenshot: the brightest of the three rows
 * (or columns) just inside each side, away from the rounded corners, against the ground 8 to 12 px
 * outside it; under 3:1 fails ("<card> <side> <ratio>"). And a card drawn edge to edge (an icon
 * square or rounded) shows the ground at none of its corners: a pixel 9 px in along the diagonal
 * that is the ground, where 30 % further in is not, is a notch.
 */
async function cardEdges(page, name) {
  // (the cards as they come to rest: a lift or a fade still running would be read half way)
  const rest = await page.addStyleTag({ content: "*{transition:none!important}" });
  try {
    // A weak edge is looked at again. One that stays weak is what a person sees: the browser kept a
    // card's drawing from its lift (2026-12-08). One that turns sharp was read too early, and the
    // log says so: "search-row-end" had one of the two on CI, and its one frame did not tell which.
    let seen = await edgesNow(page);
    const first = seen.weak;
    for (let look = 2; look <= 20 && seen.weak.length > 0; look += 1) {
      seen = await edgesNow(page);
      if (seen.weak.length === 0)
        console.log(
          name + ": a card's edge was sharp at look " + look + " only: " + first.join("; ")
        );
    }
    return seen;
  } finally {
    await rest.evaluate((el) => el.remove());
  }
}

/**
 * A screenshot once the page's drawing has come to rest: a tile whose lift just came down is
 * drawn again at its own size a few frames later (until then it shows the lifted drawing scaled
 * down, its rim smeared), so frames are taken until two in a row are the same.
 */
async function drawnAtRest(page, clip) {
  let last = await page.screenshot({ type: "png", clip });
  for (let i = 0; i < 60; i += 1) {
    await page.evaluate(
      "new Promise(function (ok) { requestAnimationFrame(function () { requestAnimationFrame(ok); }); })"
    );
    const now = await page.screenshot({ type: "png", clip });
    if (now.equals(last)) return now;
    last = now;
  }
  return last;
}

async function edgesNow(page) {
  const boxes = await page.evaluate(`(function () {
    var k = document.querySelector(".os-frame").getBoundingClientRect().width / 1920;
    return Array.prototype.filter.call(document.querySelectorAll(".hm-card .os-art.on"), function (el) {
      // (nor behind a question or a page: held, there is nothing to press)
      if (el.closest('.f,[data-held="1"]')) return false;
      // (shown whole: no box around it hidden or fading)
      for (var a = el; a; a = a.parentElement) {
        var st = getComputedStyle(a);
        if (st.visibility === "hidden" || st.display === "none" || +st.opacity < 0.99) return false;
      }
      return true;
    }).map(function (el) {
      var b = el.getBoundingClientRect();
      return { id: el.closest(".hm-card").id, l: b.left, t: b.top, r: b.right, b: b.bottom, k: k,
        edge: el.getAttribute("data-fit") !== "logo" };
    });
  })()`);
  if (boxes.length === 0) return { weak: [], notched: [] };
  const clip = around(page, boxes, 12 * boxes[0].k + 2);
  const png = await drawnAtRest(page, clip);
  const colour = colourAt(png, clip);
  const mean = (pts) => {
    const seen = pts.map(([x, y]) => colour(x, y)).filter(Boolean);
    if (seen.length === 0) return null;
    return [0, 1, 2].map((c) => seen.reduce((s, p) => s + p[c], 0) / seen.length);
  };
  const ground = [13, 12, 11];
  const weak = [];
  const notched = [];
  for (const b of boxes) {
    const m = Math.ceil(24 * b.k);
    const along = (from, to) => {
      const out = [];
      for (let v = from + m; v < to - m; v += 2) out.push(v);
      return out;
    };
    const sides = {
      top: (d) => along(b.l, b.r).map((x) => [x, b.t + d]),
      bottom: (d) => along(b.l, b.r).map((x) => [x, b.b - 1 - d]),
      left: (d) => along(b.t, b.b).map((y) => [b.l + d, y]),
      right: (d) => along(b.t, b.b).map((y) => [b.r - 1 - d, y])
    };
    for (const [side, at] of Object.entries(sides)) {
      const rows = [0, 1, 2].map((d) => mean(at(d))).filter(Boolean);
      const out = mean(at(-8 * b.k).concat(at(-12 * b.k)));
      if (rows.length === 0 || !out) continue;
      const edge = Math.max(...rows.map(lum));
      const ratio = (Math.max(edge, lum(out)) + 0.05) / (Math.min(edge, lum(out)) + 0.05);
      if (ratio < 3) weak.push(b.id.replace(/^f-home-/, "") + " " + side + " " + ratio.toFixed(2));
    }
    if (!b.edge) continue;
    const like = (p, q, by) => p.every((v, c) => Math.abs(v - q[c]) <= by);
    const w = b.r - b.l;
    for (const [cx, cy, sx, sy] of [
      [b.l, b.t, 1, 1],
      [b.r - 1, b.t, -1, 1],
      [b.l, b.b - 1, 1, -1],
      [b.r - 1, b.b - 1, -1, -1]
    ]) {
      const near = colour(cx + sx * 9 * b.k, cy + sy * 9 * b.k);
      const far = colour(cx + sx * w * 0.3, cy + sy * w * 0.3);
      if (!near || !far) continue;
      if (like(near, ground, 8) && !like(far, ground, 24)) {
        notched.push(b.id.replace(/^f-home-/, ""));
        break;
      }
    }
  }
  return { weak: weak.slice(0, 3), notched: notched.slice(0, 3), png: png };
}

const REST_CSS =
  "*{transition:none!important;animation:none!important}.f{transform:none!important}" +
  ".os-mq.run{text-overflow:ellipsis!important}.os-mq.run>span{display:inline!important;transform:none!important}";

// Waits, `ms` at most, until the page is calm: `condition` holds, the DOM has not changed for two
// frames and, with `from`, it changed since the mutation count `from`. False when it never got
// there (the checks after it then see whatever the page shows). A bound, never a fixed sleep.
/**
 * Waits until `condition` (an expression) holds in the page. Not Playwright's wait for a
 * function: that evaluates a string inside the page, which the store's policy refuses.
 */
const until = (page, condition, ms) =>
  page
    .evaluate(
      `new Promise(function (done) {
        var end = performance.now() + ${ms};
        (function tick() {
          if (${condition}) return done(true);
          if (performance.now() > end) return done(false);
          requestAnimationFrame(tick);
        })();
      })`
    )
    .then(async (held) => {
      if (held) return;
      const trail = await page.evaluate("(window.__trail || []).join(', ')");
      throw new Error("timed out waiting for " + condition.slice(0, 120) + "; " + trail);
    });

const calm = (page, condition, { from = null, ms = 2000 } = {}) =>
  page.evaluate(
    `new Promise(function (done) {
      var end = performance.now() + ${ms}, last = -1, quiet = 0;
      (function tick() {
        var m = window.__mut;
        quiet = m === last ? quiet + 1 : 0;
        last = m;
        if (quiet >= 2 && m !== ${JSON.stringify(from)} && (${condition})) return done(true);
        if (performance.now() > end) return done(false);
        requestAnimationFrame(tick);
      })();
    })`
  );
// The focused item carries its "f" class: the page has drawn the focus. A scene with nothing to
// focus while it loads (first run has no top bar to fall back on) is drawn once its bones show.
// A Settings page follows its row in the list once the focus rests there (.set-p.go until then).
const DRAWN =
  "(function () { var id = window.__os.focus.current(), el = id === null ? null : document.getElementById('f-' + id);" +
  " if (id === null && document.querySelector('[id^=\"f-\"]') === null) return document.querySelector('.os-ld') !== null;" +
  " return el !== null && /\\bf\\b/.test(el.className) && !document.querySelector('.set-p.go'); })()";
/** Every picture of key art the screen shows is drawn and showing (art.tsx's ArtCanvas). */
const ART_IN =
  "Array.prototype.every.call(document.querySelectorAll('.os-art-w'), function (w) {" +
  " var c = w.firstElementChild; return c !== null && /\\bon\\b/.test(c.className); })";
/** Nothing glides or fades: no CSS transition runs (a page scroll, a strip sliding, a crossfade). */
// (and Testing shows the apps of the choice that has the focus: they come once it rests; and what
// leaves a row is gone: row-moves.ts)
const STILL =
  "document.getAnimations().every(function (a) { return a.constructor.name !== 'CSSTransition'; })" +
  " && document.querySelector('.tg-c.f:not(.tg-s):not([data-open]),.mv-out,.mv-plate') === null";
// A whole-page scroll area glides to where it scrolled: measured before it lands, its end is not in
// view yet.
const LANDED =
  "(function () { var c = document.querySelector('.os-sa-v.pg > .os-sa-c');" +
  " return c === null || c.getAnimations().length === 0; })()";
/** Where a person is on a page: the item with the focus and how far the page is scrolled. "" off it. */
const STOP =
  "(function () { var id = window.__os.focus.current(), v = document.querySelector('[data-page=\"1\"]');" +
  " return v && !/^rail-/.test(id) ? id + ' ' + v.getAttribute('data-off') : ''; })()";
/** Notes, frame by frame, the items drawn as focused (window.__lit). */
const LIT =
  "(function () { var all = window.__lit = []; (function tick() { if (window.__lit !== all) return;" +
  " var now = Array.prototype.map.call(document.querySelectorAll('.f[id^=\"f-\"]'), function (e) { return e.id.slice(2); }).join('+');" +
  " if (all[all.length - 1] !== now) all.push(now); requestAnimationFrame(tick); })(); })()";
/** How the focus got where it is: its last moves, the keys and the screens (the page's hook). */
const trailOf = (page) => page.evaluate("window.__trail.join(', ')");

/** The TV's settings (webapis.tvinfo, as the TV gives it) with the keys in `on` set to 1. */
const tvInfo = (on) => `window.webapis = { tvinfo: {
  TvInfoMenuKey: { VOICE_GUIDE_KEY: "VOICE_GUIDE_KEY", ACCESSIBILITY_HIGH_CONTRAST: "ACCESSIBILITY_HIGH_CONTRAST" },
  getMenuValue: function (key) { return ${JSON.stringify(on)}.indexOf(key) < 0 ? 0 : 1; },
  addCaptionChangeListener: function () { return 1; }
} };`;
const CONTRAST_ON = contrast ? ["ACCESSIBILITY_HIGH_CONTRAST"] : [];
/** An app id or an item id is no name. */
const ID_LIKE = /^[\w-]+(\.[\w-]+)+$|^[a-z]+(-[a-z0-9]+)+$/;

/**
 * Gives the focus to every item of the screen in turn and reads the accessibility tree after each:
 * exactly one node is focused, and its name is words: not empty, not a sign alone ("+"), not an
 * id. `live` is the text of the polite live region while a job runs on the screen (null: no job
 * shows).
 */
async function spokenWalk(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Accessibility.enable");
  const ids = await page.evaluate(
    "Array.prototype.map.call(document.querySelectorAll('[id^=\"f-\"]'), function (e) { return e.id.slice(2); })"
  );
  const bad = [];
  let walked = 0;
  for (const id of ids) {
    if (!(await page.evaluate(`window.__os.focus.set(${JSON.stringify(id)})`))) continue;
    await calm(page, DRAWN);
    // (an item in the hidden top bar takes DOM focus once the bar shows, as the page under it has
    // scrolled back to its top)
    await calm(
      page,
      `document.activeElement === document.getElementById(${JSON.stringify("f-" + id)})`,
      { ms: 6000 }
    );
    walked += 1;
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    // (the page itself is focused while no element is)
    const focused = nodes.filter(
      (n) =>
        !n.ignored &&
        n.role?.value !== "RootWebArea" &&
        (n.properties ?? []).some((p) => p.name === "focused" && p.value.value)
    );
    const names = focused.map((n) => String(n.name?.value ?? "").trim());
    if (focused.length !== 1) bad.push(id + ": " + focused.length + " focused");
    else if (!/[\p{L}\p{N}]/u.test(names[0]) || names[0] === id || ID_LIKE.test(names[0]))
      bad.push(id + ": named " + JSON.stringify(names[0]));
  }
  const live = await page.evaluate(
    "document.querySelector('.os-scr:not([data-held]) .ap-line:not(.mv-out)') ? Array.prototype.map.call(document.querySelectorAll('[aria-live=polite]'), function (e) { return e.textContent; }).join('').trim() : null"
  );
  await cdp.detach();
  return { walked, bad, live };
}

/** Presses `key`, then waits until the page changed and is calm again; false when nothing did. */
async function press(page, key) {
  const from = await page.evaluate("window.__mut");
  page.__pressed = true;
  await page.keyboard.press(key);
  if (await calm(page, DRAWN + " && " + LANDED, { from, ms: 1500 })) return true;
  // Not calm yet. A key that changed nothing is done; one that did may be still drawing on a busy
  // machine (sixteen renders at once), so it gets longer to land, not a verdict of "stuck".
  if ((await page.evaluate("window.__mut")) === from) return false;
  return calm(page, DRAWN + " && " + LANDED, { ms: 3000 });
}

/**
 * Focuses every kind of control in turn: the ones whose label moves when focused, with how far.
 * Controls of one kind (same class, size and length of label, such as a keyboard's letter keys)
 * move alike, so the first of each kind stands for the rest. Home, which waits beside the frame under
 * another screen, has no control that can take the focus.
 */
async function labelsMoved(page) {
  const ids = await page.evaluate(
    "(function () { var seen = {}; return Array.prototype.filter.call(document.querySelectorAll('[id^=\"f-\"]'), function (e) {" +
      " if (e.closest('[data-held]')) return false;" +
      " var k = e.className + ' ' + e.offsetWidth + 'x' + e.offsetHeight + ' ' + e.textContent.length;" +
      " if (seen[k]) return false; seen[k] = true; return true; }).map(function (e) { return e.id; }); })()"
  );
  // A tab of the top bar opens its screen once the focus rests on it: this screen stays.
  await page.evaluate("window.__os.router.go = function () {}");
  const at = (id) => page.evaluate(`(${labelAt.toString()})(${JSON.stringify(id)})`);
  const focus = async (id) => {
    await page.evaluate(`window.__os.focus.set(${JSON.stringify(id.slice(2))})`);
    await calm(page, DRAWN + " && " + STILL, { ms: 1500 });
  };
  const moved = [];
  const near = [];
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    // at rest: another control has the focus
    await focus(ids[i === 0 ? 1 : 0] ?? id);
    const rest = await at(id);
    if (rest === null) continue;
    await focus(id);
    const lit = await at(id);
    const room = await page.evaluate(
      `(${plateRoom.toString()})(${JSON.stringify(id)}, ${PLATE_ROOM}, ${KEY_ROOM})`
    );
    if (room) near.push(room);
    if (lit === null) continue;
    const dy = lit.y - rest.y;
    if (lit.lift) moved.push(id + " is transformed when focused (" + lit.lift + ")");
    else if (Math.abs(dy) > 0.5 || Math.abs(lit.h - rest.h) > 0.5)
      moved.push(id + " " + dy.toFixed(1) + " px, height " + (lit.h - rest.h).toFixed(1) + " px");
  }
  return { moved, near };
}

const settle = (page) =>
  page.evaluate(
    "document.fonts.ready.then(function () { return new Promise(function (ok) { requestAnimationFrame(function () { requestAnimationFrame(ok); }); }); })"
  );

/**
 * Draws `r` in place (window.__os.swap), on a page loaded for the scale if it is not yet; a start
 * screen (service not ready) is a page that loads.
 */
/** Collects what the page's content security policy refused (the browser logs it, not the page). */
async function watchPolicy(page) {
  const session = await page.context().newCDPSession(page);
  page.__refused = [];
  session.on("Log.entryAdded", (event) => {
    if (/Content Security Policy/.test(event.entry.text)) page.__refused.push(event.entry.text);
  });
  await session.send("Log.enable");
}

async function show(page, r) {
  const errors = [];
  page.__refused = [];
  r.reads = {};
  r.untold = r.fx.events ? [] : null;
  const onError = (e) => errors.push(String(e));
  page.on("pageerror", onError);
  const route = JSON.stringify(r.fx.route) + ", " + JSON.stringify(r.fx.params ?? {});
  if (page.__scale !== r.scale || r.fx.service || (r.fx.fresh && page.__pressed)) {
    page.__pressed = false;
    page.__scale = null;
    await page.goto(
      pageBase + "/s" + r.scale + "/index.html?r=" + (r.fx.service ? r.id : loadsWith[r.lang])
    );
    if (r.fx.service) {
      // The start screen: the service never gets ready, so there is no route to go to.
      // A problem screen has its one button.
      await page.waitForSelector(r.fx.service === "starting" ? ".os-start" : ".st-stuck .os-acts", {
        timeout: 15000
      });
      await settle(page);
      return { errors, stop: () => page.off("pageerror", onError) };
    }
    await until(page, "window.__ready > 0", 15000);
    page.__scale = r.scale;
  }
  if (r.fx.fresh === false && !page.__pressed) await press(page, "Shift");
  const at = await page.evaluate(
    `window.__cls = {}; window.__os.swap(${JSON.stringify(r.id)}, ${route})`
  );
  if (at !== r.fx.route) throw new Error("opened " + at + ", not " + r.fx.route);
  record(
    r.name,
    "screen registered",
    await page.evaluate(`!!window.__os.screenFor(${JSON.stringify(r.fx.route)})`),
    r.fx.route
  );
  // The screen has drawn once its items registered (the Shell clears focus on every route change
  // and the screen's initial item takes it) and its data is in: only then do keys reach it.
  const idle = "!document.querySelector('.os-ld')";
  // the pictures drawn and kept, then the screen opened again: it shows them as images, as it does
  // at every visit but the first
  if (r.fx.kept)
    for (let i = 0; i < 40; i += 1) {
      await calm(page, DRAWN + " && " + idle + " && " + ART_IN, { ms: 15000 });
      if (await page.evaluate(`!!document.querySelector(${JSON.stringify(r.fx.kept)})`)) break;
      await page.evaluate(`window.__os.swap(${JSON.stringify(r.id)}, ${route})`);
      await calm(page, `!!document.querySelector(${JSON.stringify(r.fx.kept)})`, { ms: 500 });
    }
  if (r.fx.events || r.fx.keys) await calm(page, DRAWN + " && " + idle, { ms: 15000 });
  // (an event is news to a page that shows the state before it; one that comes sooner is lost)
  const untold = r.untold ?? [];
  r.untold = null;
  untold.forEach((tell) => tell());
  if (r.fx.keys) {
    const rtl = await page.evaluate("document.documentElement.dir === 'rtl'");
    const along = {
      ArrowEnd: rtl ? "ArrowLeft" : "ArrowRight",
      ArrowStart: rtl ? "ArrowRight" : "ArrowLeft"
    };
    for (const [i, key] of r.fx.keys.entries()) {
      // (each lift runs to its end, as a person's does)
      if (r.fx.kept) await until(page, STILL, 15000);
      // what shows focus in each frame from the last key on (lands: below)
      if (r.fx.lands && i === r.fx.keys.length - 1) await page.evaluate(LIT);
      await press(page, along[key] ?? key);
    }
  }
  if (r.fx.shows)
    await until(page, "!!document.querySelector(" + JSON.stringify(r.fx.shows) + ")", 15000);
  // A loading state is checked once its indicator shows; every other state once nothing loads.
  const loaded = r.fx.pending ? "!!document.querySelector('.os-ld:not(.wait)')" : idle;
  await until(page, DRAWN + " && " + loaded, 15000);
  // Home arrives anew in each render, and draws the rows of All apps after that, one a frame
  await until(page, "!document.querySelector('.os-frame.arr')", 15000);
  await calm(page, "true");
  // the key art is drawn one picture at a time after the screen: on a slow machine a render taken
  // as soon as the screen is drawn shows an empty field where the art lands later
  await until(page, ART_IN, 15000);
  // and lands: a picture taken while Home scrolls or a strip slides shows both places at once
  await until(page, STILL, 15000);
  // a screen rises as it comes in, and an icon may fly in: boxes read on the way are not where a
  // later screenshot shows them (STILL sees transitions alone)
  await until(
    page,
    "document.getAnimations().every(function (a) { return !(a.effect.getComputedTiming().endTime < Infinity) || a.playState === 'finished'; })",
    15000
  );
  await calm(page, "document.fonts.status === 'loaded'");
  return { errors, stop: () => page.off("pageerror", onError) };
}

/**
 * The page of the context that is kept for one kind of walk, in front. A walk moves the focus and
 * sets the page up in its own way, so the renders have another one; show() begins each walk with
 * nothing left of the one before (window.__os.swap), and a page loads and arrives once, not each time.
 */
async function walkPage(page, kind, setUp) {
  const kept = (page.context().__walks ??= {});
  if (!kept[kind]) {
    const own = await page.context().newPage();
    await setUp?.(own);
    kept[kind] = own;
  }
  await kept[kind].bringToFront();
  return kept[kind];
}

/** Ends a walk: its page draws no more, and gives back its connection (a context has six). */
const walkEnds = (own) => own.evaluate("window.__os.end()");

async function check(page, r) {
  const mark = results.length;
  const { errors, stop } = await show(page, r);
  // the focused element lifted as the screen shows it: no box that hides overflow cuts it
  const cut = await page.evaluate(`(${liftCut.toString()})()`);
  record(r.name, "focus lift", cut === "", cut);
  const under = await page.evaluate(`(${lineRoom.toString()})()`);
  if (under !== null)
    record(
      r.name,
      "room from the lifted button to the line under it",
      // (another font's height differs by machine: there it only must not touch)
      under.own ? under.px >= PLATE_ROOM - 0.5 : under.px > 0,
      under.px.toFixed(1) + " px"
    );
  // focus shows on any icon: the focused card or row icon is 10 % larger than at rest, and its
  // white ring stands out by 3:1 from what touches it on both sides (the gap of the ground
  // inside, whatever is outside); in a row, the ring keeps 12 px of the row's plate clear all round
  const ring = await ringOf(page);
  if (ring)
    record(
      r.name,
      "focus ring and growth",
      ring.grow >= ring.least &&
        ring.inner >= 3 &&
        ring.outer >= 3 &&
        (ring.gap === null || ring.gap >= 8) &&
        (ring.room === null || ring.room >= RING_ROOM),
      ring.id +
        " x" +
        ring.grow.toFixed(3) +
        ", ring " +
        ring.inner.toFixed(2) +
        " inside, " +
        ring.outer.toFixed(2) +
        " outside" +
        (ring.gap === null ? "" : ", " + ring.gap.toFixed(1) + " px to the name") +
        (ring.room === null ? "" : ", " + ring.rooms + " px to its plate") +
        " [" +
        ring.ring.join(",") +
        "]"
    );
  // every card's edge stands out from the ground, and no rounded icon shows a notch of it
  const cards = await cardEdges(page, r.name);
  // (the frame a weak edge was read from: the picture taken at the end shows a later one)
  if (cards.weak.length > 0)
    writeFileSync(path.join(outDir, r.file.replace(/\.png$/, "_edges.png")), cards.png);
  record(r.name, "card edge against the ground", cards.weak.length === 0, cards.weak.join("; "));
  record(
    r.name,
    "no notch at a card's corner",
    cards.notched.length === 0,
    cards.notched.join(" ")
  );
  // each icon fits its card by its own shape: drawn whole, never enlarged past the card
  const icons = { ...baseState.icons, ...r.fx.state?.icons };
  const misfit = (
    await page.evaluate(
      "Array.prototype.map.call(document.querySelectorAll('.hm-card .os-art.on'), function (el) { return [el.closest('.hm-card').id.replace(/^f-home-(card|all)-/, ''), el.getAttribute('data-fit')]; })"
    )
  ).filter(([id, fit]) => !fit || (FIT_OF[icons[id]] && FIT_OF[icons[id]] !== fit));
  record(
    r.name,
    "icons drawn whole, by their own shape",
    misfit.length === 0,
    misfit
      .slice(0, 3)
      .map((m) => m.join(" "))
      .join("; ")
  );
  // the hero's and the top bar's words read on whatever picture is behind them
  const words = await wordsContrast(page);
  record(
    r.name,
    "words against what is behind them",
    words.weak.length === 0,
    words.weak.length
      ? words.weak.slice(0, 3).join("; ")
      : words.lowest === null
        ? ""
        : "lowest " + words.lowest.toFixed(2)
  );
  // a shelf card shows whole inside the safe area or not at all (none peeks in at an edge)
  const peeking = await page.evaluate(
    "Array.prototype.filter.call(document.querySelectorAll('.hm-strip>.hm-card'), function (el) { var b = el.getBoundingClientRect(), f = document.querySelector('.os-frame').getBoundingClientRect(), k = f.width / 1920; return +getComputedStyle(el).opacity > 0 && b.right > f.left && b.left < f.right && (b.left / k < " +
      String(SAFE.left - 1) +
      " || b.right / k > " +
      String(SAFE.right + 1) +
      "); }).map(function (el) { return el.id; })"
  );
  record(
    r.name,
    "shelf cards whole in the safe area",
    peeking.length === 0,
    peeking.slice(0, 3).join(" ")
  );
  // one grid, one look: every card is its app's icon, never a picture
  const pictured = await page.evaluate(
    "Array.prototype.map.call(document.querySelectorAll('.hm-card .os-art.on:not([data-fit])'), function (el) { return el.closest('.hm-card').id; })"
  );
  record(
    r.name,
    "cards are their app's icon",
    pictured.length === 0,
    pictured.slice(0, 3).join(" ")
  );
  if (r.fx.focus) {
    const at = await page.evaluate("window.__os.focus.current()");
    record(
      r.name,
      "focus lands",
      at === r.fx.focus,
      "on " + at + ", not " + r.fx.focus + "; " + (await trailOf(page))
    );
  }
  if (r.fx.lands) {
    const lit = await page.evaluate("window.__lit.splice(0)");
    record(r.name, "focus lands in one frame", lit.length <= 2, lit.join(" > "));
  }
  if (r.fx.open) {
    const open = await page.evaluate("window.__os.router.current().name");
    record(r.name, "screen open", open === r.fx.open, open + ", not " + r.fx.open);
  }
  if (r.fx.still) {
    const moved = await page.evaluate(
      "(function () { var bar = document.getElementById('os-bar');" +
        " if (bar && bar.classList.contains('hide')) return 'the top bar is hidden';" +
        ' var m = document.querySelector(\'.os-scr [style*="translateY"],.os-frame [data-off]:not([data-off="0"])\');' +
        " return m ? m.className + ' moved' : ''; })()"
    );
    record(r.name, "a screen that fits stays still", moved === "", moved);
  }
  const rest = await page.addStyleTag({ content: REST_CSS });
  const found = await page.evaluate(
    `(${measure.toString()})(${JSON.stringify({ grid: GRID, safe: SAFE, whole: r.lang !== PSEUDO, tile: r.lang !== PSEUDO && r.scale === 100, contrast })})`
  );
  // at rest, as the layout checks saw it (selection-check.mjs)
  if (flag("--snapshot")) {
    r.snapshot = await page.evaluate(SNAPSHOT);
    if (process.env.SNAPSHOT_FILES) writeFileSync(path.join(outDir, r.file + ".txt"), r.snapshot);
  }
  await rest.evaluate((el) => el.remove());
  const base = r.size === 1920 && r.scale === 100 && (r.lang === "en" || r.lang === "it");
  const failed = Object.keys(found).some((k) => found[k].length > 0) || errors.length > 0;
  for (const k of Object.keys(found))
    record(r.name, k, found[k].length === 0, found[k].slice(0, 3).join("; "));
  record(r.name, "page errors", errors.length === 0, errors[0]);
  // as on the TV: config.xml's policy refuses a picture, a font or a connection the page needs
  record(r.name, "content security policy", page.__refused.length === 0, page.__refused[0]);

  // Scroll regions: from the first item inside, Down until the end is in view; the hint shows meanwhile.
  const regions = await page.evaluate(`(${scrollRegions.toString()})()`);
  // walking one region can change another (the Settings list picks the pane): each starts from the
  // render's own focus
  const home = await page.evaluate("window.__os.focus.current()");
  for (const listed of regions.filter((g) => g.long)) {
    if (home !== null) await page.evaluate(`window.__os.focus.set(${JSON.stringify(home)})`);
    await calm(page, DRAWN);
    const region = (await page.evaluate(`(${scrollRegions.toString()})()`))[listed.index] ?? listed;
    const what = "scroll region " + region.index;
    if (!region.start) {
      record(r.name, what, false, "nothing to focus in it");
      continue;
    }
    // an item takes the focus once it has registered, a frame after it is drawn (and a pane that
    // loads draws its items after its answer): the walk starts when the first one took it
    const took = until(page, `window.__os.focus.set(${JSON.stringify(region.start)})`, 5000);
    if (!(await took.then(() => true).catch(() => false))) {
      record(r.name, what, false, region.start + " never took the focus; " + (await trailOf(page)));
      continue;
    }
    await calm(page, DRAWN);
    let now = (await page.evaluate(`(${scrollRegions.toString()})()`))[region.index];
    const hinted = now.atEnd || now.hint;
    for (let i = 0; i < 60 && !now.atEnd && now.focusInside; i += 1) {
      // A key that changes nothing leaves the region where it is: pressing again would too.
      if (!(await press(page, "ArrowDown"))) break;
      now = (await page.evaluate(`(${scrollRegions.toString()})()`))[region.index];
    }
    record(
      r.name,
      what + " reaches its end",
      now.atEnd,
      now.focusInside ? "" : "focus left it; from " + region.start + ": " + (await trailOf(page))
    );
    record(r.name, what + " shows its hint", hinted, "no visible .os-more while content is below");
  }
  if (r.fx.reads) {
    const start = await page.evaluate(`window.__os.focus.set(${JSON.stringify(home)})`);
    await calm(page, DRAWN + " && " + LANDED);
    for (const key of ["ArrowDown", "ArrowUp"]) {
      const whole = `(${wholeInPage.toString()})(${JSON.stringify(r.fx.reads)})`;
      const seen = [];
      let texts = [];
      // until the key does nothing more (the stop is the same: a label that pans changes the page
      // too), or the focus is in the top bar, whose tab opens its screen
      for (let was = "", now = await page.evaluate(STOP); now !== was && now !== "";) {
        texts = await page.evaluate(whole);
        texts.forEach((x, i) => (seen[i] ||= x.whole));
        was = now;
        await press(page, key);
        now = await page.evaluate(STOP);
      }
      const cut = texts.filter((x, i) => !seen[i]).map((x) => x.text);
      record(
        r.name,
        "every text is whole at some stop, " + key,
        start && seen.length > 0 && cut.length === 0,
        seen.length === 0 ? "no " + r.fx.reads : cut.join("; ")
      );
    }
  }
  // every class the render drew, at any moment: the stylesheet rules its verdict depends on
  r.classes = await page.evaluate(
    "(function () { var all = document.getElementsByTagName('*'); for (var i = 0; i < all.length; i += 1) window.__note(all[i]); return Object.keys(window.__cls); })()"
  );
  stop();
  const bad = failed || results.slice(mark).some((x) => !x.ok);
  if (shots === "all" || (shots !== "none" && (bad || base))) {
    await show(page, r).then((s) => s.stop());
    await page.screenshot({ path: path.join(outDir, r.file) });
  }
  // the arrows lead everywhere: in English, and right to left; on a page of its own, as below
  if (r.size === 1920 && r.scale === 100 && (r.lang === "en" || r.lang === "ar") && !r.fx.service) {
    const own = await walkPage(page, "arrows");
    await show(own, r).then((x) => x.stop());
    const walk = await own.evaluate(`(${focusWalk.toString()})()`);
    await walkEnds(own);
    record(r.name, "arrows reach everything", walk.bad.length === 0, walk.bad.join("; "));
    if (process.env.WALK_FILES)
      writeFileSync(path.join(outDir, r.file + ".walk.json"), JSON.stringify(walk, null, 1));
  }
  // what the TV's Voice Guide reads: with it on, each item that takes the focus is the one focused
  // node of the accessibility tree, with a name a person understands
  if (r.size === 1920 && r.scale === 100 && r.lang === "en" && !r.fx.service) {
    const own = await walkPage(page, "voice", (p) =>
      p.addInitScript(tvInfo(["VOICE_GUIDE_KEY"].concat(CONTRAST_ON)))
    );
    await show(own, r).then((x) => x.stop());
    const { walked, bad, live } = await spokenWalk(own);
    await walkEnds(own);
    record(
      r.name,
      "voice guide reads every item",
      bad.length === 0,
      bad.length + " of " + walked + ": " + bad.slice(0, 3).join("; ")
    );
    if (live !== null) record(r.name, "voice guide hears the job", live !== "", "no live text");
  }
  // last, as it moves the focus everywhere
  // at the TV's size, in English and in the long pseudo language, whose labels run as marquees
  if (r.size === 1920 && r.scale === 100 && (r.lang === "en" || r.lang === "xl")) {
    // (a lift's end is what is measured, so it may run there ten times as fast)
    const own = await walkPage(page, "labels", async (p) => {
      const cdp = await p.context().newCDPSession(p);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 10 });
    });
    await show(own, r).then((x) => x.stop());
    const { moved, near } = await labelsMoved(own);
    await walkEnds(own);
    record(
      r.name,
      "focus leaves every label in place",
      moved.length === 0,
      moved.slice(0, 3).join("; ")
    );
    record(r.name, "focus plates keep their room", near.length === 0, near.slice(0, 3).join("; "));
  }
  await page.bringToFront();
}

const startBrowser = (performance) =>
  chromium.launch({
    headless: true,
    executablePath:
      (performance && browserExecutable(performance, chromium.executablePath(), outDir)) ||
      undefined,
    args: [
      // (60 frames a second: the waits poll every frame, and without the limit each page waiting
      // for something draws as fast as it can and takes the CPU from the ones that have work)
      ...chromiumArgs(performance),
      "--force-device-scale-factor=1"
    ]
  });
const profile = loadProfile(option("--profile", "tizen-9"));
if (starts) {
  const ok = await measureStarts(path.resolve(repo, option("--against")));
  process.exit(ok ? 0 : 1);
}
// The phone page, in the same languages (the pseudo-language is the TV page's alone), each on one
// shard, unless the sweep is narrowed to some TV screens or states. It mostly waits for its pages
// to load, so it runs beside the TV screens, and ends before the budgets are measured.
let phoneDone = Promise.resolve(0);
const phoneLangs = langs.filter((l) => l !== PSEUDO).filter((_, i) => i % shards === shard - 1);
if (!only && (!screens || screens.includes("phone")) && phoneLangs.length > 0) {
  const child = spawn(
    process.execPath,
    [
      path.join(root, "scripts", "phone-shots.mjs"),
      path.join(outDir, "phone"),
      "--locales",
      phoneLangs.join(","),
      "--shots",
      shots === "all" ? "all" : "fail"
    ],
    { stdio: "inherit", env: { ...process.env, TV_HARNESS: harness } }
  );
  // (a child that could not start, or was killed, has no exit code of 0: it fails the sweep)
  phoneDone = new Promise((resolve) => {
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code));
  });
}
const browser = await startBrowser(null);
// A page draws one render after the other in place, and is loaded again for another language, size
// or text scale. So each of the jobs stays with one of these until it is done, then takes the one
// with the most renders left. (In the order of the list, all jobs loaded a page at each change.)
const alike = new Map();
for (const r of todo) {
  r.page = [r.size, r.lang, r.scale].join(" ");
  alike.set(r.page, [...(alike.get(r.page) ?? []), r]);
}
const nextRender = (last) =>
  (alike.get(last)?.length
    ? alike.get(last)
    : [...alike.values()].reduce((a, b) => (b.length > a.length ? b : a), [])
  ).shift();
let done = 0;
const started = Date.now();
await Promise.all(
  Array.from({ length: jobs }, async () => {
    let context = null;
    let page = null;
    let key = "";
    const held = [];
    let holding = false;
    for (let r = nextRender(); r; r = nextRender(r.page)) {
      const want = r.size + " " + r.lang;
      if (want !== key) {
        if (context) await context.close();
        context = await browser.newContext({
          viewport: SIZES[r.size],
          userAgent: profile.userAgent,
          deviceScaleFactor: 1,
          timezoneId: "UTC"
        });
        await context.addInitScript(CLOCK);
        await routeService(context, servicePort);
        // a picture that never arrives: its plate waits (the loading state). Only while that
        // render runs: a later render on this page may ask for it again (its entry is still in
        // the page's cache), and held there it would keep one of the browser's six requests
        await context.route(/\/icon\/f{64}/, (route) =>
          holding ? void held.push(route) : route.abort().catch(() => {})
        );
        await context.addInitScript(initScript(r.lang));
        if (contrast) await context.addInitScript(tvInfo(CONTRAST_ON));
        page = await context.newPage();
        await watchPolicy(page);
        key = want;
      }
      holding = r.fx.id === "app-shots-loading";
      try {
        await check(page, r);
      } catch (e) {
        record(r.name, "render", false, String(e.message).split("\n")[0]);
        await context.close();
        context = null;
        key = "";
      }
      // its loading routes answer nothing; the next render on that page must not wait behind them
      r.hanging.forEach((res) => res.destroy());
      // (open, they would fill the browser's six requests to the service: later art never loads)
      held.splice(0).forEach((route) => route.abort().catch(() => {}));
      done += 1;
      if (done % 50 === 0 || done === todo.length)
        process.stdout.write(
          "\r" +
            done +
            "/" +
            todo.length +
            " renders, " +
            Math.round((Date.now() - started) / 1000) +
            " s"
        );
    }
    if (context) await context.close();
  })
);
await browser.close();
const phone = await phoneDone;
console.log("");

// ---- the throttle, calibrated to this machine ----
// The profile's CPU slowdown makes a TV of the machine the budgets were set on; a slower machine
// (a shared CI runner) slowed down as much would be a slower TV than the profile's, and its key
// latency would fail a page that is fine. So a fixed reference workload (script, style, layout)
// runs first at full speed, and the slowdown is scaled so that the reference takes on this machine
// what it takes on the TV-like target: BROWSER_REFERENCE_MS (the reference here, at full speed) times the
// profile's slowdown. A faster machine is slowed more, a slower one less (never below 1x).
// `--calibrate` prints this machine's reference time (scripts/calibrate.mjs).
async function calibrated(browser, performance, print) {
  const here = await browserReference(browser);
  const k = BROWSER_REFERENCE_MS / here;
  const cpuSlowdown = throttle(performance.cpuSlowdown, here);
  const startupCpuSlowdown = Math.max(cpuSlowdown, (performance.startupCpuSlowdown ?? 0) * k);
  const detail =
    "reference " +
    here.toFixed(1) +
    " ms (set on " +
    BROWSER_REFERENCE_MS +
    " ms): CPU " +
    cpuSlowdown.toFixed(1) +
    "x, " +
    startupCpuSlowdown.toFixed(1) +
    "x while it starts";
  if (print) console.log(detail);
  record("perf", "throttle calibrated to this machine", true, detail);
  return { ...performance, cpuSlowdown, startupCpuSlowdown };
}

/** A page of its own on `performance`'s slowed CPU (null: full speed), that notes its key latency. */
async function slowPage(slow, performance) {
  const context = await slow.newContext({
    viewport: SIZES[1920],
    userAgent: profile.userAgent,
    deviceScaleFactor: 1,
    timezoneId: "UTC"
  });
  await context.addInitScript(CLOCK);
  await routeService(context, servicePort);
  await context.addInitScript(
    initScript("en") +
      `
window.__t = { lat: [], start: 0 };
document.addEventListener("keydown", function (e) { window.__t.start = e.timeStamp; }, true);
new MutationObserver(function (ms) {
  if (!window.__t.start) return;
  var hit = ms.some(function (m) { return m.type === "attributes" && /\\bf\\b/.test(String(m.target.className)) !== /\\bf\\b/.test(m.oldValue || ""); });
  if (!hit) return;
  var s = window.__t.start; window.__t.start = 0;
  requestAnimationFrame(function () { requestAnimationFrame(function () { window.__t.lat.push(performance.now() - s); }); });
}).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });`
  );
  const page = await context.newPage();
  const session = performance
    ? await applyToPage(context, page, performance, (url) => url.startsWith(pageBase))
    : null;
  const cdp = session ?? (await context.newCDPSession(page));
  return { context, page, cdp };
}

/**
 * One start of `build`'s page (this, against) with the state of `r`, in a browser page of its own:
 * when each step came, in ms.
 */
async function timedStart(slow, performance, build, r) {
  const { context, page } = await slowPage(slow, performance);
  await page.goto(pageBase + "/" + build + "/index.html?r=" + r.id);
  await until(
    page,
    "window.__ready > 0 && performance.getEntriesByName('first-contentful-paint').length > 0",
    30000
  );
  const steps = await page.evaluate(`(function () {
    var file = function (name) {
      return performance.getEntriesByType("resource").filter(function (e) {
        return e.name.split("?")[0].split("/").pop() === name;
      })[0];
    };
    return {
      "page.js asked": file("page.js").startTime,
      "page.js answered": file("page.js").responseEnd,
      "/state asked": file("state").startTime,
      "/state answered": file("state").responseEnd,
      "first contentful paint": performance.getEntriesByName("first-contentful-paint")[0].startTime,
      "usable": window.__usable
    };
  })()`);
  await context.close();
  return steps;
}

/** --starts: false when --judge finds a start over its budget. */
async function measureStarts(checkout) {
  if (!flag("--no-build"))
    execFileSync("npm", ["run", "build", "--silent"], { cwd: checkout, stdio: "inherit" });
  const other = await import(
    pathToFileURL(path.join(checkout, "packages", "store", "scripts", "build-page.mjs")).href
  );
  await buildPage(startDirs.this);
  await other.buildPage(startDirs.against);
  // One page stands beside the other, so nothing is calibrated to the machine. Without the browser's
  // CPU quota: it stops the browser at any moment, and starts in one browser then differ by 15 % in
  // place of 6 %.
  // (the start's throttle holds for all of the start, also on a slow machine)
  const performance = { ...profile.performance, browserCpuPercent: undefined, startupMs: 30000 };
  const slow = await startBrowser(performance);
  const measured = judge
    ? await judgeStarts(slow, performance)
    : await compareStarts(slow, performance);
  await slow.close();
  return measured;
}

/**
 * Each state's start against the pinned page's, in turn. A state over its budget is started twice
 * as often again before it fails, and all its starts count: on GitHub's machines three starts of
 * one page differ by 57 ms from run to run, so three alone failed a page that is 200 ms under it.
 */
async function judgeStarts(slow, performance) {
  const pinnedState = todo.find((r) => r.fx.id === PINNED.state);
  let good = true;
  for (const r of todo.filter((x) => x.fx.perf && picked(x.fx))) {
    const pinned = [];
    const mine = [];
    const start = async (times) => {
      for (let i = 0; i < times; i += 1) {
        pinned.push(
          Math.round((await timedStart(slow, performance, "against", pinnedState)).usable)
        );
        mine.push(Math.round((await timedStart(slow, performance, "this", r)).usable));
      }
      return Math.round((median(mine) * PINNED.startMs) / median(pinned));
    };
    let judged = await start(starts);
    if (judged >= BUDGET.startMs) judged = await start(2 * starts);
    const ok = judged < BUDGET.startMs;
    good = good && ok;
    console.log(
      `${ok ? "ok  " : "FAIL"} ${r.fx.id}: start ${judged} ms (budget ${BUDGET.startMs}); here it took ` +
        `${mine.join(", ")} ms, Home of ${PINNED.release} beside it ${pinned.join(", ")} ms ` +
        `(counts as ${PINNED.startMs})`
    );
  }
  if (!good)
    console.log(
      `Again: npm run verify:screens -- --starts ${starts} --against <checkout of ${PINNED.release}> --judge (CONTRIBUTING.md)`
    );
  return good;
}

/** The steps of one state's start in both builds, five starts of each in turn. */
async function compareStarts(slow, performance) {
  const r = todo.find((x) => x.fx.id === only);
  if (!r) throw new Error("no fixture state " + only);
  const seen = { this: [], against: [] };
  const block = 5;
  for (let done = 0; done < starts; done += block)
    for (const build of ["this", "against"])
      for (let i = done; i < Math.min(done + block, starts); i += 1)
        seen[build].push(await timedStart(slow, performance, build, r));
  const row = (name, mine, theirs) =>
    console.log(name.padEnd(24) + String(mine).padStart(20) + String(theirs).padStart(20));
  const times = (build, step) => seen[build].map((x) => Math.round(x[step]));
  console.log("\n" + only + ", " + starts + " starts of each build, ms (medians)");
  row("", "this build", "against");
  for (const step of Object.keys(seen.this[0]))
    row(step, median(times("this", step)), median(times("against", step)));
  const range = (build) => {
    const all = times(build, "usable");
    return [Math.min(...all), median(all), Math.max(...all)].join(" / ");
  };
  row("usable low/middle/high", range("this"), range("against"));
  return true;
}

// ---- budgets: the base render of each fixture's first state, on the profile's throttled CPU ----
const percentile = (xs, p) =>
  xs.length ? xs.slice().sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1] : 0;
const perfRenders = todo.filter(
  (r) => r.fx.perf && r.lang === "en" && r.size === 1920 && r.scale === 100
);
if (!flag("--no-perf") && perfRenders.length > 0) {
  const slow = await startBrowser(flag("--full-speed") ? null : profile.performance);
  const performance = flag("--full-speed")
    ? null
    : await calibrated(slow, profile.performance, flag("--calibrate"));
  for (const r of perfRenders) {
    const { context, page, cdp } = await slowPage(slow, performance);
    try {
      await page.goto(pageBase + "/s100/index.html?r=" + r.id);
      await until(page, "window.__ready > 0", 30000);
      await page.evaluate(
        `window.__os.router.go(${JSON.stringify(r.fx.route)}, ${JSON.stringify(r.fx.params ?? {})})`
      );
      await calm(page, DRAWN);
      // The key latency is the median of three rounds' p95: a busy shared runner slows a round now
      // and then (one CI round of 203 ms where local rounds measure 59 to 86 ms), a slow page slows
      // every round. A press waits for the frame that shows its move (two frames after the focus
      // changed, as a person sees it), or 200 ms when it moves nothing: so the presses go back and
      // forth between two items, right and left, then down and up, where every press moves.
      const pairs = [
        ["ArrowRight", "ArrowLeft"],
        ["ArrowDown", "ArrowUp"],
        ["ArrowLeft", "ArrowRight"],
        ["ArrowUp", "ArrowDown"]
      ];
      const rounds = [];
      let pair = 0;
      let back = 0;
      for (let round = 0; round < KEY_ROUNDS; round += 1) {
        await page.evaluate("window.__t.lat = []");
        for (let i = 0; i < BUDGET.presses; i += 1) {
          const shown = await page.evaluate("window.__t.lat.length");
          await page.keyboard.press(pairs[pair][back]);
          const moved = await page.evaluate(
            `new Promise(function (done) {
              var end = performance.now() + 200;
              (function wait() {
                if (window.__t.lat.length > ${shown}) return done(true);
                if (performance.now() > end) { window.__t.start = 0; return done(false); }
                requestAnimationFrame(wait);
              })();
            })`
          );
          // every axis in turn, ten presses each (a vertical move can scroll, a dearer one)
          if (moved && (i + 1) % 10 !== 0) back = 1 - back;
          else [pair, back] = [(pair + 1) % pairs.length, 0];
        }
        const lat = await page.evaluate("window.__t.lat");
        // A state with nothing to move to has no latency to measure: report it, do not fail. Its
        // other rounds would only wait 200 ms a press again.
        if (lat.length < 5) break;
        rounds.push(percentile(lat, 0.95));
      }
      const p95 = rounds.length === KEY_ROUNDS ? percentile(rounds, 0.5) : null;
      await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
      const heap = (await page.evaluate("performance.memory.usedJSHeapSize")) / 1048576;
      const name = r.name + " (throttled)";
      record(
        name,
        "key p95 < " + BUDGET.keyP95Ms + " ms",
        p95 === null || p95 < BUDGET.keyP95Ms,
        p95 === null
          ? "not measured"
          : p95.toFixed(0) + " ms (median of " + rounds.map((x) => x.toFixed(0)).join(", ") + ")"
      );
      record(
        name,
        "heap < " + BUDGET.heapMB + " MB",
        heap < BUDGET.heapMB,
        heap.toFixed(1) + " MB"
      );
    } catch (e) {
      record(r.name + " (throttled)", "render", false, String(e.message).split("\n")[0]);
    }
    await context.close();
  }
  await slow.close();
}
service.close();
pageServer.close();

// ---- summary: failures grouped by state and check, with the renders they happened in ----
const failed = results.filter((r) => !r.ok);
// The verdicts: a render with no failed check, its throttled load included, is cached under its key
// and the style rules its state's classes (from this run and before) can match.
const bad = new Set(failed.map((f) => f.render.replace(" (throttled)", "")));
for (const r of todo)
  if (r.classes)
    cache.classes[r.fx.id] = [...new Set([...(cache.classes[r.fx.id] ?? []), ...r.classes])].sort();
for (const r of todo)
  if (r.classes && !bad.has(r.name))
    cache.verdicts[r.key] = styleKey(rules, new Set(cache.classes[r.fx.id]));
// The verdicts this matrix uses move to the end, the oldest beyond three matrices' worth go: the
// cache keeps a branch switched back to, and stays a few MB (trimmed only by a run of the whole
// matrix, which knows its size).
for (const r of all) {
  const v = cache.verdicts[r.key];
  if (v === undefined) continue;
  delete cache.verdicts[r.key];
  cache.verdicts[r.key] = v;
}
const keep = Object.keys(cache.verdicts);
const whole = [
  "--pr",
  "--screens",
  "--only",
  "--locales",
  "--lang",
  "--sizes",
  "--size",
  "--scale"
].every((o) => !args.includes(o));
if (whole)
  for (const k of keep.slice(0, Math.max(0, keep.length - 3 * all.length)))
    delete cache.verdicts[k];
mkdirSync(path.dirname(cacheFiles[0]), { recursive: true });
writeFileSync(cacheFiles[0], JSON.stringify(cache));
if (flag("--snapshot"))
  for (const r of todo)
    results.push({
      render: r.name,
      check: "snapshot",
      ok: true,
      detail: createHash("sha256")
        .update(r.snapshot ?? "")
        .digest("hex"),
      key: r.key
    });
writeFileSync(path.join(outDir, "report.json"), JSON.stringify(results, null, 1));
const groups = new Map();
for (const f of failed) {
  const [state, ...rest] = f.render.split(" ");
  const k = state + " / " + f.check;
  if (!groups.has(k)) groups.set(k, { renders: [], detail: f.detail });
  groups.get(k).renders.push(rest.join(" "));
}
for (const r of results.filter((x) => x.check.includes("<")))
  console.log(
    r.render.padEnd(40) + " " + r.check.padEnd(22) + " " + (r.ok ? "ok  " : "FAIL") + " " + r.detail
  );
for (const [k, g] of groups) {
  console.log(
    "FAIL " +
      k +
      " (" +
      g.renders.length +
      " renders: " +
      g.renders.slice(0, 4).join(", ") +
      (g.renders.length > 4 ? ", ..." : "") +
      ")"
  );
  if (g.detail) console.log("     " + g.detail);
}
console.log(
  "\n" +
    todo.length +
    " renders, " +
    skipped +
    " skipped as passed before (" +
    states.filter(picked).length +
    " states x " +
    langs.length +
    " languages x " +
    sizes.length +
    " sizes x " +
    scales.length +
    " scales" +
    (shards > 1 ? ", shard " + shard + "/" + shards : "") +
    "), " +
    results.length +
    " checks, " +
    failed.length +
    " failed in " +
    Math.round((Date.now() - started) / 1000) +
    " s; PNGs and report.json in " +
    outDir
);
process.exit(failed.length || phone !== 0 ? 1 : 0);
