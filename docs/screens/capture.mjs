// SPDX-License-Identifier: GPL-3.0-only
// Loaded by pictures.mjs into the screen checker (node --import) for the picture renders only.
// In each page it seeds Math.random, so the art's dither is the same grain on every run, and
// before each screenshot it waits for every animation to land.
import { createRequire } from "node:module";
import path from "node:path";

const harness = process.env.TV_HARNESS;
const { chromium } = createRequire(path.join(harness, "package.json"))("playwright-core");

// mulberry32, seeded on every document
const SEED = `(function () {
  var s = 1;
  Math.random = function () {
    s = (s + 0x6d2b79f5) | 0;
    var t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();`;

function watch(page) {
  const shot = page.screenshot.bind(page);
  page.screenshot = async (options) => {
    // every finite animation landed: a lift or a glide a frame short leaves text a fraction of a
    // pixel elsewhere
    await page.evaluate(
      "Promise.all(document.getAnimations().filter(function (a) { return a.effect.getComputedTiming().iterations !== Infinity; }).map(function (a) { return a.finished; }))"
    );
    return shot(options);
  };
}

const launch = chromium.launch.bind(chromium);
chromium.launch = async (...args) => {
  const browser = await launch(...args);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...options) => {
    const context = await newContext(...options);
    await context.addInitScript(SEED);
    context.on("page", watch);
    return context;
  };
  return browser;
};
