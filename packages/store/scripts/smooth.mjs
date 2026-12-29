// SPDX-License-Identifier: GPL-3.0-only
// How smooth the store page is on a TV profile: two cores, the CPU throttled (6x), the pictures
// downloaded by the store over a slow link (10 Mbit/s, 80 ms round trip) when they are not kept
// yet. The page reaches the store's service on loopback with the browser's cache on, as on a TV (a
// proxy setting of the browser, not a page.route: a route turns the cache off and passes every
// request through this script). Plays the scenarios of smooth-probe.mjs on the page as shipped
// (bench-store.mjs), with the store's real catalog art when given, and prints one table:
//   start-warm  the store's start with its pictures kept and in the browser's cache: the first Home
//               frame, every visible card's icon, the hero picture
//   start-cold  the same with nothing kept yet: the pictures come over the link
//   lift ... tab  the scenarios (smooth-probe.mjs), from Home at rest
//   page-scroll  an app's page from its top to its end and back (part "page")
//   testing     the place Testing, turned on: its tab, its choices, its tiles, an app's page
//   update      the store's own update from its card's Update now through its steps; then the
//               updater app's screen (update-helper) and the new store opening under its screen
//               (update-open). The TV's own loader between them is not measured. update-back:
//               the update refused, Back to the store from its failure. Their frames over 34 ms
//               are counted by cause: the page's (over34), the headless software compositor's
//               (over34Compositor, which a TV's GPU does not have)
// Per line: frame times (the frames the browser showed, from its trace: p50, p95, max, the share
// over one and over two frames at 60 Hz), the page's animation frames (p95), long tasks (over 50
// ms by the clock; the longest, and those over 100, by the time they worked) with the function that
// ran most in them, image decodes, layers and raster tiles, the
// compositor's draw of a frame (p50/p90, apart from the page's work), key to focus
// drawn, rest to hero picture shown, for the starts the icons and hero shown, and the CPU slowdown
// the run measured (the reference work, timed in the page under its throttle). Then, per
// scenario, its frames over one at 60 Hz and the work that ran while each was due (frameWork in
// smooth-probe.mjs, the same as a recording on a TV names).
//
//   node packages/store/scripts/smooth.mjs [out-dir] [--art dir] [--runs 3] [--cpu 6] [--cores 2] [--raster 1]
//       [--mbit 10] [--rtt 80] [--only name] [--calibrate recording.json] [--budget] [--dump name,name]
//       [--part warm,tabs,page,testing,update,back,cold] [--merge dir,dir]
//
// --part measures only the named groups (warm: the warm start and Home; tabs: the top bar's screens
// and the held keys; page; testing; update; back: update-back; cold: start-cold), so CI can run them on runners side by side. --merge measures
// nothing: it joins the smooth.json of each part's out-dir and makes the table and the budget
// check from all of them, so the medians and the budget are those of one whole run.
//
// --raster draws every tile that many times over, as slow as a TV does (PAGE_RASTER); the part page
// does so by itself.
// --dump writes the named windows' traces to out-dir, to see what runs in their frames.
// --art takes <dir>/icons/<id>.png and <dir>/pics/<id>, or "showcase": the showcase's icons and
// three of the site's pictures, as CI measures. --calibrate compares a TV recording
// (the same probe, read on a TV over DevTools) with the harness, per scenario, and finds the CPU throttle (and, for a
// cold start, the link) that makes the harness match it. --budget holds the results to the
// smooth.<scenario>.<number> budgets in scripts/bench-budgets.json. Runs on two cores (--cores): it
// starts itself again under taskset. The page is built with its functions' names kept (build-page.mjs), so a profile names them; nothing else differs.
// Writes smooth.json to out-dir (default <tmp>/tizenshelf-smooth). Needs the tv-harness checkout.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BROWSER_REFERENCE_MS,
  BROWSER_WORK,
  browserReference,
  median as medianOf,
  throttle
} from "../../../scripts/calibrate.mjs";
import { downloadIcons } from "../../../docs/screens/icons.mjs";
import { TIMERS, rest, startStore, tizenApis, waitFor } from "./bench-store.mjs";
import { buildPage } from "./build-page.mjs";
import {
  PAGE,
  PROBE,
  SCENARIOS,
  TABS,
  TESTING,
  VISIBLE_CARDS,
  cardsShown,
  frameWork,
  play,
  summarizeProbe
} from "./smooth-probe.mjs";

/**
 * The processors the run has. Calibrated, as the CPU throttle is, against a QN90C: there a raster
 * task takes 2.1 times as long by the clock as its thread runs (it waits for a processor the rest
 * of the time; app-back, two recordings: 2.09 and 2.05). Measured here, three runs each: on one
 * core 6, 5.1 and 6 times (the page's thread, the raster, the decodes and the draw take turns,
 * and a decode of 1 ms waits 50 ms), on two 1.7, 1.2 and 2, on three 1, 1.1 and 1. Each run prints
 * its own ratio.
 */
const CORES = 2;
const TV_RASTER_WAIT = 2.1;

/**
 * How many times each tile is drawn on an app's page, to take as long as on a TV. The CPU throttle
 * slows the page's thread alone, so without this a tile costs a tenth of a TV's and the frames
 * that a TV loses to drawing are not seen. A tile takes 2 ms of its thread on a QN90C (270 tiles,
 * page down and up); here 0.2 at 1, 0.9 at 8, 1.7 at 18.
 */
const PAGE_RASTER = 18;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.join(root, "..", "..");
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);

// the TV's share of processors: the whole run again under taskset, on the machine's last ones
if (!process.env.SMOOTH_PINNED) {
  const count = Math.min(cpus().length, Number(option("--cores", String(CORES))));
  const core = Array.from({ length: count }, (_, i) => cpus().length - 1 - i).join(",");
  const r = spawnSync("taskset", ["-c", core, process.execPath, ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, SMOOTH_PINNED: core }
  });
  process.exit(r.status ?? 1);
}

const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const outDir = path.resolve(positional[0] ?? path.join(tmpdir(), "tizenshelf-smooth"));
const art = option("--art");
const runs = Math.min(3, Number(option("--runs", "3")));
const cpu = Number(option("--cpu", "6"));
const link = { mbit: Number(option("--mbit", "10")), rttMs: Number(option("--rtt", "80")) };
const raster = Number(option("--raster", "1"));
const only = option("--only");
const parts = new Set(option("--part", "warm,tabs,page,testing,update,back,cold").split(","));
const merged = option("--merge")
  ?.split(",")
  .map((dir) => JSON.parse(readFileSync(path.join(dir, "smooth.json"), "utf8")));
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const { chromium } = merged
  ? {}
  : createRequire(path.join(harness, "package.json"))("playwright-core");
const { summarizeRender } = merged
  ? {}
  : await import(pathToFileURL(path.join(harness, "src", "render.mjs")).href);

mkdirSync(outDir, { recursive: true });
const dist = path.join(outDir, "dist");
if (!merged) await buildPage(dist, { names: true });
const artDir = art === "showcase" && !merged ? await showcaseArt(path.join(outDir, "art")) : art;
const artDirs = artDir
  ? { iconDir: path.join(artDir, "icons"), pictureDir: path.join(artDir, "pics") }
  : {};

/**
 * The showcase's icons (docs/screens/icons.mjs) and three of the site's pictures (their content
 * moves no count): the art CI measures with, the same on every machine.
 */
async function showcaseArt(dir) {
  const showcase = JSON.parse(readFileSync(path.join(repo, "docs/screens/showcase.json"), "utf8"));
  const { entries } = showcase.state.catalog;
  const kept = await downloadIcons(entries);
  mkdirSync(path.join(dir, "icons"), { recursive: true });
  mkdirSync(path.join(dir, "pics"), { recursive: true });
  // (bench-store.mjs names its apps without dashes)
  for (const { id, icon } of entries)
    copyFileSync(
      path.join(kept, icon.sha256),
      path.join(dir, "icons", id.replace(/-/g, "") + ".png")
    );
  const pics = { jellyfin: "store-art.jpg", nuvio: "app-1600.jpg", fake08: "install-1600.jpg" };
  for (const [id, name] of Object.entries(pics))
    copyFileSync(path.join(repo, "site/assets/screens", name), path.join(dir, "pics", id));
  return dir;
}

const CATEGORIES = [
  "cc",
  "benchmark",
  "gpu",
  "viz",
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "blink.user_timing"
].join(",");

/**
 * The time (us) that a task of the page's thread worked. Not in it: the time that a busy machine gave
 * its processor to others, and the wait in a commit while the browser's software compositor still
 * draws the frame before (a TV's GPU does that).
 */
function worked(task, events) {
  const within = (e) =>
    e.pid === task.pid && e.tid === task.tid && e.ts >= task.ts && e.ts < task.ts + task.dur;
  let ran = task.tdur;
  for (const commit of events.filter((e) => e.name === "Commit" && e.ph === "X" && within(e))) {
    const end = commit.ts + commit.dur;
    const drawing = events
      .filter((e) => e.name === "Display::DrawAndSwap" && e.ph === "X")
      .map((e) => Math.min(end, e.ts + e.dur) - Math.max(commit.ts, e.ts))
      .filter((shared) => shared > 0)
      .reduce((a, b) => a + b, 0);
    // (a part of the wait may be out of the thread's time already)
    ran -= Math.max(0, drawing - (commit.dur - commit.tdur));
  }
  return ran;
}

/** The trace's numbers between two page marks: shown frames, long tasks, decodes, layers, tiles. */
function traceWindow(events, profile, from, to) {
  const inside = events.filter((e) => e.ts >= from && e.ts <= to);
  // shown frames: each one's time is the vsyncs since the one before (PipelineReporter)
  const shown = new Map();
  for (const e of inside) {
    const rep =
      e.name === "PipelineReporter" &&
      e.ph === "b" &&
      (e.args?.frame_reporter || e.args?.chrome_frame_reporter);
    if (!rep || !rep.state || rep.state === "STATE_NO_UPDATE_DESIRED") continue;
    shown.set(
      rep.frame_sequence,
      (shown.get(rep.frame_sequence) ?? false) || rep.state !== "STATE_DROPPED"
    );
  }
  const times = [];
  let missed = 0;
  for (const k of [...shown.keys()].sort((a, b) => a - b)) {
    if (!shown.get(k)) {
      missed += 1;
      continue;
    }
    times.push((missed + 1) * 16.7);
    missed = 0;
  }
  const sorted = times.slice().sort((a, b) => a - b);
  const at = (p) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null;
  // the renderer's main thread: its long tasks, and what ran most in each (the profile's samples)
  const main = new Set(
    events
      .filter((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain")
      .map((e) => e.pid + ":" + e.tid)
  );
  const long = inside.filter(
    (e) => e.name === "RunTask" && e.ph === "X" && e.dur > 50000 && main.has(e.pid + ":" + e.tid)
  );
  const work = new Map(long.map((e) => [e, worked(e, events)]));
  const top = (a, b) => {
    const self = {};
    for (const s of profile.samples)
      if (s.t >= a && s.t <= b) self[s.fn] = (self[s.fn] ?? 0) + s.ms;
    return Object.entries(self).sort((x, y) => y[1] - x[1]);
  };
  const decodes = inside.filter(
    (e) => (e.name === "Decode Image" || e.name === "ImageDecodeTask") && e.ph === "X"
  );
  return {
    frameP50: at(0.5),
    frameP95: at(0.95),
    frameMax: sorted.length ? sorted[sorted.length - 1] : null,
    over17Pct: times.length
      ? Math.round((100 * times.filter((t) => t > 17).length) / times.length)
      : null,
    over33Pct: times.length
      ? Math.round((100 * times.filter((t) => t > 34).length) / times.length)
      : null,
    longTasks: long.length,
    longOver100: long.filter((e) => work.get(e) > 100000).length,
    longestTaskMs: long.length ? Math.round(Math.max(...work.values()) / 1000) : 0,
    longTop: long
      .sort((a, b) => b.dur - a.dur)
      .slice(0, 3)
      .map(
        (e) =>
          Math.round(e.dur / 1000) +
          " ms (" +
          Math.round(work.get(e) / 1000) +
          " worked) " +
          (top(e.ts, e.ts + e.dur)[0]?.[0] ?? "?")
      ),
    selfTop: top(from, to)
      .filter(([fn]) => !/^\((idle|program)\)$/.test(fn))
      .slice(0, 12)
      .map(([fn, ms]) => fn + " " + Math.round(ms)),
    decodes: decodes.length,
    decodeMaxMs: decodes.length ? Math.round(Math.max(...decodes.map((e) => e.dur)) / 1000) : 0,
    decodeSumMs: Math.round(decodes.reduce((s, e) => s + e.dur, 0) / 1000),
    // (a screen's picture: 1920 wide, tens of ms; an icon: a few)
    bigDecodes: decodes.filter((e) => e.dur > 20000).length,
    // the compositor drawing each frame, apart from the page's own work (software in a headless
    // browser, the graphics chip on a TV)
    ...drawTimes(inside.filter((e) => e.name === "Display::DrawAndSwap" && e.ph === "X")),
    rasterByLayer: summarizeRender({ events: inside }, 1).rasterByLayer.slice(0, 4),
    rasterTiles: inside.filter((e) => e.name === "RasterTask").length,
    rasterWait: rasterWait(inside),
    layers: new Set(inside.filter((e) => e.name === "UpdateLayer").map((e) => e.args.layerId)).size,
    lateFrames: frameWork(events, from, to)
  };
}

/** How long the raster tasks took by the clock, as a multiple of the time their threads ran. */
function rasterWait(events) {
  const tasks = events.filter((e) => e.name === "RasterTask" && e.ph === "X" && e.tdur > 0);
  const sum = (key) => tasks.reduce((s, e) => s + e[key], 0);
  return tasks.length ? Math.round((10 * sum("dur")) / sum("tdur")) / 10 : null;
}

/** Draws' p50 and p90 (ms). */
function drawTimes(draws) {
  const ms = draws.map((e) => e.dur / 1000).sort((a, b) => a - b);
  const at = (p) => (ms.length ? Math.round(10 * ms[Math.floor(p * (ms.length - 1))]) / 10 : null);
  return { drawP50: at(0.5), drawP90: at(0.9) };
}

/** The profile's samples as { t (trace clock, us), fn (self), ms }. */
function samplesOf(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const out = [];
  let t = profile.startTime;
  for (let i = 0; i < profile.samples.length; i += 1) {
    t += profile.timeDeltas[i];
    const node = byId.get(profile.samples[i]);
    const next = profile.timeDeltas[i + 1] ?? 0;
    const name =
      node.callFrame.functionName || "(" + (node.callFrame.url ? "anonymous" : "native") + ")";
    out.push({ t, fn: name, ms: next / 1000 });
  }
  return out;
}

/**
 * A browser context whose page reaches the store's service at the TV's address (127.0.0.1:2790)
 * through a proxy setting that sends it to the service's own port, as a TV's page talks to its
 * service on loopback: with the browser's cache on, and with no hop through this script (a
 * page.route would turn the cache off and pass each request through Playwright one by one).
 */
function storeContext(browser, store) {
  return browser.newContext({
    viewport: { width: 1920, height: 1080 },
    proxy: {
      server: "http://127.0.0.1:" + String(store.servicePort),
      // (the page's own server is reached directly; "<-loopback>" lets loopback use the proxy)
      bypass: "<-loopback>," + new URL(store.base).host
    }
  });
}

const there = (selector) => "document.querySelector(" + JSON.stringify(selector) + ")";

/**
 * One run: the store started (cold: nothing kept, the pictures over the link) on a fresh browser
 * context, then, unless `startOnly`, the scenarios. Returns a line per scenario.
 */
async function run(
  browser,
  { cold, cpu: target, startOnly, scenarios = SCENARIOS, linkOf = link }
) {
  const testing = scenarios === TESTING;
  const store = await startStore({
    dist,
    ...artDirs,
    link: cold ? linkOf : undefined,
    // (Home with as many apps as Testing has)
    more: testing ? 72 : 0
  });
  const context = await storeContext(browser, store);
  const page = await context.newPage();
  await page.addInitScript(tizenApis("en"));
  await page.addInitScript(PROBE);
  await page.addInitScript(TIMERS);
  const cdp = await context.newCDPSession(page);
  const slowed = await slowDown(page, cdp, target);
  if (!cold) {
    // warm: a start before, so the browser has the page and the pictures in its cache, and the store
    // keeps every drawing
    await page.goto(store.base + "/index.html");
    await page.waitForSelector("#f-home-primary.f", { timeout: 60000 });
    await rest(cdp);
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowed.cpuRate });
  const events = [];
  cdp.on("Tracing.dataCollected", (e) => events.push(...e.value));
  const ended = new Promise((ok) => cdp.once("Tracing.tracingComplete", ok));
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 250 });
  await cdp.send("Tracing.start", { categories: CATEGORIES, transferMode: "ReportEvents" });
  await cdp.send("Profiler.start");
  // the page clock and the trace clock: a mark in both
  const mark = (name) => page.evaluate((n) => (performance.mark(n), performance.now()), name);
  const windows = [];
  await page.goto(store.base + "/index.html");
  await waitFor(cdp, there("#f-home-primary.f"));
  const home = await page.evaluate(
    "window.__sm.focus.length ? window.__sm.focus[0][0] : performance.now()"
  );
  // every visible card shows its art (the icon when kept, else its letter or plate): until then
  const cards = await page.evaluate(VISIBLE_CARDS);
  // the start's window lasts until the pictures are in (cold: over the link) and drawn: each file
  // once, however many entries show it, and no new drawing kept for 4 s. The still seconds after it are
  // part of the measurement: without them the shares of late frames are of a shorter window, and higher
  const files = new Set(
    store.entries.flatMap((e) =>
      [e.icon, ...(e.screenshots ?? [])].filter(Boolean).map((pin) => pin.url)
    )
  );
  const until = Date.now() + 30000;
  while (cold && Date.now() < until) {
    const last = Math.max(0, ...Object.values(store.arrived), ...store.made.map(([t]) => t));
    if (Object.keys(store.arrived).length >= files.size && Date.now() - last > 4000) break;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(cold ? 4000 : 3000);
  const startEnd = await mark("start-end");
  // the visible cards with an icon that show the store's kept file of their drawing
  const withoutFile = await page.evaluate(
    "(" +
      VISIBLE_CARDS +
      ").filter(function (id) { var img = document.querySelector('#' + id + ' .art img'); return !img || !/\\/icon\\/[0-9a-f]{64}\\.card/.test(img.src); })"
  );
  const iconIds = store.entries.filter((e) => e.icon).map((e) => e.id);
  const cardsWithoutFile = withoutFile.filter((id) =>
    iconIds.some((e) => id.endsWith("-" + e))
  ).length;
  // when each visible card's icon was kept by the store, on the page's clock (cold: over the link)
  const origin = await page.evaluate("performance.timeOrigin");
  const kept = cards.map((id) => {
    const url = store.entries.find((e) => id.endsWith("-" + e.id))?.icon?.url;
    return url && store.arrived[url] ? store.arrived[url] - origin : null;
  });
  if (scenarios === SCENARIOS)
    windows.push({
      name: cold ? "start-cold" : "start-warm",
      from: 0,
      to: startEnd,
      home,
      cards,
      kept,
      cardsWithoutFile
    });
  if (!startOnly) {
    const rtl = await page.evaluate("document.documentElement.dir === 'rtl'");
    // (the TV's key codes, as a recorder on a TV sends them)
    const send = (method, params) => cdp.send(method, params);
    if (testing) {
      store.turnTestingOn();
      await waitFor(cdp, there("#f-rail-testing"));
      // (the page reads the list and draws the first tiles once its start is over)
      await rest(cdp);
    }
    for (const sc of scenarios) {
      await play(send, sc.setup ?? [], rtl);
      const from = await mark(sc.name + "-start");
      await play(send, sc.keys, rtl);
      const to = await mark(sc.name + "-end");
      windows.push({ name: sc.name, from, to });
    }
  }
  // every window is over: what is left is handing the trace over, at full speed
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const { profile } = await cdp.send("Profiler.stop");
  await cdp.send("Tracing.end");
  await ended;
  const sm = await page.evaluate("window.__sm");
  await context.close();
  store.close();
  // page clock to trace clock: the marks are in both
  const traceMark = {};
  for (const e of events)
    if (e.cat?.includes("blink.user_timing") && !(e.name in traceMark)) traceMark[e.name] = e.ts;
  // the start: the page's own request for index.html
  const nav = events.find(
    (e) => e.name === "ResourceSendRequest" && /index\.html$/.test(e.args?.data?.url ?? "")
  );
  const samples = samplesOf(profile);
  const lines = [];
  for (const w of windows) {
    if (option("--dump", "").split(",").includes(w.name)) {
      // the window's trace, for a look at what runs in its frames (DevTools or Perfetto)
      const s = w.name.startsWith("start") ? nav.ts : traceMark[w.name + "-start"];
      const e = traceMark[w.name.startsWith("start") ? "start-end" : w.name + "-end"];
      dumped += 1;
      writeFileSync(
        path.join(outDir, w.name + "-" + dumped + ".trace.json"),
        JSON.stringify({
          traceEvents: events.filter((x) => x.ph === "M" || (x.ts >= s && x.ts <= e))
        })
      );
    }
    const endName = w.name.startsWith("start") ? "start-end" : w.name + "-end";
    const traceTo = traceMark[endName];
    const traceFrom = w.name.startsWith("start") ? nav.ts : traceMark[w.name + "-start"];
    const line = {
      name: w.name,
      ...traceWindow(events, { samples }, traceFrom, traceTo),
      ...summarizeProbe(sm, w.from, w.to),
      // drawings the page made anew and gave the store to keep (none for kept pictures)
      newDrawings: store.made.filter(
        ([t, what]) => what === "keep" && t - origin >= w.from && t - origin <= w.to
      ).length,
      ...slowed
    };
    if (w.cardsWithoutFile !== undefined) line.cardsWithoutFile = w.cardsWithoutFile;
    if (w.cards) {
      line.firstHomeMs = Math.round(w.home);
      line.iconsShownMs = cardsShown(sm, w.cards, w.home, w.to);
      // the icons' wait as a share of the same run's first Home frame: what a slower or faster
      // machine moves alike, so a budget on it holds on a noisy runner
      line.iconsToHome =
        line.iconsShownMs === null || !w.home
          ? null
          : Math.round((100 * line.iconsShownMs) / w.home) / 100;
      // per card, from the first Home: its icon kept by the store, then shown
      line.iconsKeptShown = w.cards.map((id, i) => {
        const shown = (sm.art[id] ?? []).filter((t) => t <= w.to);
        const at = (t) => (t === null || t === undefined ? "-" : Math.round(t - w.home));
        return id + " " + at(w.kept[i]) + "/" + at(shown[shown.length - 1]);
      });
      const hero = sm.hero[0];
      line.heroShownMs = hero ? Math.round(hero[0] - w.home) : null;
    }
    lines.push(line);
  }
  const waited = lines.find((l) => l.name === "app-back")?.rasterWait;
  if (waited)
    console.log(
      "  raster in app-back took " +
        String(waited) +
        "x its threads' time (a TV: " +
        String(TV_RASTER_WAIT) +
        "x)"
    );
  return lines;
}

/**
 * The store's own update, from its first step to the new store's "updated" leaving: the store's
 * screen through its steps, the updater app's screen (helper/page.js) until the store opens, then
 * the new store starting under its screen. The TV's own loader between them is not measured.
 */
async function runUpdate(browser, target, refuse = false) {
  // the card's style, which the widget carries in its runtime folder
  copyFileSync(
    path.join(repo, "packages", "runtime", "dist", "offer.css"),
    path.join(dist, "offer.css")
  );
  const store = await startStore({ dist, ...artDirs });
  store.control.refuse = refuse;
  // the store's own update waits, and its card asks about it on Home
  store.state.apps = [
    {
      entryId: "tizenshelf",
      packageId: "TizenShelf",
      version: "0.8.4",
      counter: 1,
      status: "installed",
      policy: "auto",
      installedAt: new Date().toISOString(),
      updateVersion: "v0.8.5",
      ask: {}
    }
  ];
  const context = await storeContext(browser, store);
  const page = await context.newPage();
  await page.addInitScript(tizenApis("en"));
  await page.addInitScript(PROBE);
  await page.addInitScript(TIMERS);
  // the version the store reads of itself: the new store's is set before it starts
  await page.addInitScript(
    "if (window.tizen) window.tizen.application = { getCurrentApplication: function () {" +
      " return { appInfo: { version: localStorage.getItem('smooth.version') || '0.8.4' } }; } };"
  );
  // the updater app, on an origin of its own, and its service's answers
  const helper = path.join(root, "helper");
  const files = {
    "page.js": path.join(helper, "page.js"),
    "updater.js": path.join(dist, "updater.js")
  };
  await page.route("http://updater.invalid/**", (route) => {
    const name = path.basename(new URL(route.request().url()).pathname);
    if (name === "index.html")
      return route.fulfill({
        contentType: "text/html",
        body: readFileSync(path.join(helper, "index.html"), "utf8").replace(
          /<script type="module".*?<\/script>/,
          ""
        )
      });
    if (!files[name]) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: "text/javascript", body: readFileSync(files[name]) });
  });
  let opening = false;
  await page.route("http://127.0.0.1:2791/**", (route) =>
    route.fulfill({
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ step: opening ? "opening" : "installing", errorCode: null })
    })
  );
  const cdp = await context.newCDPSession(page);
  const slowed = await slowDown(page, cdp, target);
  await page.goto(store.base + "/index.html");
  await page.waitForSelector(".ts-offer .ts-button.f", { state: "attached", timeout: 60000 });
  await rest(cdp);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowed.cpuRate });
  const events = [];
  cdp.on("Tracing.dataCollected", (e) => events.push(...e.value));
  const ended = new Promise((ok) => cdp.once("Tracing.tracingComplete", ok));
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 250 });
  await cdp.send("Tracing.start", { categories: CATEGORIES, transferMode: "ReportEvents" });
  await cdp.send("Profiler.start");
  const mark = (name) => page.evaluate((n) => (performance.mark(n), performance.now()), name);
  // each page's probe, read before the next page replaces it
  const windows = [];
  const probed = async (name, from) =>
    windows.push({
      name,
      from,
      to: await mark(name + "-end"),
      sm: await page.evaluate("window.__sm")
    });
  const from = await mark("update-start");
  // Update now (the card has Later in focus), OK pressed as fast as a person does
  await page.keyboard.press("ArrowLeft");
  await waitFor(cdp, there(".ts-offer .ts-button.f:first-child"));
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await waitFor(cdp, there(".up"), 20000);
  if (refuse) {
    // refused: the failure's buttons, once they take keys, then Back to the store, the page coming
    // out again
    await waitFor(cdp, there(".up-btns.on"), 20000);
    await rest(cdp);
    const backFrom = await mark("update-back-start");
    await page.keyboard.press("Escape");
    await waitFor(cdp, "!" + there(".up"), 20000);
    // (its first half second counts: a late frame there is one the person sees)
    await page.waitForTimeout(500);
    await probed("update-back", backFrom);
  } else await updated();
  async function updated() {
    // (the store's four steps, each a tile that lands, take less; a window of one length)
    await page.waitForTimeout(4000);
    await probed("update", from);
    await page.evaluate("localStorage.setItem('smooth.version', '0.8.5')");
    await opened();
  }
  async function opened() {
    // (the TV's loader)
    await page.goto("http://updater.invalid/index.html");
    await waitFor(cdp, there(".up"), 20000);
    const helperFrom = await mark("update-helper-start");
    // (how long the TV installs, then how long it takes to open the store)
    await page.waitForTimeout(2000);
    opening = true;
    await page.waitForTimeout(2000);
    await probed("update-helper", helperFrom);
    // (the TV's loader again) the new store, with nothing to ask about
    store.state.apps = [];
    await page.goto(store.base + "/index.html");
    await waitFor(cdp, there(".up"), 20000);
    const openFrom = await mark("update-open-start");
    await waitFor(cdp, there("#f-home-primary.f"));
    await waitFor(cdp, "!" + there(".up"), 30000);
    // (as in update-back)
    await page.waitForTimeout(500);
    await probed("update-open", openFrom);
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const { profile } = await cdp.send("Profiler.stop");
  await cdp.send("Tracing.end");
  await ended;
  await context.close();
  store.close();
  const traceMark = {};
  for (const e of events)
    if (e.cat?.includes("blink.user_timing") && !(e.name in traceMark)) traceMark[e.name] = e.ts;
  const samples = samplesOf(profile);
  return windows.map((w) => ({
    name: w.name,
    ...traceWindow(events, { samples }, traceMark[w.name + "-start"], traceMark[w.name + "-end"]),
    ...summarizeProbe(w.sm, w.from, w.to),
    ...slowFrames(events, traceMark[w.name + "-start"], traceMark[w.name + "-end"]),
    ...slowed
  }));
}

/**
 * The CPU throttle that slows `page` (still blank) to `target` times the reference machine, as the
 * page measures it now: the rate the start's reference gives, corrected once by the reference work
 * timed in the page under it (the load of the moment moves a rate: the same 6x was measured at
 * 3.4x and 5.8x). Returns the rate and the slowdown measured with it; the page is left at full
 * speed.
 */
async function slowDown(page, cdp, target) {
  const measure = async (rate) => {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await page.evaluate(BROWSER_WORK);
    const times = [];
    for (let i = 0; i < 3; i += 1) times.push(await page.evaluate(BROWSER_WORK));
    return medianOf(times) / BROWSER_REFERENCE_MS;
  };
  const first = throttle(target, reference);
  const rate = Math.max(1, (first * target) / (await measure(first)));
  const measured = await measure(rate);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  console.log(
    "  CPU " + rate.toFixed(1) + "x: the reference work took " + measured.toFixed(1) + "x"
  );
  return { cpuRate: Math.round(rate * 10) / 10, cpuMeasured: Math.round(measured * 10) / 10 };
}

/**
 * The frames over two at 60 Hz (34 ms), by cause: the page's (its main thread), or the browser's
 * software compositor drawing (a headless harness has no GPU; a TV composites on its own), told
 * apart by a draw over a frame long within the frame.
 */
function slowFrames(events, from, to) {
  const draws = events.filter(
    (e) => e.name === "Display::DrawAndSwap" && e.ph === "X" && e.dur > 16700
  );
  const frames = new Map();
  for (const e of events) {
    const rep =
      e.ts >= from &&
      e.ts <= to &&
      e.name === "PipelineReporter" &&
      e.ph === "b" &&
      (e.args?.frame_reporter || e.args?.chrome_frame_reporter);
    if (!rep || !rep.state || rep.state === "STATE_NO_UPDATE_DESIRED") continue;
    const seen = frames.get(rep.frame_sequence);
    frames.set(rep.frame_sequence, {
      at: seen?.at ?? e.ts,
      shown: (seen?.shown ?? false) || rep.state !== "STATE_DROPPED"
    });
  }
  let missed = 0;
  let pageSlow = 0;
  let compositorSlow = 0;
  for (const k of [...frames.keys()].sort((a, b) => a - b)) {
    const f = frames.get(k);
    if (!f.shown) {
      missed += 1;
      continue;
    }
    if (missed >= 2) {
      const start = f.at - (missed + 1) * 16700;
      if (draws.some((d) => d.ts + d.dur >= start && d.ts <= f.at)) compositorSlow += 1;
      else pageSlow += 1;
    }
    missed = 0;
  }
  return { over34: pageSlow, over34Compositor: compositorSlow };
}

const launch = (raster) =>
  chromium.launch({
    headless: true,
    args: ["--force-device-scale-factor=1", "--slow-down-raster-scale-factor=" + String(raster)]
  });
const browser = merged ? null : await launch(raster);
const reference = merged ? null : await browserReference(browser);
const cpuRate = merged ? merged[0].cpuRate : throttle(cpu, reference);
// 6x matches a QN90C's start (first Home frame within 2 %) and its keys (within a frame); one
// throttle cannot match its app-back too, which this profile shows about twice as slow. The link
// is not calibrated: no TV recording has a start with nothing kept.
console.log(
  (cpu === 6
    ? "TV profile (calibrated for the start and keys, app-back about 2x slow)"
    : "TV profile") +
    ": processors " +
    process.env.SMOOTH_PINNED +
    ", CPU " +
    cpuRate.toFixed(1) +
    "x (" +
    cpu +
    "x on the reference machine), link " +
    link.mbit +
    " Mbit/s " +
    link.rttMs +
    " ms"
);
const all = [];
let dumped = 0;
for (const part of merged ?? []) all.push(...part.all);
const group = async (name, measure) => {
  if (merged || !parts.has(name)) return;
  const started = Date.now();
  for (let i = 0; i < runs; i += 1) all.push(...(await measure()));
  console.log(name + ": " + Math.round((Date.now() - started) / 1000) + " s");
};
await group("warm", () => run(browser, { cold: false, cpu }));
await group("tabs", () => run(browser, { cold: false, cpu, scenarios: TABS }));
await group("page", async () => {
  const slow = await launch(args.includes("--raster") ? raster : PAGE_RASTER);
  const lines = await run(slow, { cold: false, cpu, scenarios: PAGE });
  await slow.close();
  return lines;
});
await group("testing", () => run(browser, { cold: false, cpu, scenarios: TESTING }));
await group("update", () => runUpdate(browser, cpu));
await group("back", () => runUpdate(browser, cpu, true));
await group("cold", () => run(browser, { cold: true, cpu, startOnly: true }));

// one line per scenario: the median of its runs for each number, the worst for the maxima
const byName = new Map();
for (const l of all) byName.set(l.name, [...(byName.get(l.name) ?? []), l]);
const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
};
const worst = (xs) => {
  const v = xs.filter((x) => typeof x === "number");
  return v.length ? Math.max(...v) : null;
};
const table = [...byName.entries()]
  .filter(([name]) => !only || name === only)
  .map(([name, ls]) => {
    const row = { name, runs: ls.length };
    for (const k of Object.keys(ls[0])) {
      if (k === "name") continue;
      const xs = ls.map((l) => l[k]);
      if (Array.isArray(xs[0])) row[k] = ls.map((l) => l[k]).sort((a, b) => b.length - a.length)[0];
      else
        row[k] = /Max|longest|encodes|pixelReads|newDrawings|Without|over34/.test(k)
          ? worst(xs)
          : median(xs);
    }
    return row;
  });
writeFileSync(
  path.join(outDir, "smooth.json"),
  JSON.stringify({ cpuRate, link, table, all }, null, 2)
);
const cell = (x) => (x === null || x === undefined ? "-" : String(x));
const head = [
  "scenario",
  "frame p50/p95/max",
  ">1f %",
  ">2f %",
  "raf p95",
  "long/>100ms (max)",
  "decodes (max)",
  "layers",
  "tiles",
  "key>focus p50/max",
  "rest>hero",
  "home/icons/hero",
  "encodes/pixel reads/new drawings/cards without file",
  "draw p50/p90",
  "cpu",
  "raster clock/run"
];
console.log(head.join(" | "));
for (const r of table)
  console.log(
    [
      r.name,
      [r.frameP50, r.frameP95, r.frameMax].map((x) => cell(x && Math.round(x))).join("/"),
      cell(r.over17Pct),
      cell(r.over33Pct),
      cell(r.rafP95),
      cell(r.longTasks) + "/" + cell(r.longOver100) + " (" + cell(r.longestTaskMs) + ")",
      cell(r.decodes) + " (" + cell(r.decodeMaxMs) + ")",
      cell(r.layers),
      cell(r.rasterTiles),
      cell(r.keyToFocusP50) + "/" + cell(r.keyToFocusMax),
      cell(r.restToHero),
      r.firstHomeMs === undefined
        ? ""
        : [r.firstHomeMs, r.iconsShownMs, r.heroShownMs].map(cell).join("/") +
          " (icons " +
          cell(r.iconsToHome) +
          "x home)",
      [r.encodes, r.pixelReads, r.newDrawings, r.cardsWithoutFile].map(cell).join("/"),
      cell(r.drawP50) + "/" + cell(r.drawP90),
      cell(r.cpuMeasured) + "x",
      cell(r.rasterWait) + "x"
    ].join(" | ")
  );
for (const r of table)
  if (r.longTop.length || r.selfTop.length)
    console.log(
      r.name +
        ": long " +
        (r.longTop.join(", ") || "none") +
        "; most self time " +
        r.selfTop.slice(0, 6).join(", ") +
        "; decodes over 20 ms " +
        r.bigDecodes
    );
// each scenario's late frames, from the run with the most: how many, by the work that took most in
// each, and the longest with all their work
for (const r of table) {
  if (!r.lateFrames.length) continue;
  const causes = {};
  for (const f of r.lateFrames) {
    const top = f.work[0]?.[0] ?? "none";
    causes[top] = (causes[top] ?? 0) + 1;
  }
  console.log(
    r.name +
      ": " +
      r.lateFrames.length +
      " late frames, most work in " +
      Object.entries(causes)
        .sort((a, b) => b[1] - a[1])
        .map(([kind, n]) => kind + " " + n)
        .join(", ")
  );
  for (const f of r.lateFrames
    .slice()
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 3))
    console.log("  " + f.line);
}
for (const r of all)
  if (r.name === "start-cold")
    console.log("start-cold icon kept/shown: " + r.iconsKeptShown.join(", "));

if (args.includes("--calibrate")) {
  // what a person waits for, by scenario: the TV's numbers against the harness's at each CPU
  // throttle (a frame's p95 moves in whole 60 Hz steps, so it does not calibrate)
  const tv = JSON.parse(readFileSync(option("--calibrate"), "utf8"));
  const rates = [1, 2, 3, 4, 6, 8];
  const tried = [];
  for (const rate of rates)
    tried.push({
      rate,
      lines: await run(browser, { cold: false, cpu: rate })
    });
  const METRICS = ["firstHomeMs", "iconsShownMs", "heroShownMs", "keyToFocusP50", "restToHero"];
  const off = (a, b) => (typeof a === "number" && b ? Math.abs(a - b) / b : null);
  console.log("TV against harness by CPU throttle (" + rates.join("x, ") + "x), and the closest:");
  const errs = Object.fromEntries(rates.map((r) => [r, []]));
  for (const s of tv.scenarios)
    for (const m of METRICS) {
      if (typeof s[m] !== "number") continue;
      const at = tried.map(({ rate, lines }) => {
        const v = lines.find((x) => x.name === s.name)?.[m];
        const e = off(v, s[m]);
        if (e !== null) errs[rate].push(e);
        return { rate, v, e };
      });
      const best = at.filter((x) => x.e !== null).sort((x, y) => x.e - y.e)[0];
      console.log(
        s.name +
          " " +
          m +
          ": TV " +
          s[m] +
          ", harness " +
          at
            .map(
              (x) =>
                x.rate + "x " + cell(x.v === null || x.v === undefined ? null : Math.round(x.v))
            )
            .join(" ") +
          (best
            ? "; closest " +
              best.rate +
              "x (" +
              Math.round(best.e * 100) +
              " % off" +
              (best.e <= 0.15 ? ")" : ", not within 15 %)")
            : "")
      );
    }
  for (const r of rates) {
    const e = errs[r].sort((x, y) => x - y);
    const within = e.filter((x) => x <= 0.15).length;
    console.log(
      r +
        "x: median " +
        Math.round(100 * (e[Math.floor(e.length / 2)] ?? 0)) +
        " % off, " +
        within +
        " of " +
        e.length +
        " within 15 %"
    );
  }
}
await browser?.close();

if (args.includes("--budget")) {
  // smooth.<scenario>.<number> in the repository's budgets, beside the bench's own
  const budgets = JSON.parse(
    readFileSync(path.join(root, "..", "..", "scripts", "bench-budgets.json"), "utf8")
  );
  const problems = [];
  for (const [key, max] of Object.entries(budgets)) {
    const [kind, name, k] = key.split(".");
    if (kind !== "smooth") continue;
    // ("*": every window measured that has no budget of its own for the number)
    const rows =
      name === "*"
        ? table.filter((x) => !(["smooth", x.name, k].join(".") in budgets))
        : table.filter((x) => x.name === name);
    if (!rows.length) problems.push(name + " " + k + ": not measured");
    for (const r of rows)
      if (r[k] === null || r[k] === undefined || r[k] > max)
        problems.push(r.name + " " + k + " " + cell(r[k]) + " > " + max);
  }
  if (problems.length) {
    console.error("over the smooth budget:\n  " + problems.join("\n  "));
    process.exit(1);
  }
}
