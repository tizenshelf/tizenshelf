// SPDX-License-Identifier: GPL-3.0-only
// The phone page in each state of test/fixtures/phone/states.json, served by a fake phone server,
// in the tv-harness's Chromium at two phone sizes, in every language, and checked: nothing wider
// than the screen, no word cut off without an ellipsis, no name squeezed under four letters by one,
// every control at least 44 px high. Each state answers GET state with its status (401: not paired, 500: the TV cannot be reached) or with
// the catalog and its apps and queue; "pair" is the answer to POST pair, "hash" a code the QR
// carried, "type" words typed into the search, "click" a selector pressed once the page shows.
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
  { width: 390, height: 844 },
  { width: 360, height: 640 }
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
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" }
});
const catalog = { entries: fixture.entries.map(entry) };

const dist = path.join(outDir, "dist");
await buildPhone(dist);
mkdirSync(outDir, { recursive: true });
let current = fixture.states[0];
const server = createServer((req, res) => {
  const name = req.url.replace(/^\/p\/x\//, "").split(/[?#]/)[0] || "index.html";
  const reply = (status, body, type = "application/json") => {
    res.writeHead(status, { "Content-Type": type });
    res.end(body);
  };
  if (name === "state") {
    if (current.status) return reply(current.status, "{}");
    return reply(
      200,
      JSON.stringify({
        apps: current.apps ?? [],
        queue: current.queue ?? [],
        catalog,
        backup: current.backup ?? false
      })
    );
  }
  if (name === "pair") return reply(current.pair ?? 200, "{}");
  if (name === "events") return reply(200, "", "text/event-stream");
  const types = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2" };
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
const base = "http://127.0.0.1:" + server.address().port + "/p/x/";

// What a render must not show; each failure names the element by its tag, class and first words.
const CHECKS = `(() => {
  const out = [];
  const name = (el) =>
    el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ").join(".") : "") +
    " \u201c" + (el.textContent || "").trim().slice(0, 30) + "\u201d";
  if (document.documentElement.scrollWidth > innerWidth)
    out.push("wider than the screen: " + document.documentElement.scrollWidth + " px");
  for (const el of document.querySelectorAll("#root *")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push("off the screen: " + name(el));
    const cs = getComputedStyle(el);
    const cut = cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
    if (cut && cs.textOverflow !== "ellipsis" && el.children.length === 0)
      out.push("words cut off: " + name(el));
    // an ellipsis may shorten a name, not take it: four letters' room at least
    if (cut && cs.textOverflow === "ellipsis" && el.clientWidth < 4 * parseFloat(cs.fontSize))
      out.push("squeezed to " + el.clientWidth + " px: " + name(el));
    if (el.matches("button, input, .row") && r.height < 44)
      out.push("smaller than a finger (" + Math.round(r.height) + " px): " + name(el));
  }
  return out;
})()`;
// the page is still: fonts in, no bones, no transition running
const STILL = `document.fonts.status === "loaded" &&
  !document.querySelector("[class^=sk-], .os-ld") &&
  document.getAnimations().every((a) => a.playState !== "running" || a.effect.getTiming().iterations === Infinity)`;

const browser = await chromium.launch({ headless: true });
const failures = [];
let renders = 0;
for (const size of SIZES)
  for (const locale of locales) {
    const context = await browser.newContext({
      viewport: size,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true
    });
    // the page takes its language from the browser's
    await context.addInitScript(
      "Object.defineProperty(navigator, 'language', { get: () => " + JSON.stringify(locale) + " })"
    );
    for (const state of fixture.states) {
      current = state;
      const page = await context.newPage();
      await page.goto(base + (state.hash ? "#" + state.hash : ""));
      await page.waitForLoadState("networkidle");
      if (state.type) await page.fill("input", state.type);
      if (state.click) await page.click(state.click);
      await page.waitForFunction(STILL);
      const id = state.name + "_" + locale + "_" + size.width;
      const found = await page.evaluate(CHECKS);
      found.forEach((f) => failures.push(id + ": " + f));
      if (allShots || found.length)
        await page.screenshot({ path: path.join(outDir, id + ".png"), fullPage: true });
      await page.close();
      renders += 1;
    }
    await context.close();
  }
await browser.close();
server.close();
failures.forEach((f) => console.log("FAIL " + f));
console.log(renders + " phone renders, " + failures.length + " failed; PNGs in " + outDir);
process.exit(failures.length ? 1 : 0);
