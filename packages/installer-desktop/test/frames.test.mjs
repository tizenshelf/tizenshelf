// SPDX-License-Identifier: GPL-3.0-only
// The desktop page as the app ships it (www/ from scripts/build.mjs) in a headless browser, frame by
// frame, while "Search again" runs: a search that ends within 400 ms changes nothing on the screen;
// a longer one shows "Looking" after 400 ms, through a fade with a small rise, and nothing scales. The
// Rust host is replaced in the page by answers with a delay the test sets.
// Skipped where no Chromium is installed.
/* global window, document, getComputedStyle, requestAnimationFrame -- page code. */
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
        return new Promise((resolve) =>
          setTimeout(() => resolve({ status: 404, body: "" }), window.searchMs)
        );
      }
      return Promise.resolve(undefined);
    }
  };
}

/** Records each frame: the time, the headline, and the words' opacity and transform. */
function record() {
  window.frames = [];
  const frame = () => {
    const words = document.querySelector(".words");
    window.frames.push({
      at: performance.now(),
      headline: document.querySelector(".hl")?.textContent ?? "",
      opacity: Number(getComputedStyle(words).opacity),
      transform: getComputedStyle(words).transform
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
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
  // The first search runs by itself and finds nothing.
  await page.waitForSelector('[data-act*="scan"]:not([disabled])');
  await page.waitForTimeout(500);
  const before = await page.textContent(".hl");

  await page.evaluate(record);
  let clicked = await page.evaluate(searchAgain);
  await page.waitForTimeout(1200);
  let frames = (await page.evaluate(() => window.frames)).filter((frame) => frame.at >= clicked);
  assert.ok(frames.length > 30, "frames were drawn");
  assert.deepEqual([...new Set(frames.map((frame) => frame.headline))], [before]);
  assert.ok(frames.every((frame) => frame.opacity === 1 && frame.transform === "none"));

  await page.evaluate(() => (window.searchMs = 3000));
  await page.evaluate(record);
  clicked = await page.evaluate(searchAgain);
  await page.waitForTimeout(1500);
  frames = (await page.evaluate(() => window.frames)).filter((frame) => frame.at >= clicked);
  const changed = frames.findIndex((frame) => frame.headline !== before);
  assert.ok(changed > 0, "the search showed");
  // Held: the first frame with other words comes after HOLD (less the frames the click took).
  assert.ok(
    frames[changed].at - clicked >= HOLD - 50,
    "shown after " + (frames[changed].at - clicked)
  );
  // A fade through: the old words faded out before the new ones came, which then fade in.
  assert.ok(frames[changed - 1].opacity < 0.2, "faded out: " + frames[changed - 1].opacity);
  assert.ok(frames[changed].opacity < 0.5 && frames.at(-1).opacity === 1);
  // The words only rise: at most 6 px up on the way out, from at most 10 px below on the way in;
  // nothing scales, and at rest they have no transform.
  const rise = (frame) =>
    frame.transform === "none"
      ? 0
      : /^matrix\(1, 0, 0, 1, 0, (-?[\d.]+)\)$/.exec(frame.transform)?.[1];
  assert.ok(
    frames.every((frame) => rise(frame) !== undefined && rise(frame) >= -6 && rise(frame) <= 10),
    "a small rise, nothing scales"
  );
  assert.equal(frames.at(-1).transform, "none");
  assert.deepEqual(errors, []);
});
