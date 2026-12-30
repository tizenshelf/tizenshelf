// SPDX-License-Identifier: GPL-3.0-only
// The phone page in each state of test/fixtures/phone/states.json, served by a fake phone server,
// in the tv-harness's Chromium on a phone and on the smallest one with text at 200 %, in every
// language, and checked: nothing wider than the screen, no word cut off without an ellipsis, no name
// squeezed under four letters by one, every control at least 44 px high. Each state answers GET
// state with its status (401: not paired, 404: disconnected, 429: too many codes, 500: the TV does
// not answer) or with the catalog and its apps, queue, failures and TV; "pair" is the answer to POST
// pair, "path" an address other than the state's own, "hash" a code the QR carried, "click" the
// selectors pressed one after the other once the page shows, "type" words typed into the search
// after that, "away" how the TV goes ("lost" or "closed") once the page has its apps.
// verify-screens.mjs runs it after the TV screens.
//
//   node packages/store/scripts/phone-shots.mjs [out-dir] [--locales en,it,ar-sa] [--shots all]
//
// Writes <state>_<locale>_<width>.png to out-dir (default <tmp>/tizenshelf-phone, never inside the
// repo) for the renders that fail, or for all with --shots all. Exits 1 when a check fails.
// Needs `npm run build` and the tv-harness checkout (TV_HARNESS, default: next to the repo's parent).
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPhone } from "./build-phone.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.join(root, "..", "..");
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const outDir = path.resolve(positional[0] ?? path.join(tmpdir(), "tizenshelf-phone"));
const { LANGUAGES } = createRequire(import.meta.url)(
  path.join(root, "build", "page", "lang", "index.js")
);
const locales = option("--locales", LANGUAGES.map((l) => l.code).join(",")).split(",");
const allShots = option("--shots", "fail") === "all";
const SIZES = [
  { width: 360, height: 640, text: 1 },
  { width: 320, height: 568, text: 2 }
];
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const { chromium } = createRequire(path.join(harness, "package.json"))("playwright-core");

const fixture = JSON.parse(
  readFileSync(path.join(root, "test", "fixtures", "phone", "states.json"), "utf8")
);
const entry = (e) => ({
  id: e.id,
  name: e.name,
  summary: "Summary of " + e.name + " for the phone screens",
  description: e.description,
  category: e.category,
  kind: e.kind ?? "tizenbrew-app",
  source: {
    type: "github-release",
    repo: "sample/" + e.id,
    ownerId: 1,
    tag: e.tag ?? "v1.2.0",
    asset: "x"
  },
  artifact: { url: "u", sha256: "s", size: 2516582 },
  author: { name: "Sample author", confirmed: true },
  badge: e.badge,
  privileges: ["http://tizen.org/privilege/internet"],
  hosts: e.hosts ?? ["example.com"],
  requires: e.requires,
  effects: e.effects,
  minTizen: e.refuse?.tizen ?? "3.0",
  refuse: e.refuse,
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" }
});
const catalog = { entries: fixture.entries.map(entry) };

const dist = path.join(outDir, "dist");
await buildPhone(dist);
mkdirSync(outDir, { recursive: true });
const server = createServer((req, res) => {
  // each state has an address of its own, so that several languages are drawn side by side
  const [, first, at, file] = req.url.split(/[?#]/)[0].split("/");
  const current = fixture.states[at] ?? {};
  const name = (first === "p" ? file : at) || "index.html";
  const reply = (status, body, type = "application/json") => {
    res.writeHead(status, { "Content-Type": type });
    res.end(body);
  };
  if (name === "state") {
    if (current.status) return reply(current.status, '{"seconds":48}');
    return reply(
      200,
      JSON.stringify({
        apps: current.apps ?? [],
        queue: current.queue ?? [],
        failures: current.failures ?? {},
        icons: {},
        screenshots: {},
        mine: current.mine ?? [],
        tv: { name: "Samsung QN90C" },
        catalog
      })
    );
  }
  if (name === "pair") return reply(current.pair ?? 200, "{}");
  if (name === "events") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const beat = setInterval(() => res.write("event: alive\ndata: \n\n"), 1000);
    req.on("close", () => clearInterval(beat));
    res.write("event: alive\ndata: \n\n");
    if (current.away === "closed") res.end("event: closed\ndata: \n\n");
    return undefined;
  }
  if (name === "phone.js") {
    res.setHeader("Content-Encoding", "gzip");
    return reply(200, readFileSync(path.join(dist, "phone.js.gz")), "text/javascript");
  }
  const types = { html: "text/html", css: "text/css", woff2: "font/woff2" };
  try {
    return reply(
      200,
      readFileSync(path.join(dist, path.basename(name))),
      types[name.split(".").pop()]
    );
  } catch {
    return reply(404, "");
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = "http://127.0.0.1:" + server.address().port;

// What a render must not show; each failure names the element by its tag, class and first words.
const CHECKS = `(() => {
  const out = [];
  const name = (el) =>
    el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ").join(".") : "") +
    " \u201c" + (el.textContent || "").trim().slice(0, 30) + "\u201d";
  if (document.documentElement.scrollWidth > innerWidth)
    out.push("wider than the screen: " + document.documentElement.scrollWidth + " px");
  // a browser moves its address bar, and the page's height, with the document or what looks like it
  const layers = document.querySelectorAll(".v");
  if (layers.length && document.documentElement.scrollHeight > innerHeight)
    out.push("the document scrolls, not the layer in it");
  for (const el of layers)
    if (el.getBoundingClientRect().height >= innerHeight) out.push("fills the window: " + name(el));
  for (const el of document.querySelectorAll("#root *")) {
    // (the picture, the bar's fill and the row of screenshots go past their edges by design)
    if (el.closest(".big, .sh, .til, .ln, .go > i, [inert]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || !el.checkVisibility({ opacityProperty: true })) continue;
    if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push("off the screen: " + name(el));
    const cs = getComputedStyle(el);
    const cut = cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
    // (what is typed into a field scrolls in it)
    if (cut && cs.textOverflow !== "ellipsis" && el.children.length === 0 && !el.matches("input"))
      out.push("words cut off: " + name(el));
    // an ellipsis may shorten a name, not take it: four letters' room at least
    if (cut && cs.textOverflow === "ellipsis" && el.clientWidth < 4 * parseFloat(cs.fontSize))
      out.push("squeezed to " + el.clientWidth + " px: " + name(el));
    if (el.matches("button, input") && r.height < 44)
      out.push("smaller than a finger (" + Math.round(r.height) + " px): " + name(el));
  }
  return out;
})()`;
// the page is still: fonts in, something shown, nothing moving but the endless line
const STILL = `document.fonts.status === "loaded" && document.querySelector("#root h1, #root .ap") &&
  document.getAnimations().every((a) => a.playState !== "running" || a.effect.getTiming().iterations === Infinity)`;

const browser = await chromium.launch({ headless: true });
const failures = [];
let renders = 0;
async function draw(size, locale) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    reducedMotion: "reduce",
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true
  });
  // the page takes its language from the browser's
  await context.addInitScript(
    "Object.defineProperty(navigator, 'language', { get: () => " + JSON.stringify(locale) + " })"
  );
  for (const [at, state] of fixture.states.entries()) {
    const page = await context.newPage();
    if (state.away) {
      let asked = 0;
      await page.route("**/state", (route) => (asked++ ? route.abort() : route.continue()));
    }
    await page.goto(
      origin + (state.path ?? "/p/" + at + "/") + (state.hash ? "#" + state.hash : "")
    );
    await page.evaluate(`document.documentElement.style.fontSize = "${16 * size.text}px"`);
    await page.waitForFunction(STILL);
    for (const selector of state.click ?? []) {
      await page.click(selector);
      await page.waitForFunction(STILL);
    }
    if (state.type) await page.fill("input", state.type);
    if (state.away) await page.waitForSelector(".aw", { state: "attached" });
    await page.waitForFunction(STILL);
    const id = state.name + "_" + locale + "_" + size.width;
    const found = await page.evaluate(CHECKS);
    found.forEach((f) => failures.push(id + ": " + f));
    if (allShots || found.length) await page.screenshot({ path: path.join(outDir, id + ".png") });
    await page.close();
    renders += 1;
  }
  await context.close();
}
const todo = SIZES.flatMap((size) => locales.map((locale) => [size, locale]));
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let next = todo.shift(); next; next = todo.shift()) await draw(...next);
  })
);
await browser.close();
server.close();
failures.forEach((f) => console.log("FAIL " + f));
console.log(renders + " phone renders, " + failures.length + " failed; PNGs in " + outDir);
process.exit(failures.length ? 1 : 0);
