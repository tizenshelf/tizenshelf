// Speed benchmark of what a person waits for, with budgets that fail on a regression. Needs a
// built repo (`npm run build`) and Playwright's Chromium (the emulator's).
//
//   npm run bench -- [--runs 3] [--only page,service,module,install,size] [--json out.json]
//                    [--service-node path/to/node] [--widget other/out/widget] [--no-budgets]
//                    [--against main.json]
//
// Every timing is the median of --runs runs (5 by default), judged as on the machine the budgets
// were set on (scripts/calibrate.mjs): Chromium's CPU slowdown is scaled by its reference time
// here, and a Node timing by the Node reference's (calibration.* in the output):
//   size     the bytes the TV loads: the store page's script (raw and gzip), its stylesheet and its
//            right-to-left twins, the store service, an app's runtime service and page shim.
//   service  the store service's cold start: process start to the first /state (with a catalog of
//            40 entries on disk), how long requiring its bundle takes, and how much of the start
//            the disk took (no budget: it says why a start was slow).
//   page     the store page in Chromium at the TV's CPU speed (CPU below): its load with its
//            script run (the load event: the TV shows an app only after it), a cold open (no
//            service running: the page starts it) and a warm one, to the first screen a person
//            can use (Home's first icons land; a key works from there on) and to Home complete
//            (*HomeMs, its arrival over: about 1 s later when no key ends it; no budget). Compare
//            a build that has no arrival by both; then, over 40 focus moves, the 95th percentile of their latency (key press
//            to the frame that shows it), the share of frames that missed a 60 Hz vsync
//            meanwhile, and the heap.
//   module   a packed app module's open (start screen, service start, then the module's own page
//            running its script); a site modification's attach, measured on the service side with
//            a fake TV (its exit, `0 debug` and DevTools target take fixed times): the time the
//            runtime adds before the site's navigation and injected script are sent; and the time
//            TizenTube's real service takes to start in the guarded sandbox.
//   install  each step of a TizenTube-sized install (download over the loopback, verify, pack, sign,
//            stage for the TV's installer, which is a fake that answers at once), and the push of
//            the signed package over sdb (a fake sdbd with a 1 ms round trip) as a laptop sends it.
//            The waits for this machine's disk are left out of the steps (install.diskMs, no budget).
// The budgets are in scripts/bench-budgets.json; --no-budgets only reports. Sizes are exact and
// have no budget: a size is judged by what it does to the timings and to smoothness (smooth.mjs),
// which keep their budgets. --against takes another run's --json (CI: main's last) and prints
// each size's change against it.
import { spawn } from "node:child_process";
import { browserReference, NODE_REFERENCE_MS, nodeReference, throttle } from "./calibrate.mjs";
import { createHash } from "node:crypto";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = (...parts) => path.join(root, "packages", ...parts);
const core = require(pkg("core", "dist", "index.js"));
const { runtimeFiles } = require(pkg("runtime", "dist", "files.js"));
const { createRelauncher } = require(pkg("runtime", "build", "service", "relaunch.js"));
const { createInstaller } = require(pkg("store", "build", "service", "installer.js"));
const { createQueue } = require(pkg("store", "build", "service", "queue.js"));
const { createAppsStore } = require(pkg("store", "build", "service", "apps.js"));
const emulator = require(pkg("tizen-emulator", "dist", "index.js"));
const { chromium } = createRequire(pkg("tizen-emulator", "package.json"))("playwright-core");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (flag(name) ? args[args.indexOf(name) + 1] : fallback);
const RUNS = Number(option("--runs", "5"));
const only = option("--only", "size,service,page,module,install").split(",");
const serviceNode = option("--service-node", process.execPath).split(" ");
// Another build's store widget (an earlier commit's, to compare); this repo's by default.
const widgetDir = path.resolve(option("--widget", pkg("store", "out", "widget")));
const work = mkdtempSync(path.join(tmpdir(), "tizenshelf-bench-"));
const results = {};
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];
const percentile = (xs, p) => xs.slice().sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Node's timings (the services, the install), as the reference machine would take them
const NODE_HERE = nodeReference();
const NODE_TIMED = /^(service\.|install\.|module\.(attachOverhead|serviceStart))/;
const put = (name, value, unit) => {
  const scaled =
    unit === "ms" && NODE_TIMED.test(name) ? (value * NODE_REFERENCE_MS) / NODE_HERE : value;
  results[name] = { value: Math.round(scaled * 10) / 10, unit };
};
put("calibration.nodeMs", NODE_HERE, "ref");
async function repeat(fn) {
  const runs = [];
  for (let i = 0; i < RUNS; i += 1) runs.push(await fn(i));
  return runs;
}
const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
const get = (url, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode, body: Buffer.concat(chunks) })
        );
      })
      .on("error", reject);
  });

// ---- the store service, run like the TV runs it ----

const ENTRY_COUNT = 40;
const CATEGORIES = ["video", "audio", "photos", "tools", "games", "developers"];
const BADGES = ["verified", "reviewed", "community"];
function catalogView() {
  const trusted = JSON.parse(
    readFileSync(pkg("store", "src", "service", "trusted-root.json"), "utf8")
  );
  // The root as the bundled service has it: a module's names in order, "default" among them.
  const module = { ...trusted, default: trusted };
  const root = Object.fromEntries(
    Object.keys(module)
      .sort()
      .map((key) => [key, module[key]])
  );
  const entries = Array.from({ length: ENTRY_COUNT }, (_, i) =>
    core.validateEntry({
      id: "bench-app-" + i,
      name: "Bench App " + i,
      summary: "An app of the benchmark's catalog, with a summary of a usual length.",
      category: CATEGORIES[i % CATEGORIES.length],
      kind: "wgt",
      source: {
        type: "github-release",
        repo: "bench/app-" + i,
        ownerId: 1000 + i,
        tag: "v1." + i + ".0",
        asset: "app.wgt"
      },
      artifact: { url: "https://example.invalid/" + i + ".wgt", sha256: "a".repeat(64), size: 2e6 },
      author: { name: "Bench Author " + i, confirmed: true },
      badge: BADGES[i % BADGES.length],
      privileges: ["http://tizen.org/privilege/internet"],
      hosts: ["api.example.org"],
      minTizen: "5.5",
      debugStart: false,
      rollout: { approvedBy: "human", mergedAt: "2026-01-01T00:00:00Z" }
    })
  );
  return {
    entries,
    revocations: { revoked: [] },
    community: [],
    fetchedAt: new Date().toISOString(),
    expires: new Date(Date.now() + 30 * 86400000).toISOString(),
    // (as in catalog-sync.ts, which throws away a list from another root)
    rootDigest: createHash("sha256")
      .update(JSON.stringify({ sigstore: root, signers: core.CATALOG_SIGNERS }))
      .digest("hex")
  };
}

function cpuMs(pid) {
  try {
    const stat = readFileSync("/proc/" + pid + "/stat", "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return (Number(fields[11]) + Number(fields[12])) * 10;
  } catch {
    return NaN;
  }
}

/** Starts the store service with a fresh private folder (set up, the catalog already on disk). */
async function startStoreService() {
  const data = mkdtempSync(path.join(work, "data-"));
  const priv = path.join(data, "wgt-private");
  mkdirSync(path.join(priv, "catalog"), { recursive: true });
  writeFileSync(path.join(priv, "catalog", "view.json"), JSON.stringify(catalogView()));
  // (a store with saved settings is set up: it starts on Home, not in first run)
  writeFileSync(path.join(priv, "settings.json"), "{}");
  const port = await freePort();
  const started = performance.now();
  const child = spawn(
    serviceNode[0],
    [
      ...serviceNode.slice(1),
      path.join(root, "scripts", "bench-service.cjs"),
      path.join(widgetDir, "service", "service.js"),
      data,
      String(port)
    ],
    // Its own process group: a wrapper (volta run ...) and the service it starts stop together.
    { stdio: ["ignore", "pipe", "pipe"], detached: true }
  );
  let required = NaN;
  let disk = 0;
  child.stdout.on("data", (chunk) => {
    for (const [, ms] of chunk.toString().matchAll(/\{"disk":([\d.]+)\}/g)) disk = Number(ms);
    const line = /\{"required":(\d+)\}/.exec(chunk.toString());
    if (line) required = Number(line[1]);
  });
  child.stderr.resume();
  const service = {
    port,
    data,
    started,
    child,
    required: () => required,
    disk: () => disk,
    token: () => {
      try {
        return readFileSync(path.join(priv, "token"), "utf8").trim();
      } catch {
        return null;
      }
    },
    stop: async () => {
      if (child.exitCode === null) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        process.kill(-child.pid, "SIGTERM");
        await exited;
      }
      rmSync(data, { recursive: true, force: true });
    }
  };
  return service;
}

async function firstState(service, timeoutMs = 30000) {
  for (const end = performance.now() + timeoutMs; performance.now() < end; await sleep(5)) {
    const token = service.token();
    if (!token) continue;
    const answer = await get("http://127.0.0.1:" + service.port + "/state", {
      "X-TizenShelf-Token": token
    }).catch(() => null);
    if (answer?.status === 200) return performance.now() - service.started;
  }
  throw new Error("the store service gave no /state in " + timeoutMs + " ms");
}

async function benchService() {
  const runs = await repeat(async () => {
    const service = await startStoreService();
    try {
      const ms = await firstState(service);
      return {
        // the service's own time: the waits for the machine's disk are service.diskMs
        ms: ms - service.disk(),
        cpu: cpuMs(service.child.pid),
        required: service.required(),
        disk: service.disk()
      };
    } finally {
      await service.stop();
    }
  });
  put("service.firstStateMs", median(runs.map((r) => r.ms)), "ms");
  put("service.cpuMs", median(runs.map((r) => r.cpu)), "ms");
  put("service.requireMs", median(runs.map((r) => r.required)), "ms");
  put("service.diskMs", median(runs.map((r) => r.disk)), "ms");
}

// ---- pages in Chromium at the TV's speed ----

const profile = emulator.loadProfile("tizen-9");
// The tv-harness's Tizen 9 figures, measured against a QN90C: the page's main thread 7 times slower,
// 22 times for the first 3.5 s after each load (a TV compiles a fresh bundle relatively slower).
// Both set on the reference machine: scaled to this one once the browser runs (calibrate.mjs).
const CPU = { steady: 7, startup: 22, startupMs: 3500 };

/** A page server for `files(name)`, with the bench's own routes for the page's Tizen stub. */
async function pageServer(files, hooks) {
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".json": "application/json"
  };
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "");
    if (name === "__bench/token") {
      const token = hooks.token();
      return token ? res.end(token) : res.writeHead(404).end();
    }
    if (name === "__bench/start") {
      hooks.start();
      return res.end("{}");
    }
    const body = files(name || "index.html");
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: "http://127.0.0.1:" + server.address().port, close: () => server.close() };
}

// The Tizen API the store page and the app shim use. The file it reads is the service's token,
// and asking for a service starts the bench's one.
const TIZEN_STUB = `(function () {
  function call(method, url) { var x = new XMLHttpRequest(); x.open(method, url, false); x.send(); return x; }
  function later(fn, v) { setTimeout(function () { fn(v); }, 0); }
  window.tizen = {
    ApplicationControl: function () {},
    ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
    application: {
      launchAppControl: function (control, id, ok) { call("POST", "/__bench/start"); if (ok) later(ok); },
      getCurrentApplication: function () {
        return { exit: function () {}, getRequestedAppControl: function () { return { appControl: { data: [] } }; } };
      }
    },
    filesystem: {
      resolve: function (p, ok, fail) {
        var x = call("GET", "/__bench/token");
        if (x.status !== 200) { if (fail) later(fail, new Error("NotFoundError")); return; }
        var text = x.responseText;
        later(ok, { readAsText: function (done) { later(done, text); } });
      }
    },
    systeminfo: { getPropertyValue: function (p, ok) { later(ok, { language: "en_US" }); } },
    tvinputdevice: { registerKey: function () {}, registerKeyBatch: function () {}, getSupportedKeys: function () { return []; } }
  };
})();`;

// When the first usable screen is up (Home's icons begin to land: without an app it never is), when all of Home is (its
// arrival is over: start-frame.tsx), and every focus move's latency: key press to the second frame
// after the focused item's class changes. Both are the frame after the change that brings them, seen
// by an observer: looking in every frame made the page's thread draw one in each frame of the arrival,
// which it does not do by itself (60 to 100 ms each at the start's CPU speed).
const PROBES = `window.__ready = window.__home = 0;
window.__started = new Promise(function (done) {
  var seen = 0;
  var o = new MutationObserver(function () {
    if (!seen && document.querySelector(".os-scr .hm-card")) {
      seen = 1;
      requestAnimationFrame(function () { window.__ready = performance.now(); });
    }
    if (!seen || document.querySelector(".os-frame.arr,.os-frame.arr-l")) return;
    o.disconnect();
    requestAnimationFrame(function () { window.__home = performance.now(); done([window.__ready, window.__home]); });
  });
  o.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
});
window.__lat = []; window.__keyAt = 0;
document.addEventListener("keydown", function (e) { window.__keyAt = e.timeStamp; }, true);
new MutationObserver(function (ms) {
  if (!window.__keyAt) return;
  var hit = ms.some(function (m) { return /\\bf\\b/.test(String(m.target.className)) !== /\\bf\\b/.test(m.oldValue || ""); });
  if (!hit) return;
  var s = window.__keyAt; window.__keyAt = 0;
  requestAnimationFrame(function () { requestAnimationFrame(function () { window.__lat.push(performance.now() - s); }); });
}).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });`;

async function browserPage(browser, origin, servicePort) {
  // --disable-web-security: the TV's page has a file:// origin ("null"), which the service checks.
  const context = await browser.newContext({
    viewport: profile.viewport,
    userAgent: profile.userAgent,
    deviceScaleFactor: 1
  });
  await context.addInitScript(TIZEN_STUB + "\n" + PROBES);
  if (servicePort) {
    await context.route(/^http:\/\/(127\.0\.0\.1|localhost):2790\//, (route) => {
      const request = route.request();
      // No service yet: the port is closed, as on a TV whose service has not started.
      if (!servicePort()) return route.abort("connectionrefused");
      return route.continue({
        url: request.url().replace(/:\/\/[^/]+/, "://127.0.0.1:" + servicePort()),
        headers: { ...request.headers(), origin: "null" }
      });
    });
  }
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const rate = (value) =>
    cdp.send("Emulation.setCPUThrottlingRate", { rate: value }).catch(() => {});
  await rate(CPU.steady);
  let timer = null;
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    clearTimeout(timer);
    void rate(CPU.startup);
    timer = setTimeout(() => void rate(CPU.steady), CPU.startupMs);
  });
  void origin;
  return { context, page, cdp, done: () => clearTimeout(timer) };
}

/**
 * The first screen's time and Home's, once both are there. Asked over the DevTools protocol alone:
 * Playwright's own waits put its script into the page first (180 ms in the middle of the start).
 */
async function started(cdp) {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
    awaitPromise: true,
    returnByValue: true,
    expression:
      "Promise.race([window.__started, new Promise(function (_, no) { setTimeout(function () { no(new Error('no Home after 60 s')); }, 60000); })])"
  });
  if (exceptionDetails) throw new Error("the start: no Home with an app on it after 60 s");
  return result.value;
}

const launchBrowser = () =>
  chromium.launch({
    headless: true,
    executablePath: emulator.findChromium() ?? undefined,
    args: [
      "--disable-gpu",
      "--num-raster-threads=1",
      "--disable-web-security",
      "--js-flags=--max-old-space-size=" + profile.performance.jsHeapMB
    ]
  });

async function benchPage(browser) {
  let service = null;
  let starting = null;
  const server = await pageServer(
    (name) => {
      const file = path.join(widgetDir, path.normalize(name));
      return file.startsWith(widgetDir) && existsSync(file) ? readFileSync(file) : null;
    },
    {
      token: () => service?.token() ?? null,
      start: () => {
        starting ??= startStoreService().then((s) => (service = s));
      }
    }
  );
  const runs = await repeat(async () => {
    service = null;
    starting = null;
    const { context, page, cdp } = await browserPage(browser, server.origin, () => service?.port);
    try {
      await page.goto(server.origin + "/index.html");
      const [cold, coldHome] = await started(cdp);
      // (the page at rest, its pictures drawn and kept: its own work would hold up the reload)
      await page.waitForTimeout(CPU.startupMs + 2000);
      await page.reload();
      const [warm, warmHome] = await started(cdp);
      const script = await page.evaluate(
        "performance.getEntriesByType('navigation')[0].loadEventStart"
      );
      // The keys are pressed once the start is over (the CPU at its steady rate, the start's own
      // work done): pressed 500 ms after the first screen, the first dozen fell into the start,
      // a different number of them on each machine, and the 95th percentile was one of those.
      await page.waitForTimeout(CPU.startupMs);
      // Every frame's length while the focus moves: a smooth page keeps them at one vsync.
      await page.evaluate(
        "window.__frames = []; (function tick(last) { requestAnimationFrame(function (now) { if (last) window.__frames.push(now - last); if (window.__frames) tick(now); }); })(0)"
      );
      const keys = ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowRight", "ArrowLeft", "ArrowUp"];
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.press(keys[i % keys.length]);
        await page.waitForTimeout(120);
      }
      await page.waitForTimeout(300);
      const lat = await page.evaluate("window.__lat");
      const frames = await page.evaluate("var f = window.__frames; window.__frames = null; f");
      await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
      const heap = (await page.evaluate("performance.memory.usedJSHeapSize")) / 1048576;
      return {
        cold,
        coldHome,
        warm,
        warmHome,
        script,
        key: lat.length >= 10 ? percentile(lat, 0.95) : NaN,
        // a frame past 20 ms missed its vsync (60 Hz)
        long: (100 * frames.filter((ms) => ms > 20).length) / Math.max(1, frames.length),
        heap
      };
    } finally {
      await context.close();
      await starting?.then((s) => s.stop());
    }
  });
  server.close();
  put("page.scriptMs", median(runs.map((r) => r.script)), "ms");
  put("page.coldMs", median(runs.map((r) => r.cold)), "ms");
  put("page.coldHomeMs", median(runs.map((r) => r.coldHome)), "ms");
  put("page.warmMs", median(runs.map((r) => r.warm)), "ms");
  put("page.warmHomeMs", median(runs.map((r) => r.warmHome)), "ms");
  put("page.keyP95Ms", median(runs.map((r) => r.key)), "ms");
  put("page.longFramesPct", median(runs.map((r) => r.long)), "%");
  put("page.heapMB", median(runs.map((r) => r.heap)), "MB");
}

// ---- packed apps ----

function moduleEntry(id, kind, data, extra = {}) {
  return core.validateEntry({
    id,
    name: "Bench Module",
    summary: "A module of the benchmark.",
    category: "tools",
    kind,
    source: { type: "npm", package: id, version: "1.0.0", maintainers: ["a"] },
    artifact: {
      url: "https://example.invalid/" + id + ".tgz",
      sha256: createHash("sha256").update(data).digest("hex"),
      size: data.length
    },
    author: { name: "A", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "5.5",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-01-01T00:00:00Z" },
    ...extra
  });
}

async function benchModuleOpen(browser) {
  const files = new Map([
    [
      "package.json",
      Buffer.from(
        JSON.stringify({
          name: "bench-module",
          version: "1.0.0",
          appName: "Bench",
          packageType: "app",
          appPath: "app/index.html"
        })
      )
    ],
    [
      "app/index.html",
      Buffer.from('<!doctype html><html><body><script src="main.js"></script></body></html>')
    ],
    ["app/main.js", Buffer.from("window.__moduleAt = Date.now();")]
  ]);
  const packed = core.packModule({
    entry: moduleEntry("bench-module", "tizenbrew-app", Buffer.from("x")),
    files,
    counter: 1,
    runtime: runtimeFiles(pkg("runtime", "dist"))
  });
  const server = await pageServer((name) => packed.get(name) ?? null, {
    token: () => null,
    start: () => {}
  });
  const runs = await repeat(async () => {
    const { context, page } = await browserPage(browser, server.origin, null);
    try {
      const at = Date.now();
      await page.goto(server.origin + "/index.html");
      await page.waitForFunction("window.__moduleAt > 0", null, { timeout: 30000, polling: 20 });
      return (await page.evaluate("window.__moduleAt")) - at;
    } finally {
      await context.close();
    }
  });
  server.close();
  put("module.appOpenMs", median(runs), "ms");
}

// The TV's own parts of a site modification's start take what they take; these are stand-ins.
const TV = { exitMs: 330, debugMs: 2000, targetMs: 430 };
async function benchAttach() {
  const runs = await repeat(async () => {
    const start = performance.now();
    let exitAt = 0;
    let debugAt = 0;
    let navigateAt = 0;
    let scriptAt = 0;
    const appId = "bench.App";
    const relauncher = createRelauncher({
      appId,
      config: {
        websiteURL: "https://site.example/",
        evaluateScriptOnDocumentStart: true
      },
      readScript: () => "window.__mod = 1;",
      sdbShell: () => {
        debugAt = performance.now();
        return sleep(TV.debugMs).then(() => "debug: port: 39001\n");
      },
      listRunningApps: async () => {
        // the page leaves after exitMs; sdbd starts the app again with DevTools
        if (debugAt) return [appId];
        if (performance.now() - start >= TV.exitMs) {
          exitAt ||= performance.now();
          return [];
        }
        return [appId];
      },
      getJson: async () =>
        debugAt && performance.now() - debugAt >= TV.debugMs + TV.targetMs
          ? [
              {
                type: "page",
                url: "file:///index.html",
                webSocketDebuggerUrl: "ws://127.0.0.1:39001/page"
              }
            ]
          : [],
      connect: async () => {
        let answer = () => {};
        return {
          send: (text) => {
            const { id, method } = JSON.parse(text);
            if (method === "Page.addScriptToEvaluateOnNewDocument") scriptAt = performance.now();
            if (method === "Page.navigate") navigateAt = performance.now();
            // the page answers each command, as DevTools does: after the send, over the socket
            queueMicrotask(() => answer(JSON.stringify({ id, result: {} })));
          },
          onMessage: (handler) => (answer = handler),
          onClose: () => {},
          close: () => {}
        };
      },
      sleep,
      log: () => {},
      onFailure: (reason) => {
        throw new Error("attach failed: " + reason);
      }
    });
    await relauncher.request();
    if (!navigateAt || !scriptAt) throw new Error("the session never navigated");
    return navigateAt - start - (TV.exitMs + TV.debugMs + TV.targetMs);
  });
  put("module.attachOverheadMs", median(runs), "ms");
}

// TizenTube 1.15.2's real service, from the npm tarball the runtime's tests also run.
const tizenTubeService = () =>
  core
    .readTarGz(readFileSync(pkg("runtime", "test", "fixtures", "foxreis-tizentube-1.15.2.tgz")), {
      maxBytes: 4 * 1024 * 1024
    })
    .get("dist/service.js");

async function benchModuleService() {
  const sandbox = pkg("runtime", "build", "service", "sandbox.js");
  const fixture = path.join(work, "tizentube-service.js");
  writeFileSync(fixture, tizenTubeService());
  const code = `
    const { runModuleService } = require(${JSON.stringify(sandbox)});
    const code = require("fs").readFileSync(${JSON.stringify(fixture)}, "utf8").replace(/8085/g, "0");
    const tizen = {
      systeminfo: { getCapability: () => "BENCH" },
      application: { getAppInfo: () => ({ packageId: "bench" }), launchAppControl() {} },
      ApplicationControl: function () {}, ApplicationControlData: function () {}
    };
    process.on("uncaughtException", () => {});
    const at = performance.now();
    const service = runModuleService(code, { dataDir: ${JSON.stringify(work)}, moduleDir: ${JSON.stringify(work)}, hosts: [], log: () => {}, tizen });
    console.log(JSON.stringify({ ms: performance.now() - at }));
    service.stop();
    process.exit(0);`;
  const runs = await repeat(
    () =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["-e", code], {
          stdio: ["ignore", "pipe", "ignore"]
        });
        let out = "";
        child.stdout.on("data", (chunk) => (out += chunk));
        child.on("exit", () => {
          const line = /\{"ms":([\d.]+)\}/.exec(out);
          if (line) resolve(Number(line[1]));
          else reject(new Error("the module service did not start: " + out));
        });
      })
  );
  put("module.serviceStartMs", median(runs), "ms");
}

// ---- the install pipeline ----

function tarGz(entries) {
  const blocks = [];
  for (const [name, data] of entries) {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
    header.write("00000000000\0", 136);
    header.fill(0x20, 148, 156);
    header.write("0", 156);
    header.write("ustar\u000000", 257);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

async function benchInstall() {
  // TizenTube's shape: its service (1.3 MB) and a user script, as an npm tarball.
  const service = tizenTubeService();
  const userScript = Buffer.from(
    Array.from({ length: 12000 }, (_, i) => "function f" + i + "(a){return a+" + i + ";}\n").join(
      ""
    )
  );
  const tarball = tarGz([
    [
      "package/package.json",
      Buffer.from(
        JSON.stringify({
          name: "bench-mods",
          version: "1.0.0",
          appName: "Bench Mods",
          packageType: "mods",
          websiteURL: "https://site.example/",
          main: "dist/userScript.js",
          serviceFile: "dist/service.js"
        })
      )
    ],
    ["package/dist/userScript.js", userScript],
    ["package/dist/service.js", service]
  ]);
  const entry = moduleEntry("bench-mods", "tizenbrew-mods", tarball, {
    hosts: ["site.example"],
    siteHosts: ["site.example"],
    debugStart: true
  });
  const artifactServer = http.createServer((req, res) => res.end(tarball));
  await new Promise((resolve) => artifactServer.listen(0, "127.0.0.1", resolve));
  const artifactUrl = "http://127.0.0.1:" + artifactServer.address().port + "/a.tgz";
  const fixtures = pkg("core", "test", "fixtures");
  const { password } = JSON.parse(readFileSync(path.join(fixtures, "identities.json"), "utf8"));
  const identity = {
    author: core.readPkcs12(readFileSync(path.join(fixtures, "author-forge.p12")), password),
    distributor: core.readPkcs12(
      readFileSync(path.join(fixtures, "distributor-forge.p12")),
      password
    )
  };
  const runtime = runtimeFiles(pkg("runtime", "dist"));
  const steps = ["download", "verify", "pack", "sign", "install"];
  let signed = null;
  let disk = 0;
  const flush = fs.fsyncSync;
  fs.fsyncSync = (fd) => {
    const from = performance.now();
    flush(fd);
    disk += performance.now() - from;
  };
  const runs = await repeat(async () => {
    disk = 0;
    const dir = mkdtempSync(path.join(work, "install-"));
    const catalog = {
      entry: () => entry,
      installable: () => entry,
      knownEntry: () => entry,
      usable: () => true,
      refuses: () => null,
      fresh: () => true,
      revoked: () => false,
      artifact: () =>
        get(artifactUrl).then((answer) => {
          require(pkg("core", "dist", "hash.js")).verifySha256(answer.body, entry.artifact.sha256);
          return answer.body;
        })
    };
    const installer = createInstaller({
      catalog,
      apps: createAppsStore(path.join(dir, "apps.json")),
      identity: () => identity,
      runtime: () => runtime,
      sdb: {
        packageCommand: async (command) => {
          signed = readFileSync(command.split(" ")[3]);
          return { ok: true, code: null, line: "", output: "", accepted: true };
        },
        sdbShell: async () => ""
      },
      isRunning: async () => false,
      appInfo: async () => null,
      stageDir: path.join(dir, "stage"),
      packagesDir: path.join(dir, "packages"),
      now: () => new Date(),
      sleep: async () => {},
      settleTries: 1
    });
    const queue = createQueue({ run: installer.run });
    const at = {};
    queue.onChange((event) => {
      at[event.step] ??= performance.now() - disk;
    });
    const result = await queue.enqueue({ kind: "install", entryId: entry.id, reason: "user" });
    if (!result.ok) throw new Error("the install failed: " + JSON.stringify(result));
    at.end = performance.now() - disk;
    rmSync(dir, { recursive: true, force: true });
    const spans = {};
    const order = [...steps, "end"];
    for (let i = 0; i < steps.length; i += 1) spans[steps[i]] = at[order[i + 1]] - at[steps[i]];
    spans.total = at.end - at.download;
    spans.disk = disk;
    return spans;
  });
  fs.fsyncSync = flush;
  artifactServer.close();
  for (const step of [...steps, "total", "disk"])
    put("install." + step + "Ms", median(runs.map((r) => r[step])), "ms");

  // The laptop's way in (tizenshelf install, the installer): the signed package over sdb's file
  // service to a fake sdbd that acknowledges each packet after 1 ms, a LAN's round trip.
  const sdbd = await fakeSdbd(1);
  const pushes = await repeat(async () => {
    const at = performance.now();
    await core.sdbPush(signed, "/home/owner/share/tmp/sdk_tools/bench.wgt", { port: sdbd.port });
    return performance.now() - at;
  });
  sdbd.close();
  put("install.sdbPushMs", median(pushes), "ms");
}

// sdbd's side of a push: CNXN, OPEN "sync:", then every WRTE acknowledged; the closing DONE
// answered OKAY. 64 KB packets, as a TV's sdbd offers.
function fakeSdbd(ackMs) {
  const code = (name) => Buffer.from(name).readUInt32LE(0);
  const [CNXN, OPEN, OKAY, WRTE, CLSE] = ["CNXN", "OPEN", "OKAY", "WRTE", "CLSE"].map(code);
  const packet = (cmd, arg0, arg1, data = Buffer.alloc(0)) => {
    const header = Buffer.alloc(24);
    header.writeUInt32LE(cmd, 0);
    header.writeUInt32LE(arg0, 4);
    header.writeUInt32LE(arg1, 8);
    header.writeUInt32LE(data.length, 12);
    header.writeUInt32LE(
      data.reduce((sum, byte) => (sum + byte) >>> 0, 0),
      16
    );
    header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
    return Buffer.concat([header, data]);
  };
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (data) => {
      pending = pending.length ? Buffer.concat([pending, data]) : data;
      while (pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (pending.length < 24 + length) break;
        const cmd = pending.readUInt32LE(0);
        const body = pending.subarray(24, 24 + length);
        pending = pending.subarray(24 + length);
        if (cmd === CNXN)
          socket.write(packet(CNXN, 0x01000000, 64 * 1024, Buffer.from("device::\0")));
        else if (cmd === OPEN) socket.write(packet(OKAY, 77, 1));
        else if (cmd === WRTE) {
          const done = length === 8 && body.toString("ascii", 0, 4) === "DONE";
          setTimeout(() => {
            socket.write(packet(OKAY, 77, 1));
            if (done) socket.write(packet(WRTE, 77, 1, Buffer.from("OKAY\0\0\0\0", "latin1")));
          }, ackMs);
        } else if (cmd === CLSE) socket.end(packet(CLSE, 77, 1));
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ port: server.address().port, close: () => server.close() })
    )
  );
}

// ---- sizes ----

function benchSize() {
  const size = (file) => readFileSync(file).length / 1024;
  put("size.pageJsKB", size(path.join(widgetDir, "page.js")), "KB");
  put(
    "size.pageJsGzipKB",
    zlib.gzipSync(readFileSync(path.join(widgetDir, "page.js"))).length / 1024,
    "KB"
  );
  put("size.pageCssKB", size(path.join(widgetDir, "page.css")), "KB");
  put("size.pageRtlCssKB", size(path.join(widgetDir, "page-rtl.css")), "KB");
  put("size.storeServiceKB", size(path.join(widgetDir, "service", "service.js")), "KB");
  put("size.appServiceKB", size(pkg("runtime", "dist", "service.js")), "KB");
  put("size.shimKB", size(pkg("runtime", "dist", "shim.js")), "KB");
}

// ---- run, report, compare ----

try {
  if (!existsSync(path.join(widgetDir, "page.js"))) throw new Error("build first: npm run build");
  if (only.includes("size")) benchSize();
  if (only.includes("service")) await benchService();
  if (only.includes("page") || only.includes("module")) {
    if (!emulator.findChromium())
      throw new Error("no Chromium: npx playwright-core install chromium");
    const browser = await launchBrowser();
    const here = await browserReference(browser);
    put("calibration.browserMs", here, "ref");
    CPU.steady = throttle(CPU.steady, here);
    CPU.startup = throttle(CPU.startup, here);
    try {
      if (only.includes("page")) await benchPage(browser);
      if (only.includes("module")) await benchModuleOpen(browser);
    } finally {
      await browser.close();
    }
  }
  if (only.includes("module")) {
    await benchAttach();
    await benchModuleService();
  }
  if (only.includes("install")) await benchInstall();
} finally {
  rmSync(work, { recursive: true, force: true });
}

const budgets = JSON.parse(readFileSync(path.join(root, "scripts", "bench-budgets.json"), "utf8"));
let over = 0;
const against =
  option("--against") && existsSync(option("--against"))
    ? JSON.parse(readFileSync(option("--against"), "utf8"))
    : {};
const change = (name, value) => {
  const before = against[name]?.value;
  if (!name.startsWith("size.") || typeof before !== "number") return "";
  const d = Math.round((value - before) * 100) / 100;
  return "  " + (d > 0 ? "+" : "") + String(d) + " against main";
};
for (const [name, { value, unit }] of Object.entries(results)) {
  const budget = budgets[name];
  const bad = !flag("--no-budgets") && budget !== undefined && !(value <= budget);
  if (bad) over += 1;
  console.log(
    (bad ? "OVER " : "     ") +
      name.padEnd(26) +
      String(value).padStart(9) +
      " " +
      unit.padEnd(3) +
      (budget === undefined ? "" : "  budget " + budget) +
      change(name, value)
  );
}
if (option("--json")) writeFileSync(option("--json"), JSON.stringify(results, null, 2) + "\n");
if (over > 0) {
  console.error(over + " over budget");
  process.exit(1);
}
