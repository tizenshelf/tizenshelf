// SPDX-License-Identifier: GPL-3.0-only
// Loaded by pictures.mjs into the screen checker (node --import) for the picture renders only.
// In each page it seeds Math.random, so anything drawn at random is the same on every run. Before
// each screenshot it waits for every animation to land; beside it, it writes <png>.text.json:
// the tallest text the capture shows, as drawn (font size times any scale on the way, ignoring
// text out of view or faded out).
import { writeFileSync } from "node:fs";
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

const TALLEST = `JSON.stringify(Array.prototype.reduce.call(document.querySelectorAll("*"), function (top, el) {
  var text = "", r = el.getBoundingClientRect(), seen = 1, cs = getComputedStyle(el);
  for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) text += c.nodeValue;
  text = text.trim();
  if (!text || cs.visibility === "hidden" || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return top;
  for (var a = el; a; a = a.parentElement) seen *= Number(getComputedStyle(a).opacity);
  var px = parseFloat(cs.fontSize) * (el.offsetHeight ? r.height / el.offsetHeight : 1);
  return seen > 0.05 && px > top.px ? { px: px, text: text } : top;
}, { px: 0, text: "" }))`;

function watch(page) {
  const shot = page.screenshot.bind(page);
  page.screenshot = async (options) => {
    // every finite animation landed: a lift or a glide a frame short leaves text a fraction of a
    // pixel elsewhere
    await page.evaluate(
      "Promise.all(document.getAnimations().filter(function (a) { return a.effect.getComputedTiming().iterations !== Infinity; }).map(function (a) { return a.finished; }))"
    );
    // a looping animation (the search caret's blink) is taken off its element, so the element
    // shows its own style, and the shot waits for the frame after it: a pause alone left the
    // caret dark in one of three renders on a busy machine
    await page.evaluate(
      "document.getAnimations().forEach(function (a) { if (a.effect.getComputedTiming().iterations === Infinity) a.effect.target.style.animation = 'none'; }); new Promise(function (ok) { requestAnimationFrame(function () { requestAnimationFrame(ok); }); })"
    );
    const png = await shot(options);
    if (options?.path) writeFileSync(options.path + ".text.json", await page.evaluate(TALLEST));
    return png;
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
