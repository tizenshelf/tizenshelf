// SPDX-License-Identifier: GPL-3.0-only
// The desktop page as the app ships it (www/ from scripts/build.mjs) in a headless browser, frame by
// frame, while "Search again" runs: a search that ends within 400 ms changes nothing on the screen;
// a longer one shows "Looking" after 400 ms, through a fade with a small rise, and nothing scales. The
// Rust host is replaced in the page by answers with a delay the test sets.
// Skipped where no Chromium is installed.
/* global window, document, getComputedStyle, requestAnimationFrame, MutationObserver -- page code. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildWeb } from "../scripts/build.mjs";

/** src/app.ts HOLD_MS: work shorter than this shows nothing. */
const HOLD = 400;

const here = path.dirname(fileURLToPath(import.meta.url));
const chromium = await import("playwright-core").then(
  (module) => module.chromium,
  () => null
);
const executable = chromium?.executablePath();
const skip =
  executable && fs.existsSync(executable)
    ? false
    : "no Chromium (npx playwright-core install chromium)";

/** Tauri's side of the page: the host's commands, the TV's REST answer after `window.searchMs`. */
function fakeHost() {
  const callbacks = new Map();
  let next = 1;
  window.searchMs = 0;
  window.asked = 0;
  window.unanswered = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined };
  window.__TAURI_INTERNALS__ = {
    transformCallback: (callback) => {
      callbacks.set(next, callback);
      return next++;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    invoke: (command, args) => {
      if (command === "plugin:event|listen") return Promise.resolve(args.handler);
      if (command === "tcp_interfaces") {
        return Promise.resolve([
          { family: "IPv4", internal: false, address: "10.0.2.20", netmask: "255.255.255.0" }
        ]);
      }
      if (command === "tcp_http_get") {
        window.asked += 1;
        window.unanswered += 1;
        return new Promise((resolve) =>
          setTimeout(() => {
            window.unanswered -= 1;
            resolve({ status: 404, body: "" });
          }, window.searchMs)
        );
      }
      return Promise.resolve(undefined);
    }
  };
}

/** Records each frame: the time, the headline, and its opacity and transform on the screen. */
function record() {
  window.frames = [];
  const frame = () => {
    // The words leave as one block; the new ones come part by part, the headline first.
    const words = getComputedStyle(document.querySelector(".words"));
    const line = document.querySelector(".hl");
    const headline = getComputedStyle(line);
    window.frames.push({
      at: performance.now(),
      headline: line.textContent,
      opacity: Number(words.opacity) * Number(headline.opacity),
      transform: words.transform === "none" ? headline.transform : words.transform
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** How far below its place the headline is, or undefined when it does more than move up or down. */
function rise(frame) {
  if (frame.transform === "none") return 0;
  const moved = /^matrix\(1, 0, 0, 1, 0, ([-\d.e]+)\)$/.exec(frame.transform);
  return moved ? Number(moved[1]) : undefined;
}

/**
 * At the moment the words change: the headline that goes and the one that comes, how opaque they
 * are, and the animations that carry them. The browser's own animations are not on the page's
 * clock, so they are read where they begin.
 */
function watchFade() {
  window.fade = {};
  // the words leave as one block; the new ones come part by part, the headline first
  const sample = (part) => ({
    at: performance.now(),
    part: document.querySelector(part),
    opacity: Number(getComputedStyle(document.querySelector(part)).opacity),
    animations: document.querySelector(part).getAnimations()
  });
  const before = document.querySelector(".hl").textContent;
  new MutationObserver(() => {
    const app = document.getElementById("app");
    if (!window.fade.out && app.classList.contains("out")) window.fade.out = sample(".words");
    if (!window.fade.in && document.querySelector(".hl").textContent !== before)
      window.fade.in = sample(".hl");
  }).observe(document.body, {
    attributes: true,
    childList: true,
    characterData: true,
    subtree: true
  });
}

/** Lets one of the two fades run to its end: what moves in it, and how the words stand then. */
async function faded(side) {
  const { animations, part } = window.fade[side];
  const steps = animations.flatMap((a) => a.effect.getKeyframes());
  const moves = steps.flatMap(Object.keys);
  await Promise.all(animations.map((a) => a.finished));
  return {
    count: animations.length,
    moves: [...new Set(moves)].filter(
      (key) => !["offset", "computedOffset", "easing", "composite"].includes(key)
    ),
    places: steps.map((step) => step.transform).filter(Boolean),
    opacity: Number(getComputedStyle(part).opacity),
    transform: getComputedStyle(part).transform
  };
}

/** Clicks "Search again" and returns the time of the click. */
function searchAgain() {
  const button = [...document.querySelectorAll("[data-act]")].find((candidate) =>
    candidate.getAttribute("data-act").includes('"scan"')
  );
  const at = performance.now();
  button.click();
  return at;
}

test("search again: no change under 400 ms, then a fade to Looking", { skip }, async (t) => {
  const www = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "os-www-"));
  const widget = path.join(
    here,
    "..",
    "..",
    "core",
    "test",
    "fixtures",
    "signer",
    "unsigned-widget.bin"
  );
  await buildWeb(www, widget);
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    fs.rmSync(www, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(fakeHost);
  await page.route("http://tauri.localhost/**", (route) => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    route.fulfill({ path: path.join(www, name) });
  });
  await page.goto("http://tauri.localhost/");
  // The first search runs by itself and finds nothing; its words have faded in.
  await page.waitForSelector('[data-act*="scan"]:not([disabled])');
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState === "finished" || a.effect.getTiming().iterations === Infinity)
  );
  const before = await page.textContent(".hl");

  // From here the page's clock stands, and goes on only as the test says.
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 60000);

  await page.evaluate(record);
  const first = await page.evaluate(() => window.asked);
  let clicked = await page.evaluate(searchAgain);
  // the whole search, in as little of the page's time as its answers need
  await page.waitForFunction((count) => window.asked > count, first);
  while (await page.evaluate(() => window.unanswered)) await page.clock.runFor(1);
  // longer than the hold and both fades
  await page.clock.runFor(1200);
  const frames = (await page.evaluate(() => window.frames)).filter((frame) => frame.at >= clicked);
  assert.ok(frames.length > 30, "frames were drawn");
  assert.deepEqual([...new Set(frames.map((frame) => frame.headline))], [before]);
  assert.ok(frames.every((frame) => frame.opacity === 1 && rise(frame) === 0));

  await page.evaluate(() => (window.searchMs = 3000));
  await page.evaluate(watchFade);
  const second = await page.evaluate(() => window.asked);
  clicked = await page.evaluate(searchAgain);
  await page.waitForFunction((count) => window.asked > count, second);
  // Held: nothing until the hold is over.
  await page.clock.runFor(HOLD - 1);
  assert.equal(await page.evaluate(() => window.fade.out), undefined);
  assert.equal(await page.textContent(".hl"), before);
  // A fade through: the old words fade out before the new ones come.
  await page.clock.runFor(1);
  await page.waitForFunction(() => window.fade.out);
  assert.equal(await page.textContent(".hl"), before);
  const out = await page.evaluate(faded, "out");
  assert.ok(out.count > 0 && out.opacity < 0.2, "faded out: " + out.opacity);
  // The new words take their place once that fade has had its time, and then fade in.
  await page.clock.runFor(200);
  await page.waitForFunction(() => window.fade.in);
  const shown = await page.evaluate(() => ({
    at: window.fade.in.at,
    opacity: window.fade.in.opacity
  }));
  assert.ok(shown.at - clicked >= HOLD - 50, "shown after " + (shown.at - clicked));
  assert.ok(shown.opacity < 0.5, "comes in from " + shown.opacity);
  const coming = await page.evaluate(faded, "in");
  assert.ok(coming.count > 0 && coming.opacity === 1, "faded in: " + coming.opacity);
  assert.deepEqual(
    [...out.moves, ...coming.moves].sort(),
    ["opacity", "opacity", "transform", "transform"],
    "only a fade and a rise"
  );
  // The words only rise: at most 8 px up on the way out, from at most 12 px below on the way in;
  // nothing scales, and at rest they have no transform.
  const rises = [...out.places, ...coming.places].map((place) =>
    place === "none" ? 0 : Number(/^translateY\(([-\d.]+)px\)$/.exec(place)?.[1])
  );
  assert.ok(
    rises.length > 0 && rises.every((px) => px >= -8 && px <= 12),
    "a small rise, nothing scales: " + rises.join(", ")
  );
  assert.equal(rise(coming), 0);
  assert.deepEqual(errors, []);
});
