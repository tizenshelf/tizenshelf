// SPDX-License-Identifier: GPL-3.0-only
// The store as the page benchmarks see it: the page as shipped, served from a folder, and a store
// service with nine apps that answers the page's requests (the page's own address for it is sent
// here, see service-route.mjs). Used by frames.mjs and smooth.mjs.
//
// Pictures: an app's icon is <icons>/<id>.png and its first screenshot <pictures>/<id> (any
// picture), followed by up to two of the folder's other pictures, as an app page shows a strip
// of them, when those folders hold them; without them, letter tiles and no screenshots. They are
// served as the store serves them, by their hash under /icon/. With `link`, they are not kept yet
// when the page starts: the store's own icon cache (service/icons.ts) downloads them, three at a
// time with its retries, over a link of `link.mbit` Mbit/s and `link.rttMs` round trip, and the
// page hears of each kept one as on a TV (a catalog event, then it reads the state again).
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listenFree } from "./service-route.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

export const TOKEN = "tok";
/** The TV's own APIs the page asks for: the token file, the language. */
export const tizenApis = (lang = "en") =>
  "window.tizen = { filesystem: { resolve: function (p, ok, err) { if (/port-problem/.test(p)) return err(new Error('none'));" +
  " ok({ readAsText: function (cb) { cb('" +
  TOKEN +
  "\\n'); } }); } }, systeminfo: { getPropertyValue: function (p, ok) { ok({ language: '" +
  lang +
  "' }); } } };";

/**
 * Waits until `test` (an expression in the page) holds, asked over the DevTools protocol alone:
 * Playwright's own waits first put its selector script into the page, about 30 ms of script on
 * the page's thread under the throttle, inside the window that is measured.
 */
export async function waitFor(cdp, test, timeout = 60000) {
  const answer = await cdp.send("Runtime.evaluate", {
    awaitPromise: true,
    expression:
      "new Promise(function (ok, no) { var end = Date.now() + " +
      String(timeout) +
      "; (function again() { if (" +
      test +
      ") ok(); else if (Date.now() > end) no(new Error('not in time')); else setTimeout(again, 50); })(); })"
  });
  if (answer.exceptionDetails) throw new Error("waited " + String(timeout) + " ms for: " + test);
}

/** Counts the timers the page has set and that have not run yet (put into the page before it loads). */
export const TIMERS = `(function () {
  var set = window.setTimeout, clear = window.clearTimeout, left = {};
  window.__timersLeft = function () { return Object.keys(left).length; };
  window.setTimeout = function (run, ms) {
    var id = set(function () { delete left[id]; run(); }, ms);
    left[id] = true;
    return id;
  };
  window.clearTimeout = function (id) { delete left[id]; clear(id); };
})();`;

/**
 * Waits until the page is at rest: no timer left and nothing moving, for 30 frames in a row. All
 * that the page does by itself hangs on timers (the pictures it draws one by one, what Home gets
 * ready for the next screen), and the last of them leaves none. The frames cover a picture that is
 * on its way between two timers; a slow machine's frames are slower too. Needs TIMERS.
 */
export async function rest(cdp) {
  const answer = await cdp.send("Runtime.evaluate", {
    awaitPromise: true,
    expression: `new Promise(function (ok, no) {
      var end = Date.now() + 60000, still = 0;
      var moves = function (a) {
        return a.playState === "running" && a.effect.getComputedTiming().endTime < Infinity;
      };
      (function look() {
        still = window.__timersLeft() || document.getAnimations().some(moves) ? 0 : still + 1;
        if (still === 30) ok();
        else if (Date.now() > end) no(new Error("timers left: " + window.__timersLeft()));
        else requestAnimationFrame(look);
      })();
    })`
  });
  if (answer.exceptionDetails)
    throw new Error(
      "the page did not come to rest: " + answer.exceptionDetails.exception?.description
    );
}

const APPS = [
  ["tizentube", "TizenTube", "video", "reviewed", "YouTube on the TV without ads.", "reisxd"],
  ["jellyfin", "Jellyfin", "video", "verified", "Your own server's films and shows.", "Jellyfin"],
  ["moonlight", "Moonlight", "games", "reviewed", "Stream games from your PC.", "brightcraft"],
  ["twellie", "Twellie", "video", "reviewed", "Live streams, chat and clips.", "nkatchik"],
  ["nuvio", "Nuvio", "video", "reviewed", "Catalogs and add-ons in one app.", "NuvioMedia"],
  ["fake08", "FAKE-08", "games", "reviewed", "PICO-8 carts with a gamepad.", "Giovanni"],
  ["stremiok", "StremioK", "video", "community", "Stremio for older TVs.", "stremiok"],
  ["openiptv", "OpenIPTV", "video", "community", "Your IPTV playlists.", "openiptv"],
  ["freemytv", "FreeMyTV", "tools", "community", "Tools for your TV.", "freemytv"]
];

/**
 * Starts the service and the page's server. `dist` holds the built page; `more`: so many apps
 * beyond the nine. Returns the service's
 * port, the page's address, the state (frames.mjs changes its apps and queue), `installing(id)`
 * (an install played over the event stream; `installing("tizenshelf", "update")` the store's own
 * update; `control.refuse` refuses it), `turnTestingOn()` and `close()`.
 */
export async function startStore({ dist, iconDir, pictureDir, link, cacheDir, more = 0 }) {
  // the pictures by their hash, as the catalog pins them
  const origin = {};
  const pin = (file) => {
    const body = readFileSync(file);
    const sha256 = createHash("sha256").update(body).digest("hex");
    origin["https://art.example/" + sha256] = body;
    return { url: "https://art.example/" + sha256, sha256, size: body.length };
  };
  const others = (dir, id) =>
    readdirSync(dir)
      .sort()
      .filter((name) => name !== id)
      .slice(0, 2)
      .map((name) => path.join(dir, name));
  const extra = Array.from({ length: more }, (_, i) => {
    const [id, name, category, , ...rest] = APPS[i % APPS.length];
    return [id + "-" + i, name + " " + (i + 1), category, "community", ...rest];
  });
  const entries = APPS.concat(extra).map(([id, name, category, badge, summary, author]) => {
    const icon = iconDir ? path.join(iconDir, id.split("-")[0] + ".png") : "";
    const picture = pictureDir ? path.join(pictureDir, id) : "";
    return {
      id,
      name,
      summary,
      category,
      kind: "tizenbrew-app",
      source: {
        type: "github-release",
        repo: "frames/" + id,
        ownerId: 1,
        tag: "v1.2.0",
        asset: "x"
      },
      artifact: { url: "u", sha256: "s", size: 547840 },
      author: { name: author, confirmed: true },
      badge,
      privileges: ["http://tizen.org/privilege/internet"],
      hosts: ["api.github.com", "i.ytimg.com"],
      minTizen: "5.5",
      debugStart: false,
      rollout: { approvedBy: "human", mergedAt: "2026-12-01T10:00:00Z" },
      ...(icon && existsSync(icon) ? { icon: pin(icon) } : {}),
      ...(picture && existsSync(picture)
        ? { screenshots: [picture, ...others(pictureDir, id)].map(pin) }
        : {})
    };
  });
  // the store's own cache of them: kept from the start, or downloaded over the link
  const dir = cacheDir ?? path.join(dist, "..", "icon-cache");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { createIconCache } = require(path.join(root, "build", "service", "icons.js"));
  const arrived = {};
  // the page's drawings given to keep, and kept ones it read: [time, "keep" | "read", name]
  const made = [];
  let linkFree = 0;
  const fetchArt = (url) => {
    const body = origin[url] ?? null;
    if (!link) return Promise.resolve(body);
    // one link shared by every download: each waits for the ones before it to pass
    const now = Date.now();
    const start = Math.max(now + link.rttMs / 2, linkFree);
    linkFree = start + ((body ? body.length : 0) * 8) / (link.mbit * 1000);
    const done = linkFree + link.rttMs / 2;
    return new Promise((ok) =>
      setTimeout(() => {
        arrived[url] = Date.now();
        ok(body);
      }, done - now)
    );
  };
  const cache = createIconCache({ dir, fetch: fetchArt });
  let stream = null;
  const tell = () => {
    stream?.write('event: catalog\ndata: {"fetchedAt":"","stale":false}\n\n');
  };
  let synced = null;
  const sync = () => (synced ??= cache.sync(entries, tell).then(tell));
  if (!link) await sync();

  const state = {
    apps: [],
    queue: [],
    catalog: { entries, fetchedAt: "", expires: "2099-01-01T00:00:00Z", stale: false },
    settings: {
      quietStart: "02:00",
      quietEnd: "06:00",
      unreviewed: true,
      language: "en",
      firstRunDone: true
    },
    certificate: {
      validUntil: "2099-01-01T00:00:00Z",
      deviceIds: [],
      signsApps: true,
      present: true
    },
    health: { ok: true, problems: 0 },
    // the phone page is on, as on a TV: Search draws its code
    phone: { url: "http://tv.example:2792/", code: "482913", paired: 0 }
  };
  // An install as the service plays it: the queue steps over the event stream (each one also in
  // /state), then the app in place.
  const steps = [
    ["download", 20],
    ["download", 60],
    ["download", 100],
    ["verify"],
    ["sign"],
    ["install"],
    ["done"]
  ];
  const control = { refuse: false };
  // The store's own update: its steps, then the updater app would take over.
  const selfSteps = [
    ["download", 0],
    ["download", 100],
    ["verify"],
    ["sign"],
    ["install"],
    ["done"]
  ];
  // (`refuse`: the store's own update is refused after its download, as a TV that will not take it)
  const refused = [["download", 0], ["download", 100], ["failed"]];
  const installing = (entryId, kind = "install") => {
    // (in the queue at once, as the service has it)
    state.queue = [{ entryId, kind, reason: "user", state: "running" }];
    (kind === "install" ? steps : control.refuse ? refused : selfSteps).forEach(
      ([step, percent], i) =>
        setTimeout(
          () => {
            const done = step === "done" || step === "failed";
            state.queue = done
              ? []
              : [{ entryId, kind, reason: "user", state: "running", step, percent }];
            if (done && kind === "install")
              state.apps = [
                ...state.apps.filter((a) => a.entryId !== entryId),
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
            const data = { entryId, kind, step, percent };
            if (step === "failed") data.code = "INSTALL_REFUSED_CERT";
            stream?.write("event: queue\ndata: " + JSON.stringify(data) + "\n\n");
          },
          300 + i * 300
        )
    );
  };
  // Testing turned on: 79 apps wait, four of them new, with the catalog's icons as their pictures
  const icons = entries.filter((e) => e.icon).map((e) => e.icon.sha256);
  const waiting = Array.from({ length: 79 }, (_, i) => ({
    pull: 400 - i,
    title: "feat(catalog): add app-" + i,
    author: "maker",
    opened: new Date(Date.now() - (i < 4 ? 1 : 20 + i) * 86400000).toISOString(),
    draft: false,
    commit: "c" + i,
    change: "new",
    card: {
      findings: i % 3,
      kinds: i % 3 ? { loopback: 1, eval: 1 } : {},
      clamav: "clean",
      osv: "clean",
      yara: "no new match",
      emulator: "clean",
      emulatorKinds: {},
      virustotal: { malicious: 0, suspicious: 0 },
      reasons: []
    },
    app: {
      id: "waiting-" + i,
      name: "Waiting app " + (i + 1),
      summary: "What this app does, in one sentence of a usual length.",
      author: "maker",
      category: "video",
      kind: "wgt",
      version: "1.0.0",
      size: 547840,
      minTizen: "3.0"
    },
    picture: icons.length ? icons[i % icons.length] : null,
    blocked: null,
    entryId: "try_" + (400 - i)
  }));
  const day = new Date().toISOString();
  const testing = {
    on: true,
    list: { state: "ok", made: day, checked: day, left: 0 },
    rows: waiting,
    pictures: icons,
    apps: [],
    computer: { open: false, ended: false, ask: null, known: [] },
    log: []
  };
  const turnTestingOn = () => {
    state.settings.testing = true;
    tell();
  };
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "X-TizenShelf-Token, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  };
  const service = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    // as service/api.ts serves a kept picture
    const icon = /^\/icon\/([0-9a-f]{64}(?:\.[a-z0-9-]{1,24}\.(?:png|jpg))?)$/.exec(url.pathname);
    if (icon && req.method === "POST") {
      // a drawing the page made, kept for the next start
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const ok = cache.keepMade(icon[1], Buffer.concat(chunks));
        made.push([Date.now(), "keep", icon[1]]);
        res.writeHead(ok ? 200 : 400, { ...cors, "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok }));
      });
      return;
    }
    if (icon) {
      const data = cache.read(icon[1]);
      if (icon[1].length > 64) made.push([Date.now(), "read", icon[1]]);
      if (!data) return res.writeHead(404, cors).end();
      res.writeHead(200, {
        ...cors,
        "Content-Type": data[0] === 0xff ? "image/jpeg" : "image/png",
        "Cache-Control": "max-age=31536000, immutable"
      });
      return res.end(data);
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
    if (url.pathname === "/state") {
      // the first read starts the downloads, as a catalog refresh at the store's start does
      void sync();
      return json({
        ...state,
        icons: cache.kept(entries),
        screenshots: cache.screenshots(entries),
        made: cache.made()
      });
    }
    if (url.pathname === "/health") return json([]);
    if (url.pathname === "/testing") return json(testing);
    if (url.pathname.startsWith("/testing/")) return json({});
    if (url.pathname === "/qr") {
      // the service's own encoder, as verify-screens.mjs answers it: without it the page shows a
      // failure notice over every screen it measures
      const { qrPath } = require("../build/service/qr.js");
      let body = "";
      req.on("data", (c) => (body += c));
      return void req.on("end", () => json(qrPath(JSON.parse(body).text)));
    }
    if (url.pathname === "/events") {
      res.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
      stream = res;
      return void res.write(": open\n\n");
    }
    if (/^\/(install|update|asked)$/.test(url.pathname) && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        json({});
        if (url.pathname !== "/asked") installing(JSON.parse(body).entryId, url.pathname.slice(1));
      });
      return;
    }
    res.writeHead(404, cors).end();
  });
  const servicePort = await listenFree(service);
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
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(name)] ?? "application/octet-stream"
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((ok) => pages.listen(0, "127.0.0.1", ok));
  return {
    servicePort,
    base: "http://127.0.0.1:" + String(pages.address().port),
    state,
    entries,
    installing,
    turnTestingOn,
    control,
    /** When each picture finished downloading (Date.now()), by its address. */
    arrived,
    made,
    close: () => {
      stream?.end();
      service.close();
      pages.close();
    }
  };
}
