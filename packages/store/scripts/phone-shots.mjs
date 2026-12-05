// SPDX-License-Identifier: GPL-3.0-only
// Screenshots of the phone page in each state of test/fixtures/phone/states.json, served by a fake
// phone server, in the tv-harness's Chromium at a phone's size. Each state answers GET state with
// its status (401: not paired, 500: the TV cannot be reached) or with the catalog and its apps and
// queue; "pair" is the answer to POST pair, "hash" a code the QR carried, "click" a selector pressed
// once the page shows (an app's page).
//
//   node packages/store/scripts/phone-shots.mjs [out-dir] [--locales en,it,ar-sa]
//
// Writes <state>_<locale>.png to out-dir (default <tmp>/tizenshelf-phone), never inside the repo.
// Needs the tv-harness checkout (TV_HARNESS, default: next to the repo's parent folder).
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
const locales = option("--locales", "en,it,ar-sa").split(",");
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

const browser = await chromium.launch({ headless: true });
let shots = 0;
for (const locale of locales) {
  const context = await browser.newContext({
    locale,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true
  });
  for (const state of fixture.states) {
    current = state;
    const page = await context.newPage();
    await page.goto(base + (state.hash ? "#" + state.hash : ""));
    await page.waitForLoadState("networkidle");
    if (state.click) await page.click(state.click);
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(outDir, state.name + "_" + locale + ".png"),
      fullPage: true
    });
    await page.close();
    shots += 1;
  }
  await context.close();
}
await browser.close();
server.close();
console.log(shots + " phone screenshots in " + outDir);
