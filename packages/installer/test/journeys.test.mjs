// SPDX-License-Identifier: GPL-3.0-only
// Whole journeys through the page as a person makes them: the real engine and the real page server,
// a headless browser clicking, and a fake TV behind the engine's deps whose answers each journey sets.
// Skipped where no Chromium is installed (Node 20 in CI).
/* global document, getComputedStyle -- the functions page.waitForFunction runs are run in the page. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { after, describe, test as nodeTest } from "node:test";
import { fakeDeps, identityFile, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { initialState } = require("../build/engine/types.js");
const { renderPage } = require("../build/ui/page.js");
const { startUiServer } = require("../build/ui/server.js");
const { stylesheet } = require("../build/ui/style.js");

const chromium = await import("playwright-core").then(
  (module) => module.chromium,
  () => null
);
const executable = chromium?.executablePath();
const { existsSync } = await import("node:fs");
const skip =
  executable && existsSync(executable)
    ? false
    : "no Chromium (npx playwright-core install chromium)";

const HERE = "192.0.2.18";
const ANSWER = '{"access_token":"t","userId":"u"}';
const fail = (code) => Promise.reject(Object.assign(new Error(code), { code }));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A TV whose answers the journey changes as it goes: `trusts` is the Host PC IP set in Developer
 * Mode, `has` whether TizenShelf is on it, `install` and `handoff` how those end.
 */
function fakeTv(pollMs) {
  const tv = {
    found: true,
    app: null,
    trusts: null,
    has: false,
    silent: 0,
    install: "ok",
    push: "ok",
    handoff: "ack",
    samsung: "ok",
    pushes: 0
  };
  // As on Tizen 9, a new address counts at once: the TV refuses this computer before any restart.
  const sdbOpen = () => tv.trusts === HERE;
  // A restart is some checks without an answer, each 5 s on the engine's clock. The REST answer
  // gives what the TV started with: no address before the first restart.
  let clock = Date.parse("2026-12-01T10:00:00Z");
  tv.restart = () => (tv.silent = 5);
  let started = null;
  const deps = fakeDeps({
    discover: () => pause(150).then(() => (tv.found ? [TV] : [])),
    now: () => new Date(clock),
    probeTv: () => {
      if (!tv.silent) return Promise.resolve({ ...TV, developerIp: started });
      tv.silent -= 1;
      if (!tv.silent) started = tv.trusts;
      clock += 5000;
      return Promise.resolve(null);
    },
    askReady: () =>
      Promise.resolve(!tv.silent && started === "127.0.0.1" ? '{"v":1,"tv":true}' : null),
    askForStore: () =>
      Promise.resolve(
        tv.app && JSON.stringify({ id: "TizenShelf.App", version: tv.app, visible: true })
      ),
    sdbShell: (command) => {
      if (!sdbOpen()) return fail("SDB_CLOSED");
      if (command === "0 vd_applist")
        return Promise.resolve(tv.has ? "app_tizen_id =TizenShelf.App\n" : "");
      return Promise.resolve("TESTDUID123\n");
    },
    sdbPush: async (data, remote, options) => {
      if (data.length === 0) return;
      tv.pushes += 1;
      if (remote.endsWith(".wgt")) {
        const total = 4 * 1024 * 1024;
        for (let sent = 0; sent <= total; sent += total / 8) {
          await pause(300);
          if (tv.push === "lost" && sent > total / 2) await fail("SDB_UNREACHABLE");
          options.onProgress(sent, total);
        }
      }
    },
    packageCommand: async (command) => {
      if (command.startsWith("0 vd_appuninstall")) {
        tv.has = false;
        return { ok: true, code: null, line: "" };
      }
      if (command.startsWith("0 vd_appinstall")) {
        await pause(200);
        if (tv.install === "platform")
          return { ok: false, code: "INSTALL_REFUSED_PLATFORM", line: "" };
        tv.has = true;
      }
      return { ok: true, code: null, line: "" };
    },
    requestIdentity: () =>
      tv.samsung === "ok" ? pause(150).then(() => identityFile) : fail("CERT_REFUSED"),
    serveExchange: () => {
      const never = new Promise(() => {});
      const pub = crypto.createECDH("prime256v1").generateKeys("hex");
      return Promise.resolve({
        port: 1,
        asked: tv.handoff === "ack" ? pause(200).then(() => ({ pub, has: "" })) : never,
        answer: () => Promise.resolve(),
        acked: tv.handoff === "ack" ? pause(200) : never,
        contested: never,
        told: never,
        close: () => Promise.resolve(false)
      });
    },
    allowHost: () => true,
    handoffWaitMs: 600,
    pollMs
  });
  return { tv, deps };
}

// One browser for every journey, each in its own context. A promise: journeys start together.
let browser = null;
after(async () => (await browser)?.close());

// Each journey waits on the steps of a fake TV; one after the other they took 79 s. They share
// only the browser, so they are collected here and run side by side at the end of the file.
const tests = [];
const test = (...args) => tests.push(args);

/** (`start`: the TV as the first search finds it, set before that search begins) */
async function open(t, pollMs = 200, start = {}) {
  const { tv, deps } = fakeTv(pollMs);
  Object.assign(tv, start);
  const engine = createEngine(deps);
  const server = await startUiServer({ engine, token: "journey", update: () => null });
  browser ??= chromium.launch();
  const errors = [];
  const context = await (await browser).newContext({ viewport: { width: 1280, height: 800 } });
  const page = await newPage(context, server.url, errors);
  t.after(async () => {
    await page.context().close();
    await server.close();
    engine.stop();
    assert.deepEqual(errors, [], "no errors in the page");
  });
  return { tv, engine, server, browser: await browser, page, errors };
}

async function newPage(context, url, errors) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource/.test(message.text()))
      errors.push(message.text());
  });
  await page.goto(url);
  return page;
}

/** Waits until the visible heading is `text` (a string or a pattern). */
async function heading(page, text) {
  const wanted =
    typeof text === "string"
      ? "^" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"
      : text.source;
  try {
    await page.waitForFunction((source) => {
      const all = [...document.querySelectorAll("#app .hl")].filter(
        (h) => h.getClientRects().length
      );
      return all.length === 1 && new RegExp(source).test(all[0].textContent);
    }, wanted);
  } catch {
    const seen = await page.$$eval("#app .hl", (all) =>
      all.filter((h) => h.getClientRects().length).map((h) => h.textContent)
    );
    assert.fail("heading " + wanted + ", seen " + JSON.stringify(seen));
  }
}

/** Clicks the visible control named `name`. */
async function press(page, name) {
  // A step back has no button: Alt+Left takes it.
  if (name === "Back") return page.keyboard.press("Alt+ArrowLeft");
  await page
    .getByRole("button", { name, exact: true })
    .or(page.getByRole("link", { name, exact: true }))
    .filter({ visible: true })
    .first()
    .click();
}

async function focusIsHeading(page) {
  await page.waitForFunction(() => document.activeElement?.classList.contains("hl"));
}

// The path most people take: the TV found, Developer Mode, the sign-in by paste, the install, the lock.
async function toSignIn(page, tv) {
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  await heading(page, "Turn on Developer mode");
  tv.trusts = HERE;
  await heading(page, /^Your TV trusts this computer$/);
  await focusIsHeading(page);
}

async function signInByPaste(page) {
  await press(page, "Continue");
  await heading(page, "Sign in to Samsung");
  await press(page, "Paste instead");
  await page.fill("#answer", ANSWER);
  await press(page, "Send");
}

test("from the first page to Done, with the lock step", { skip }, async (t) => {
  const { tv, page } = await open(t);
  await toSignIn(page, tv);
  await signInByPaste(page);
  await heading(page, "Installing TizenShelf");
  await page.waitForSelector("[role=progressbar]");
  await heading(page, "Point Developer mode back at the TV");
  tv.trusts = "127.0.0.1";
  tv.restart();
  await heading(page, "TizenShelf is on your TV");
});

test(
  "every text follows the system's text size, and none leaves a narrow window",
  { skip },
  async (t) => {
    const { tv, page } = await open(t);
    await page.setViewportSize({ width: 390, height: 844 });
    const sizes = () =>
      page.evaluate(() => {
        const words = [...document.querySelectorAll("body *")].filter(
          (e) => !e.closest(".parts, script") && e.textContent.trim()
        );
        return words.map((e) => [e.className, parseFloat(getComputedStyle(e).fontSize)]);
      });
    const check = async () => {
      const before = await sizes();
      // What the browser does with a larger default size: the root's font size grows.
      await page.evaluate(() => (document.documentElement.style.fontSize = "130%"));
      (await sizes()).forEach(([name, size], i) =>
        assert.ok(Math.abs(size - before[i][1] * 1.3) < 0.1, `${name}: ${before[i][1]} to ${size}`)
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
      await page.evaluate(() => (document.documentElement.style.fontSize = ""));
    };
    await heading(page, "Is this your TV?");
    await check();
    await toSignIn(page, tv);
    await check();
  }
);

// At the installer's own pace: Developer Mode is checked every 3 s.
test("back and forth between the steps", { skip }, async (t) => {
  const { tv, page } = await open(t, 3000);
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  await heading(page, "Turn on Developer mode");
  // The step checks by itself: no button to press.
  tv.trusts = HERE;
  await heading(page, /^Your TV trusts/);
  await press(page, "Continue");
  await heading(page, "Sign in to Samsung");
  // Held down, it is one Back.
  await page.keyboard.down("Alt");
  for (let i = 0; i < 4; i += 1) await page.keyboard.down("ArrowLeft");
  await page.keyboard.up("ArrowLeft");
  await page.keyboard.up("Alt");
  await pause(300);
  await heading(page, /^Your TV trusts/);
  await press(page, "Back");
  await heading(page, "Turn on Developer mode");
  // The TV still trusts this computer, and Back stays back: past two background checks, no work.
  await pause(6500);
  await heading(page, "Turn on Developer mode");
  assert.equal(await page.isVisible("#app .held"), false);
  await press(page, "Back");
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  await heading(page, /^Your TV trusts/);
});

test("each failure says what happened, and its button tries again", { skip }, async (t) => {
  // No TV on the network, then found.
  const { tv, page } = await open(t, 200, { found: false });
  await heading(page, "No TV found");
  tv.found = true;
  await press(page, "Search again");
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  // The TV trusts another address.
  tv.trusts = "192.0.2.77";
  tv.restart();
  await heading(page, "Check the TV's address");
  assert.match(await page.textContent("#app .words"), /The TV has 192\.0\.2\.77 as Host PC IP/);
  tv.trusts = HERE;
  tv.restart();
  await heading(page, /^Your TV trusts/);
  // Samsung refuses, then answers.
  tv.samsung = "busy";
  await signInByPaste(page);
  await page.waitForSelector("#app [role=alert]");
  assert.match(await page.textContent("#app [role=alert]"), /Your progress is kept/);
  tv.samsung = "ok";
  await page.fill("#answer", "not an answer");
  await press(page, "Send");
  await page.waitForSelector("#answer[aria-invalid=true]");
  await page.fill("#answer", ANSWER);
  await press(page, "Send");
  // The connection drops while sending, then the TV refuses the platform, then it works.
  tv.push = "lost";
  await heading(page, "Installing TizenShelf");
  await heading(page, "The TV stopped answering");
  tv.push = "ok";
  tv.install = "platform";
  await press(page, "Try again");
  await heading(page, "The TV's software is too old");
  tv.install = "ok";
  // The certificate not taken in time.
  tv.handoff = "timeout";
  await press(page, "Try again");
  await heading(page, "TizenShelf on the TV did not take its certificate");
  tv.handoff = "ack";
  await press(page, "Try again");
  await heading(page, "Point Developer mode back at the TV");
  // The TV is seen with this computer's address: waiting, and no way past the step.
  assert.equal(await page.isVisible("text=I restarted the TV"), false);
  // The TV started with another computer's address: said on the lock step, which goes on by itself
  // once done.
  tv.trusts = "192.0.2.77";
  tv.restart();
  await page.waitForSelector("text=The TV has 192.0.2.77 as Host PC IP");
  tv.trusts = "127.0.0.1";
  tv.restart();
  await heading(page, "TizenShelf is on your TV");
});

test("Stop while sending leaves the TV as it was", { skip }, async (t) => {
  const { tv, page } = await open(t);
  await toSignIn(page, tv);
  await signInByPaste(page);
  await page.waitForSelector("[role=progressbar]");
  await press(page, "Stop");
  await heading(page, "Stopped");
  assert.equal(tv.has, false);
  await press(page, "Install again");
  await heading(page, "Point Developer mode back at the TV");
});

test("TizenShelf already on the TV is a question first", { skip }, async (t) => {
  const { tv, page } = await open(t);
  tv.has = true;
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  await heading(page, "Turn on Developer mode");
  tv.trusts = HERE;
  // What goes is said first, and the TV that trusts this computer is not set up twice.
  await heading(page, "Repair TizenShelf");
  await focusIsHeading(page);
  await press(page, "Install again");
  await heading(page, "Your TV trusts this computer");
  await press(page, "Continue");
  await heading(page, "Sign in to Samsung");
  await press(page, "Paste instead");
  await page.fill("#answer", ANSWER);
  await press(page, "Send");
  await heading(page, /already on the TV|another certificate/i);
  await press(page, "Remove and install");
  await heading(page, "Point Developer mode back at the TV");
});

test("a TV that has TizenShelf opens it, and says when it is updated", { skip }, async (t) => {
  const { tv, page } = await open(t, 200, { app: "0.10.1" });
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  await heading(page, "TizenShelf is already on the TV");
  await focusIsHeading(page);
  await press(page, "Open on the TV");
  await heading(page, "Update TizenShelf on the TV");
  tv.app = "0.11.0";
  await heading(page, "TizenShelf is updated");
  await page.getByText("Version 0.11.0 is on the TV").waitFor();
});

test("a reload in each step opens where the engine is", { skip }, async (t) => {
  const { tv, page } = await open(t);
  await heading(page, "Is this your TV?");
  await page.reload();
  await heading(page, "Is this your TV?");
  await press(page, "Next");
  await heading(page, "Turn on Developer mode");
  await page.reload();
  await heading(page, "Turn on Developer mode");
  tv.trusts = HERE;
  await heading(page, /^Your TV trusts/);
  await page.reload();
  await heading(page, /^Your TV trusts/);
  await press(page, "Continue");
  await page.reload();
  await heading(page, /^Your TV trusts|^Sign in to Samsung$/);
  await signInByPaste(page).catch(async () => {
    await press(page, "Paste instead");
    await page.fill("#answer", ANSWER);
    await press(page, "Send");
  });
  await page.waitForSelector("[role=progressbar]");
  await page.reload();
  await heading(page, /^Installing TizenShelf$|^Point Developer mode back at the TV$/);
  await heading(page, "Point Developer mode back at the TV");
  await page.reload();
  await heading(page, "Point Developer mode back at the TV");
  tv.trusts = "127.0.0.1";
  tv.restart();
  await heading(page, "TizenShelf is on your TV");
  await page.reload();
  await heading(page, "TizenShelf is on your TV");
});

test("two tabs show the same step, whichever one is used", { skip }, async (t) => {
  const { tv, server, page, errors } = await open(t);
  const other = await newPage(page.context(), server.url, errors);
  await heading(page, "Is this your TV?");
  await heading(other, "Is this your TV?");
  await press(other, "Next");
  await heading(page, "Turn on Developer mode");
  tv.trusts = HERE;
  await heading(page, /^Your TV trusts/);
  await heading(other, /^Your TV trusts/);
});

test("the page says so when the installer stops under it", { skip }, async (t) => {
  const { page, server } = await open(t);
  await heading(page, "Is this your TV?");
  assert.equal(await page.isVisible(".offline"), false);
  await server.close();
  await page.waitForSelector(".offline");
});

test(
  "a press that may delete stands under the words that say so, at any text size",
  { skip },
  async (t) => {
    browser ??= chromium.launch();
    const refused = { code: "INSTALL_REFUSED_AUTHOR", words: { key: "try_again", args: [] } };
    const pages = {
      replace: { step: "install", problem: refused },
      warning: { step: "warning" },
      repair: { step: "repair", renews: true }
    };
    // The app's first window at 100, 125 and 200 %, and a small one.
    for (const [width, height, font] of [
      [960, 680, 16],
      [960, 680, 20],
      [960, 680, 32],
      [800, 600, 16]
    ]) {
      const context = await (await browser).newContext({ viewport: { width, height } });
      t.after(() => context.close());
      const page = await context.newPage();
      const devtools = await context.newCDPSession(page);
      await devtools.send("Page.enable");
      await devtools.send("Page.setFontSizes", { fontSizes: { standard: font } });
      for (const [name, patch] of Object.entries(pages)) {
        const state = { ...initialState(), tv: TV, hostIp: HERE, ...patch };
        await page.setContent(renderPage(state, { update: null, lang: "en" }), {
          waitUntil: "domcontentloaded"
        });
        await page.addStyleTag({ content: stylesheet() });
        const [end, press] = await page.evaluate(() => [
          document.querySelector(".content").getBoundingClientRect().bottom,
          document.querySelector(".acts .btn").getBoundingClientRect().top
        ]);
        assert.ok(
          press >= end,
          name + " at " + [width, height, font].join(" ") + ": " + press + " < " + end
        );
      }
    }
  }
);

describe("journeys", { concurrency: Math.max(4, availableParallelism() / 2) }, () => {
  for (const args of tests) nodeTest(...args);
});
