// SPDX-License-Identifier: GPL-3.0-only
// The website's product pictures (site/assets/product/), drawn from the real store and installer:
// the layers of the store's Home that the opening moves, two close-ups of the store, the installer
// beside the TV, and Home and the row of all apps for the READMEs. Run it after npm run build when
// one of those screens has changed.
//
//   node docs/screens/product.mjs           draw and write them all
//   node docs/screens/product.mjs --check   exit 1 while the site still shows stand-ins
//
// The apps are those of showcase.json, their icons those that pictures.mjs downloaded; the phone's
// screens are the Android installer's recorded ones (SiteScreenshotTest). A layer of the TV's screen
// is transparent where the store shows what is behind it; its place on the screen is in
// site-docs/src/lib/film.mjs. pages.yml runs --check, so stand-ins are never published.
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const out = path.join(repo, "site/assets/product");
const provenance = path.join(repo, "site/assets/screens/PROVENANCE.md");
const STAND_INS = "**Stand-ins: the product pictures are sketches, not renders.**";
/** The apps that the opening goes along: the first two of the store's shelf. */
const SHELF = ["nuvio", "tizentube"];

const text = readFileSync(provenance, "utf8");
if (process.argv.includes("--check")) {
  if (text.includes(STAND_INS)) {
    console.error(
      "The site still shows stand-ins for the store and the installer (site/assets/product/).\n" +
        "Replace them with renders: npm run build && node docs/screens/product.mjs"
    );
    process.exitCode = 1;
  }
} else {
  await draw();
}

async function draw() {
  // the site's own copy: Astro brings it, so the picture tool is not a second one
  const sharp = createRequire(path.join(repo, "site-docs/package.json"))("sharp");
  const { chromium } = createRequire(path.join(repo, "packages/tizen-emulator/package.json"))(
    "playwright-core"
  );
  const pictures = {};
  const browser = await chromium.launch();
  try {
    Object.assign(
      pictures,
      await store(browser),
      await tv(browser),
      await computer(browser),
      phone()
    );
  } finally {
    await browser.close();
  }
  mkdirSync(out, { recursive: true });
  for (const [name, [png, width, quality]] of Object.entries(pictures)) {
    const webp = sharp(png).resize(width).webp({ quality, alphaQuality: 90, effort: 6 });
    writeFileSync(path.join(out, name + ".webp"), await webp.toBuffer());
  }
  writeFileSync(provenance, text.replace(STAND_INS + "\n\n", ""));
  console.log(`${String(Object.keys(pictures).length)} pictures written`);
}

/** Only what `selector` names is drawn, on nothing. */
function only(selector) {
  return (
    `html,body{background:transparent!important}body *{visibility:hidden!important}` +
    `${selector},${selector} *{visibility:visible!important}`
  );
}

/** The store's page with the showcase's apps, two of them installed. Returns name: [png, width, quality]. */
async function store(browser) {
  const scripts = "../../packages/store/scripts/";
  const { buildPage } = await import(scripts + "build-page.mjs");
  const { TOKEN, tizenApis } = await import(scripts + "bench-store.mjs");
  const { listenFree, routeService } = await import(scripts + "service-route.mjs");
  const state = storeState();
  const dist = mkdtempSync(path.join(os.tmpdir(), "product-"));
  await buildPage(dist);

  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "X-TizenShelf-Token, Content-Type"
  };
  const service = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    req.resume();
    const send = (type, body) => res.writeHead(200, { ...cors, "Content-Type": type }).end(body);
    const json = (body) => send("application/json", JSON.stringify(body));
    const icon = /^\/icon\/([0-9a-f]{64})$/.exec(url.pathname)?.[1];
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    if (req.method === "POST") return void json({ ok: true });
    if (icon && Object.values(state.icons).includes(icon))
      return void send(
        "image/png",
        readFileSync(path.join(repo, "node_modules/.cache/tizenshelf/icons", icon))
      );
    if (url.pathname === "/whoami") {
      const nonce = url.searchParams.get("nonce") ?? "";
      return void json({ proof: createHmac("sha256", TOKEN).update(nonce).digest("hex") });
    }
    if (url.pathname === "/state") return void json(state);
    if (url.pathname === "/health") return void json([]);
    if (url.pathname === "/events")
      return void res
        .writeHead(200, { ...cors, "Content-Type": "text/event-stream" })
        .write(": open\n\n");
    // the page itself, from here too: a browser lets only a local page ask a local service
    const file = path.join(dist, path.basename(url.pathname));
    const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
    if (url.pathname !== "/" && existsSync(file))
      return void send(type[path.extname(file)] ?? "font/woff2", readFileSync(file));
    res.writeHead(404, cors).end();
  });
  const port = await listenFree(service);
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    timezoneId: "UTC",
    locale: "en-US"
  });
  await routeService(context, port);
  await context.addInitScript(tizenApis());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-12-22T20:00:00Z"));
  const press = async (...keys) => {
    for (const key of keys) {
      await page.keyboard.press(key);
      await page.waitForTimeout(1000); // the move, then the words and the light of the new app
    }
  };
  const at = async (id) => {
    const now = await page.evaluate(() => document.querySelector(".f")?.id);
    if (now !== "f-" + id) throw new Error(`the focus is on ${String(now)}, not on ${id}`);
  };
  const shoot = async (style, [x, y, width, height]) => {
    const added = await page.addStyleTag({
      content: "*{transition:none!important}.os-btn:before{visibility:inherit!important}" + style
    });
    const png = await page.screenshot({ omitBackground: true, clip: { x, y, width, height } });
    await added.evaluate((el) => el.remove());
    return png;
  };
  const pictures = {};
  const WORDS = [84, 220, 1020, 236];
  const STATUS = [84, 552, 700, 48];
  const BUTTONS = [72, 448, 520, 116];
  const app = async (id) => {
    pictures["words-" + id] = [await shoot(only(".hm-tx"), WORDS), 850, 86];
    pictures["st-" + id] = [await shoot(only(".hm-st"), STATUS), 583, 86];
    pictures["tile-" + id] = [await shoot(only(".room-s"), [1424, 156, 400, 400]), 400, 84];
  };
  try {
    await page.goto(`http://127.0.0.1:${String(port)}/index.html`);
    await page.waitForSelector("#f-home-primary.f", { timeout: 20000 });
    await page.waitForTimeout(3000); // the shelf's art is drawn while nothing happens
    // the bar, the row and the next one's cards (at rest the store covers that one's heading)
    const still =
      "html,body,.os-frame{background:transparent!important}.room,.room *,.hm-tx,.hm-tx *,.hm-st," +
      ".hm-st *,.os-acts,.os-acts *,.hm-sh-c,.hm-all h4{visibility:hidden!important}";
    pictures.home = [await page.screenshot(), 1600, 82];
    pictures.apps = [await row(page, state.catalog.entries), 1600, 84];
    pictures.base = [await shoot(still, [0, 0, 1920, 1080]), 1600, 84];
    pictures["btn-install"] = [await shoot(only(".os-acts"), BUTTONS), 433, 86];
    await press("ArrowDown");
    await at("home-card-" + SHELF[0]);
    pictures["btn-rest"] = [await shoot(only(".os-acts"), BUTTONS), 433, 86];
    await app(SHELF[0]);
    for (const id of SHELF.slice(1)) {
      await press("ArrowRight");
      await at("home-card-" + id);
      await app(id);
    }
    await press("ArrowLeft", "Enter");
    await at("app-primary");
    pictures["close-app"] = [await shoot("", [60, 150, 1180, 540]), 1180, 82];
    await press("Escape", "ArrowUp", "ArrowUp", "ArrowRight", "Enter", "ArrowUp");
    pictures["close-updates"] = [await shoot("", [72, 366, 600, 285]), 960, 82];
  } finally {
    await context.close();
    service.closeAllConnections();
    service.close();
    rmSync(dist, { recursive: true, force: true });
  }
  return pictures;
}

/** Every app's card in one row, the reviewed ones, then the newest: for the catalog's README. */
async function row(page, entries) {
  const cards = await page.evaluate(() =>
    Array.from(document.querySelectorAll("[id^=f-home-all-]"), (card) => {
      const art = card.querySelector(".os-art.on"); // a canvas, or a picture of one drawn before
      const copy = Object.assign(document.createElement("canvas"), { width: 278, height: 278 });
      copy.getContext("2d").drawImage(art, 0, 0, 278, 278);
      return [card.id.replace("f-home-all-", ""), copy.toDataURL()];
    })
  );
  const order = (id) => {
    const app = entries.find((entry) => entry.id === id);
    return (app.badge === "reviewed" ? "1 " : "0 ") + app.released;
  };
  cards.sort(([a], [b]) => (order(a) < order(b) ? 1 : -1));
  const size = Math.floor((1440 + 28) / cards.length) - 28;
  const images = cards.map(
    ([, card]) => `<img src="${card}" width="${String(size)}" style="border-radius:9%">`
  );
  const sheet = await page.context().newPage();
  await sheet.setContent(
    `<body style="margin:0;width:1600px;height:440px;display:flex;gap:28px;align-items:center;` +
      `justify-content:center;background:radial-gradient(900px 420px at 100% 0,` +
      `rgb(81 90 208/.55),transparent),#0d0c0b">${images.join("")}`
  );
  return sheet.screenshot({ clip: { x: 0, y: 0, width: 1600, height: 440 } });
}

/** The showcase as a TV has it: the catalog by name, Moonlight updated last night, Jellyfin. */
function storeState() {
  const { state } = JSON.parse(readFileSync(path.join(repo, "docs/screens/showcase.json"), "utf8"));
  const app = (id) => state.apps.find((one) => one.entryId === id);
  const moonlight = {
    ...app("moonlight"),
    policy: "auto",
    installedAt: "2026-12-22T03:12:00",
    previous: { version: "", counter: 2, sha256: "", expires: "2026-12-29T03:12:00Z" }
  };
  state.catalog.entries.sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    ...state,
    apps: [moonlight, app("jellyfin")],
    queue: [],
    failures: {},
    screenshots: {},
    made: [],
    health: { ok: true, problems: 0 },
    settings: { ...state.settings, language: "en", firstRunDone: true, phoneInvited: true }
  };
}

/** The website's own drawing of the TV (tv.html), and the two parts of it that a page shows near. */
async function tv(browser) {
  const page = await browser.newPage({
    viewport: { width: 698, height: 566 },
    deviceScaleFactor: 2
  });
  await page.goto(pathToFileURL(path.join(repo, "docs/screens/tv.html")).href);
  const shot = async (scene, clip) => {
    await page.evaluate((name) => {
      document.body.dataset.scene = name;
      return document.fonts.ready;
    }, scene);
    return page.screenshot({ omitBackground: true, clip });
  };
  const pictures = {};
  for (const scene of ["before", "check", "installing", "after"])
    pictures["tv-" + scene] = [await shot(scene), 1396, 84];
  await page.addStyleTag({ content: "#window, #screen { background: none !important }" });
  const dialog = { x: 21, y: 53, width: 656, height: 460 };
  pictures["tv-dialog"] = [await shot("check", dialog), 1312, 86];
  await page.addStyleTag({
    content: "#screen > :not(#tizenshelf, #tizenshelf + b) { display: none }"
  });
  const tile = { x: 182, y: 330, width: 172, height: 206 };
  pictures["tv-tile"] = [await shot("after", tile), 344, 86];
  await page.close();
  return pictures;
}

/** The installer's page on a computer while it waits for the TV. */
async function computer(browser) {
  const build = path.join(repo, "packages/installer/build");
  const ui = require(path.join(build, "ui/page.js"));
  const { initialState } = require(path.join(build, "engine/types.js"));
  const found = {
    ip: "192.0.2.24",
    name: "Living room",
    model: "QE55QN90C",
    developerMode: false,
    developerIp: ""
  };
  const state = {
    ...initialState(),
    step: "developer-mode",
    tv: found,
    tvs: [found],
    hostIp: "192.0.2.18",
    remote: "sent",
    remoteFor: "type"
  };
  const extras = { update: null, lang: "en", quits: true };
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: "dark"
  });
  await context.route("http://installer.test/*", (route) => {
    const name = path.basename(new URL(route.request().url()).pathname);
    const [contentType, body] =
      {
        "style.css": ["text/css", ui.stylesheet()],
        "app.js": ["text/javascript", ui.CLIENT_SCRIPT],
        view: ["text/html", ui.renderView(state, extras)]
      }[name] ?? (name ? ["text/plain", ""] : ["text/html", ui.renderPage(state, extras)]);
    return route.fulfill({ contentType, body });
  });
  const page = await context.newPage();
  await page.goto("http://installer.test/");
  await page.waitForTimeout(1500); // the drawing comes to rest
  const picture = await page.screenshot();
  await context.close();
  return { "pc-check": [picture, 1480, 84] };
}

/** The installer on a phone, dark and light. */
function phone() {
  const shots = path.join(repo, "packages/installer-android/android-src/screenshots");
  const steps = { find: "find-one", check: "dev-typed", install: "sending", done: "done" };
  return Object.fromEntries(
    Object.entries(steps).flatMap(([name, shot]) =>
      ["dark", "light"].map((theme) => [
        `ph-${name}${theme === "light" ? "-light" : ""}`,
        [path.join(shots, `site-${shot}-android15-${theme}-1.0x.png`), 540, 80]
      ])
    )
  );
}
