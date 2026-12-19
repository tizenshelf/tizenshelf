// SPDX-License-Identifier: GPL-3.0-only
// Packed apps on the tv-harness, held to the TV's rules (privileges, a service's reply 2 s after a
// request that starts it, services that run until they end):
//   - a site modification opened cold shows its website with the mod, and keeps the update its
//     service names for its next opening;
//   - a catalog widget's notice service is gone after 30 s in which nobody asked it anything.
// Both apps run at once, each with a profile of its own in a temporary folder; about 45 s.
//
//   node packages/runtime/scripts/harness-check.mjs   (needs a build, and TV_HARNESS: the
//                                                      tv-harness checkout, ../tv-harness by default)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
const runtime = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.join(runtime, "..", "..");
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const core = require(path.join(repo, "packages", "core", "dist", "index.js"));
const { runtimeFiles } = require(path.join(runtime, "dist", "files.js"));
const { sessionFile } = await import(pathToFileURL(path.join(harness, "src", "run.mjs")).href);

const NEWER = "9.9.9";
// The notice service ends 30 s after it was last asked; the harness may take a moment more to see.
const QUIET_MS = 30000;
const SLACK_MS = 10000;
const work = mkdtempSync(path.join(tmpdir(), "tizenshelf-harness-"));

function entry(id, kind, extra) {
  return core.validateEntry({
    id,
    name: id,
    summary: "An app of the harness check.",
    category: "tools",
    kind,
    source: { type: "npm", package: id, version: "1.0.0", maintainers: ["a"] },
    artifact: { url: "https://example.invalid/" + id, sha256: "0".repeat(64), size: 1 },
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

// The website of the site modification.
const site = createServer((request, response) => {
  response.setHeader("Content-Type", request.url === "/robots.txt" ? "text/plain" : "text/html");
  response.end(request.url === "/robots.txt" ? "" : "<!doctype html><p>The site</p>");
});
await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
const SITE = `http://127.0.0.1:${site.address().port}/`;

const files = (list) => new Map(list.map(([name, text]) => [name, Buffer.from(text)]));
const mods = core.packModule({
  entry: entry("check-mods", "tizenbrew-mods", {
    debugStart: true
  }),
  files: files([
    [
      "package.json",
      JSON.stringify({
        name: "check-mods",
        version: "1.0.0",
        appName: "Check",
        packageType: "mods",
        websiteURL: SITE,
        main: "main.js"
      })
    ],
    ["main.js", "window.mod = 1;"]
  ]),
  counter: 1,
  runtime: runtimeFiles(path.join(runtime, "dist"))
});
const widget = core.repackWgt({
  entry: entry("check-widget", "wgt", {}),
  files: files([
    [
      "config.xml",
      '<?xml version="1.0" encoding="UTF-8"?>\n<widget xmlns="http://www.w3.org/ns/widgets" ' +
        'xmlns:tizen="http://tizen.org/ns/widgets" id="https://example.invalid/Widget0001" ' +
        'version="1.0.0">\n  <tizen:application id="Widget0001.App" package="Widget0001" ' +
        'required_version="2.3"/>\n  <content src="index.html"/>\n  <name>Widget</name>\n</widget>\n'
    ],
    ["index.html", "<!doctype html><html><head></head><body>widget</body></html>"]
  ]),
  counter: 1,
  runtime: runtimeFiles(path.join(runtime, "dist"))
});

/** Writes the packed app out, gives it a profile with the store's notice of NEWER, and runs it. */
async function open(name, packed) {
  const dir = path.join(work, name, "app");
  packed.forEach((data, file) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), data);
  });
  const config = readFileSync(path.join(dir, "config.xml"), "utf8");
  const packageId = /package="([^"]+)"/.exec(config)[1];
  const home = path.join(work, name, "profiles");
  const profile = path.join(home, name);
  mkdirSync(path.join(profile, "owner", "share", "tizenshelf"), { recursive: true });
  writeFileSync(
    path.join(profile, "profile.json"),
    JSON.stringify({ extends: "tizen-9", installed: ["TizenShelf.App"] })
  );
  writeFileSync(
    path.join(profile, "owner", "share", "tizenshelf", "updates.json"),
    JSON.stringify({
      apps: { [packageId]: { version: NEWER } },
      checkedAt: Date.now(),
      language: "en"
    })
  );
  const instance = name + "-" + process.pid;
  const lines = [];
  // At full speed: the times checked here are the TV's reply times, which the harness keeps.
  const child = spawn(
    process.execPath,
    [
      path.join(harness, "bin", "tv-harness.mjs"),
      "run",
      "--app",
      dir,
      "--profile",
      name,
      "--headless",
      "--full-speed",
      "--port",
      "0",
      "--cdp-port",
      "0",
      "--instance",
      instance
    ],
    { env: { ...process.env, TV_HARNESS_HOME: home }, stdio: ["ignore", "pipe", "pipe"] }
  );
  const seen = (chunk) =>
    String(chunk)
      .split("\n")
      .filter(Boolean)
      .forEach((l) => lines.push(l));
  child.stdout.on("data", seen);
  child.stderr.on("data", seen);
  await until(() => lines.some((line) => / on .* at http/.test(line)), 30000, name + " to open");
  const { origin, cdp } = JSON.parse(readFileSync(sessionFile(instance), "utf8"));
  const running = async () => {
    const answer = await fetch(origin + "/__harness/services", { method: "POST" });
    return (await answer.json()).running;
  };
  // The app's page wherever it went: a site modification leaves the harness's address.
  const evaluate = async (code) => {
    const browser = await chromium.connectOverCDP(cdp);
    try {
      return await browser.contexts()[0].pages()[0].evaluate(code);
    } finally {
      await browser.close();
    }
  };
  return { packageId, evaluate, lines, running, stop: () => child.kill("SIGTERM") };
}

async function until(check, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("waited " + ms + " ms for " + what);
}

async function modsKeepsOffer() {
  const app = await open("ts-mods", mods);
  try {
    const read = (code) => app.evaluate(code).catch(() => null);
    await until(() => read("window.frames[0].mod === 1"), 15000, "the site with the mod");
    const offer = 'localStorage.getItem("tizenshelf.offer")';
    await until(() => read(offer), 15000, "the kept update");
    const kept = await read(offer);
    if (kept !== NEWER + " en") throw new Error("kept for the next opening: " + String(kept));
    return "a site modification opened cold keeps " + kept;
  } catch (error) {
    error.message += "\n" + app.lines.join("\n");
    throw error;
  } finally {
    app.stop();
  }
}

async function noticeServiceEnds() {
  const app = await open("ts-widget", widget);
  const id = app.packageId + ".TsNotice";
  try {
    // The page's question starts it; with an update to offer, the page asks nothing more.
    await until(async () => (await app.running()).includes(id), 15000, "the notice service");
    const asked = Date.now();
    await until(async () => !(await app.running()).includes(id), QUIET_MS + SLACK_MS, "its end");
    const after = Date.now() - asked;
    if (after < QUIET_MS - 3000) throw new Error("it ended after " + after + " ms, too soon");
    return "a widget's notice service ended " + Math.round(after / 1000) + " s after the question";
  } catch (error) {
    error.message += "\n" + app.lines.join("\n");
    throw error;
  } finally {
    app.stop();
  }
}

try {
  const results = await Promise.allSettled([modsKeepsOffer(), noticeServiceEnds()]);
  let failed = false;
  for (const result of results) {
    if (result.status === "fulfilled") console.log("ok   " + result.value);
    else {
      failed = true;
      console.log("FAIL " + result.reason.message);
    }
  }
  process.exitCode = failed ? 1 : 0;
} finally {
  site.close();
  rmSync(work, { recursive: true, force: true });
}
