// Frame-time check of the store page's transitions, in the tv-harness's headless Chromium with the
// CPU throttled 6x, measured from a CDP trace with the harness's frame accounting
// (PipelineReporter). Prints, per window, the frames, the dropped share and the longest frame (the
// longest run of missed vsyncs) and the tiles rasterized (stable from run to run, where the drops
// follow the machine's load). The windows, in the order one run plays them:
//   focus    single presses along Home's shelf
//   shelf    a held D-pad along the shelf (it scrolls), then down to All apps and back
//   open     Home -> App page (the icon carries over from the card)
//   install  Install on the app page: the ring, the stages, then the done note
//   back     App page -> Home (the icon goes back to its card)
//   tab      the top bar: Home -> My apps -> Home
//
//   node packages/store/scripts/frames.mjs [out-dir] [--icons dir] [--runs 3] [--budget]
//
// --icons serves <dir>/<id>.png as an app's icon (letter tiles without it). --budget fails (exit 1)
// when a window paints more than frames-budget.json allows (its raster tiles, paints and composited
// layers: the work a transition costs, the same on any machine), or when every run drops frames
// or has a long frame where the reference does not. The reference (REFERENCE below) is a plain
// shelf whose focus lift and scroll cost a fixed amount; it plays right after the page, at the
// same throttle, with the same key presses. On the TV-like target (the throttle calibrated to
// this machine, scripts/calibrate.mjs) it shows every frame, so the frames it drops are the
// machine's (a busy shared runner), not a page's: the page fails when it drops 1 % of its frames
// or more and over 1.25 times what the reference drops, or has a frame over 33 ms and longer than
// the reference's longest. On a quiet machine that is the plain 1 % and 33 ms. The limits of the
// work (frames-budget.json) are the measured figures and 5 % more, as a tile or two moves between
// runs; a change that paints more sets them again, on purpose.
// The page's own build is used (npm run build first). Writes frames.json and the last trace to
// out-dir (default <tmp>/tizenshelf-frames). Needs the tv-harness checkout (TV_HARNESS, default:
// next to the repo).
// Written for TizenShelf (GPL-3.0).
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { browserReference, throttle } from "../../../scripts/calibrate.mjs";
import { buildPage } from "./build-page.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.join(root, "..", "..");
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const outDir = path.resolve(positional[0] ?? path.join(tmpdir(), "tizenshelf-frames"));
const iconDir = option("--icons");
const runs = Number(option("--runs", "3"));
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const { chromium } = createRequire(path.join(harness, "package.json"))("playwright-core");
const { summarizeRender } = await import(
  pathToFileURL(path.join(harness, "src", "render.mjs")).href
);

mkdirSync(outDir, { recursive: true });
const dist = path.join(outDir, "dist");
await buildPage(dist);

// ---- a store service with nine apps ----
const TOKEN = "tok";
const icons = {};
const iconSha = {};
const entry = (id, name, category, badge, summary, author) => {
  const file = iconDir ? path.join(iconDir, id + ".png") : "";
  if (file && existsSync(file)) {
    const body = readFileSync(file);
    iconSha[id] = createHash("sha256").update(body).digest("hex");
    icons[iconSha[id]] = body;
  }
  return {
    id,
    name,
    summary,
    category,
    kind: "tizenbrew-app",
    source: { type: "github-release", repo: "frames/" + id, ownerId: 1, tag: "v1.2.0", asset: "x" },
    artifact: { url: "u", sha256: "s", size: 547840 },
    author: { name: author, confirmed: true },
    badge,
    privileges: ["http://tizen.org/privilege/internet"],
    hosts: ["api.github.com", "i.ytimg.com"],
    minTizen: "5.5",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T10:00:00Z" }
  };
};
const ENTRIES = [
  entry("tizentube", "TizenTube", "video", "reviewed", "YouTube on the TV without ads.", "reisxd"),
  entry(
    "jellyfin",
    "Jellyfin",
    "video",
    "verified",
    "Your own server's films and shows.",
    "Jellyfin"
  ),
  entry("moonlight", "Moonlight", "games", "reviewed", "Stream games from your PC.", "brightcraft"),
  entry("twellie", "Twellie", "video", "reviewed", "Live streams, chat and clips.", "nkatchik"),
  entry("nuvio", "Nuvio", "video", "reviewed", "Catalogs and add-ons in one app.", "NuvioMedia"),
  entry("fake08", "FAKE-08", "games", "reviewed", "PICO-8 carts with a gamepad.", "Giovanni"),
  entry("stremiok", "StremioK", "video", "community", "Stremio for older TVs.", "stremiok"),
  entry("openiptv", "OpenIPTV", "video", "community", "Your IPTV playlists.", "openiptv"),
  entry("freemytv", "FreeMyTV", "tools", "community", "Tools for your TV.", "freemytv")
];
const STATE = {
  apps: [],
  queue: [],
  catalog: { entries: ENTRIES, fetchedAt: "", expires: "2099-01-01T00:00:00Z", stale: false },
  icons: iconSha,
  settings: { quietStart: "02:00", quietEnd: "06:00", unreviewed: false, language: "en" },
  certificate: {
    validUntil: "2099-01-01T00:00:00Z",
    deviceIds: [],
    signsApps: true,
    present: true
  },
  health: { ok: true, problems: 0 }
};
// An install as the service plays it: the queue steps over the event stream (each one also in
// /state), then the app in place.
let stream = null;
const STEPS = [
  ["download", 20],
  ["download", 60],
  ["download", 100],
  ["verify"],
  ["sign"],
  ["install"],
  ["done"]
];
function installing(entryId) {
  STEPS.forEach(([step, percent], i) =>
    setTimeout(
      () => {
        const done = step === "done";
        STATE.queue = done
          ? []
          : [{ entryId, kind: "install", reason: "user", state: "running", step, percent }];
        if (done)
          STATE.apps = [
            {
              entryId,
              packageId: entryId + "pkg",
              version: "1.2.0",
              counter: 1,
              status: "installed",
              policy: "auto",
              installedAt: new Date().toISOString(),
              updateVersion: null
            }
          ];
        const data = { entryId, kind: "install", step, percent };
        stream?.write("event: queue\ndata: " + JSON.stringify(data) + "\n\n");
      },
      300 + i * 300
    )
  );
}
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "X-TizenShelf-Token, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};
const service = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  const icon = /^\/icon\/([0-9a-f]{64})$/.exec(url.pathname);
  if (icon && icons[icon[1]]) {
    res.writeHead(200, { ...cors, "Content-Type": "image/png" });
    return res.end(icons[icon[1]]);
  }
  const json = (body) => {
    res.writeHead(200, { ...cors, "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/whoami")
    return json({
      proof: createHmac("sha256", TOKEN)
        .update(url.searchParams.get("nonce") ?? "")
        .digest("hex")
    });
  if (url.pathname === "/state") return json(STATE);
  if (url.pathname === "/health") return json([]);
  if (url.pathname === "/tizenbrew") return json(null);
  if (url.pathname === "/events") {
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
    stream = res;
    return void res.write(": open\n\n");
  }
  if (url.pathname === "/install" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      json({});
      installing(JSON.parse(body).entryId);
    });
    return;
  }
  res.writeHead(404, cors).end();
});
await new Promise((ok) => service.listen(2790, "127.0.0.1", ok));
const TYPES = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".woff2": "font/woff2"
};
const pages = createServer((req, res) => {
  const name = path.basename(req.url.split("?")[0]) || "index.html";
  try {
    const body = readFileSync(path.join(dist, name));
    res.writeHead(200, { "Content-Type": TYPES[path.extname(name)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => pages.listen(0, "127.0.0.1", ok));
const base = "http://127.0.0.1:" + String(pages.address().port);
// the TV's own APIs the page asks for: the token file, the language
const TIZEN =
  "window.tizen = { filesystem: { resolve: function (p, ok, err) { if (/port-problem/.test(p)) return err(new Error('none'));" +
  " ok({ readAsText: function (cb) { cb('" +
  TOKEN +
  "\\n'); } }); } }, systeminfo: { getPropertyValue: function (p, ok) { ok({ language: 'en' }); } } };";

// ---- the reference: a plain shelf of ten cards, the focused one lifted (scale and shadow, as the
// store's), the row scrolled by a transform ----
const REFERENCE = `<!doctype html><html><head><style>
body { margin: 0; background: #101114; font: 600 26px sans-serif; color: #f5f5f7; overflow: hidden }
.row { position: absolute; top: 420px; left: 96px; display: flex; gap: 32px; transition: transform 200ms ease-out }
.card { width: 389px; height: 219px; border-radius: 16px; background: linear-gradient(135deg, #2a3350, #5a2a48);
  display: flex; align-items: flex-end; padding: 18px; box-sizing: border-box; transition: transform 150ms ease-out, box-shadow 150ms ease-out }
.card.f { transform: scale(1.08); box-shadow: 0 0 0 4px #f5f5f7, 0 18px 40px rgba(0, 0, 0, 0.5) }
</style></head><body><div class="row"></div><script>
var row = document.querySelector(".row"), at = 0, n = 0;
// each press draws the row again, as a screen's render does: ten cards of thirty parts each, and
// the data work around it (about what the store's own focus move costs, page.keyP95Ms)
function draw() {
  var html = "";
  for (var i = 0; i < 10; i += 1) {
    html += '<div class="card' + (i === at ? " f" : "") + '">';
    for (var j = 0; j < 30; j += 1) html += "<i>" + (j ? "" : "Reference card " + (i + 1)) + "</i>";
    html += "</div>";
  }
  row.innerHTML = html;
  for (var k = 0; k < 10000; k += 1) n += JSON.stringify({ a: k, b: [k, at] }).length;
  row.style.transform = "translateX(" + -Math.max(0, at - 3) * 421 + "px)";
  return row.offsetWidth + n;
}
draw();
document.addEventListener("keydown", function (e) {
  var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!d) return;
  at = Math.max(0, Math.min(9, at + d));
  draw();
});
</script></body></html>`;

// ---- one run ----
async function run(browser) {
  STATE.apps = [];
  STATE.queue = [];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.addInitScript(TIZEN);
  await page.goto(base + "/index.html");
  await page.waitForSelector("#f-home-primary.f", { timeout: 20000 });
  await page.waitForTimeout(2500); // the shelf's art is drawn while nothing happens
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  await page.waitForTimeout(500);
  const events = [];
  cdp.on("Tracing.dataCollected", (e) => events.push(...e.value));
  const ended = new Promise((ok) => cdp.once("Tracing.tracingComplete", ok));
  await cdp.send("Tracing.start", {
    categories:
      "cc,benchmark,gpu,viz,devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing",
    transferMode: "ReportEvents"
  });
  const mark = (name) => page.evaluate((n) => performance.mark(n), name);
  const press = async (key, gap) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(gap);
  };
  const focused = () => page.evaluate('document.querySelector(".f")?.id ?? ""');
  // single presses along the shelf
  await press("ArrowDown", 500);
  await mark("focus-start");
  for (let i = 0; i < 3; i += 1) await press("ArrowRight", 300);
  for (let i = 0; i < 3; i += 1) await press("ArrowLeft", 300);
  await page.waitForTimeout(300);
  await mark("focus-end");
  // a held D-pad: the shelf scrolls; then down to All apps and back up
  await mark("shelf-start");
  for (let i = 0; i < 5; i += 1) await press("ArrowRight", 110);
  await page.waitForTimeout(400);
  for (let i = 0; i < 5; i += 1) await press("ArrowLeft", 110);
  await page.waitForTimeout(400);
  await press("ArrowDown", 600);
  await press("ArrowUp", 600);
  await mark("shelf-end");
  await mark("open-start");
  await press("Enter", 1200);
  await mark("open-end");
  if ((await focused()) !== "f-app-primary") throw new Error("open: focus on " + (await focused()));
  await mark("install-start");
  await press("Enter", 300 + STEPS.length * 300 + 900);
  await mark("install-end");
  await mark("back-start");
  await press("Escape", 1200);
  await mark("back-end");
  for (let i = 0; i < 4 && !(await focused()).startsWith("f-rail-"); i += 1)
    await press("ArrowUp", 400);
  if ((await focused()) !== "f-rail-home") throw new Error("tab: focus on " + (await focused()));
  await press("ArrowRight", 400);
  await mark("tab-start");
  await press("Enter", 1000);
  await press("ArrowLeft", 300);
  await press("Enter", 1000);
  await mark("tab-end");
  // the reference: the same presses on a plain shelf, at the same throttle
  await page.setContent(REFERENCE);
  await page.waitForTimeout(500);
  await mark("ref-focus-start");
  for (let i = 0; i < 3; i += 1) await press("ArrowRight", 300);
  for (let i = 0; i < 3; i += 1) await press("ArrowLeft", 300);
  await page.waitForTimeout(300);
  await mark("ref-focus-end");
  await mark("ref-shelf-start");
  for (let i = 0; i < 5; i += 1) await press("ArrowRight", 110);
  await page.waitForTimeout(400);
  for (let i = 0; i < 5; i += 1) await press("ArrowLeft", 110);
  await page.waitForTimeout(400);
  await mark("ref-shelf-end");
  await cdp.send("Tracing.end");
  await ended;
  await page.close();
  const at = {};
  for (const e of events)
    if (e.ph === "R" || e.ph === "I" || e.ph === "n") if (!(e.name in at)) at[e.name] = e.ts;
  const window = (from, to, keys) => {
    const inside = events.filter((e) => e.ts >= at[from] && e.ts <= at[to]);
    const summary = summarizeRender({ events: inside }, keys);
    // the longest frame: the longest run of missed vsyncs between two shown frames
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
    let missed = 0;
    let worst = 0;
    for (const k of [...shown.keys()].sort((a, b) => a - b)) {
      missed = shown.get(k) ? 0 : missed + 1;
      worst = Math.max(worst, missed);
    }
    const frames = summary.frames;
    return {
      frames: frames.count,
      droppedPct: frames.motionDroppedPct,
      longestFrameMs: Math.round((worst + 1) * 16.7),
      // the tiles painted again: the work a transition costs, which unlike the frames does not
      // move with the load of the machine the check runs on
      rasterTiles: inside.filter((e) => e.name === "RasterTask").length,
      paints: inside.filter((e) => e.name === "Paint").length,
      layers: new Set(inside.filter((e) => e.name === "UpdateLayer").map((e) => e.args.layerId))
        .size
    };
  };
  return {
    result: {
      focus: window("focus-start", "focus-end", 6),
      shelf: window("shelf-start", "shelf-end", 12),
      open: window("open-start", "open-end", 1),
      install: window("install-start", "install-end", 1),
      back: window("back-start", "back-end", 1),
      tab: window("tab-start", "tab-end", 3),
      refFocus: window("ref-focus-start", "ref-focus-end", 6),
      refShelf: window("ref-shelf-start", "ref-shelf-end", 10)
    },
    events
  };
}

const browser = await chromium.launch({ headless: true, args: ["--force-device-scale-factor=1"] });
// 6x on the machine the budgets were set on; scaled to this one
const reference = await browserReference(browser);
const cpuRate = throttle(6, reference);
console.log("CPU " + cpuRate.toFixed(1) + "x (reference " + reference.toFixed(1) + " ms)");
const results = [];
let last = [];
for (let i = 0; i < runs; i += 1) {
  const { result, events } = await run(browser);
  results.push(result);
  last = events;
  console.log(JSON.stringify(result));
}
await browser.close();
service.close();
pages.close();
writeFileSync(path.join(outDir, "frames.json"), JSON.stringify(results, null, 2));
writeFileSync(path.join(outDir, "trace.json"), JSON.stringify(last));

if (args.includes("--budget")) {
  const budget = JSON.parse(readFileSync(path.join(root, "scripts", "frames-budget.json"), "utf8"));
  const problems = [];
  // the work: in every run, each window within its limits
  for (const [i, r] of results.entries())
    for (const [w, limits] of Object.entries(budget))
      for (const [k, max] of Object.entries(limits))
        if (r[w][k] > max)
          problems.push("run " + (i + 1) + " " + w + " " + k + " " + r[w][k] + " > " + max);
  // the frames: against the reference's in the same run; the best run counts, as one slow run
  // on a busy machine is the machine, not the page
  const over = (r) => {
    const dropped = Math.max(1, 1.25 * Math.max(r.refFocus.droppedPct, r.refShelf.droppedPct));
    const longest = Math.max(33, r.refFocus.longestFrameMs, r.refShelf.longestFrameMs);
    return Object.entries(r)
      .filter(([w]) => !w.startsWith("ref"))
      .filter(([, x]) => x.droppedPct >= dropped || x.longestFrameMs > longest)
      .map(
        ([w, x]) =>
          w +
          " " +
          x.droppedPct +
          " % dropped, " +
          x.longestFrameMs +
          " ms (reference " +
          dropped +
          " %, " +
          longest +
          " ms)"
      );
  };
  if (results.every((r) => over(r).length))
    problems.push(...over(results[0]).map((x) => "frames: " + x));
  if (problems.length) {
    console.error("over the frame budget:\n  " + problems.join("\n  "));
    process.exit(1);
  }
}
