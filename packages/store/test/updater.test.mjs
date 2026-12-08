// The update screen as Chromium draws it: the built page, the updater app's page and the new
// store's page, one after the other, over a fake service (scripts/bench-store.mjs).
/* global window, document */
import assert from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { startStore, tizenApis } from "../scripts/bench-store.mjs";
import { buildPage } from "../scripts/build-page.mjs";
import { routeService } from "../scripts/service-route.mjs";
import { tempDir } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// Playwright needs Node 20; on older Nodes, or without its Chromium, the whole file skips.
const { findChromium } =
  parseInt(process.versions.node, 10) >= 20
    ? await import("../../tizen-emulator/dist/index.js")
    : {};
const skip = findChromium?.() ? false : "no Chromium installed, or Node below 20";
const { chromium } = skip ? {} : await import("playwright-core");

const dir = tempDir("os-updater-");
const dist = path.join(dir, "dist");
const helper = path.join(dir, "helper");
let browser;
let service;
if (!skip) {
  await buildPage(dist);
  mkdirSync(helper);
  for (const name of ["updater.js", "overpass.woff2"])
    copyFileSync(path.join(dist, name), path.join(helper, name));
  cpSync(path.join(here, "..", "helper"), helper, { recursive: true });
  service = await startStore({ dist });
  browser = await chromium.launch({ executablePath: findChromium() });
}
after(async () => {
  await browser?.close();
  service?.close();
});

// The page's event stream, played by the test; the TV's app API; what moves, as it starts to.
const world = ({ version = "1.0.0", caller, update, lang = "en" }) =>
  tizenApis(lang) +
  `(function () {
    window.launched = [];
    window.tizen.ApplicationControl = function (op, a, b, c, data) { this.data = data; };
    window.tizen.ApplicationControlData = function (key, value) { this.key = key; this.value = value; };
    window.tizen.application = {
      launch: function (id) { window.launched.push(id); },
      launchAppControl: function () {},
      getAppInfo: function () { return { name: "Nuvio" }; },
      getCurrentApplication: function () {
        return {
          appInfo: { version: ${JSON.stringify(version)} },
          exit: function () { window.launched.push("exit"); },
          getRequestedAppControl: function () {
            return {
              callerAppId: ${JSON.stringify(caller ?? "")},
              appControl: { data: ${JSON.stringify(update ? [{ key: "update", value: [update] }] : [])} }
            };
          }
        };
      }
    };
    window.EventSource = function () {
      var listeners = {};
      this.addEventListener = function (name, fn) { listeners[name] = fn; };
      this.close = function () {};
      window.play = function (data) {
        data.kind = "update";
        listeners.queue({ data: JSON.stringify(data) });
      };
    };
    window.moved = {};
    document.addEventListener("transitionrun", function (e) { window.moved[e.propertyName] = 1; });
  })();`;

async function open(options = {}) {
  const context =
    options.context ?? (await browser.newContext({ viewport: { width: 1920, height: 1080 } }));
  const page = await context.newPage();
  const posts = [];
  await routeService(page, service.servicePort);
  for (const name of ["update", "open"])
    await page.route("http://127.0.0.1:2790/" + name, (route) => {
      if (route.request().method() === "POST")
        posts.push(name + " " + JSON.parse(route.request().postData()).entryId);
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
      return route.fulfill({ status: 200, headers, contentType: "application/json", body: "{}" });
    });
  await page.addInitScript(world(options));
  await page.goto(service.base + "/index.html");
  return { page, posts, context };
}

async function openHelper(step, lang = "en") {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: lang });
  const state = { step };
  await page.addInitScript(world({ lang }));
  await page.route("http://127.0.0.1:2791/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "Access-Control-Allow-Origin": "*" },
      contentType: "application/json",
      body: JSON.stringify({ returnValue: true, ...state })
    })
  );
  await page.route("http://updater.test/**", (route) =>
    route.fulfill({ path: path.join(helper, path.basename(route.request().url())) })
  );
  await page.goto("http://updater.test/index.html");
  return { page, state };
}

const play = (page, entryId, step, more = {}) =>
  page.evaluate((data) => window.play(data), { entryId, step, ...more });
const line = (page, text) =>
  page.waitForFunction((want) => document.querySelector(".up-p.on")?.textContent === want, text);
const landed = (page, count) =>
  page.waitForFunction(
    (want) =>
      document.querySelectorAll(".up-row i.on").length === want &&
      !document.querySelector(".up-row i.on b[style*='420ms']:not([style*='none'])"),
    count
  );
const place = (page) =>
  page.evaluate(() => {
    const box = (q) => {
      const r = document.querySelector(q).getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    };
    return [".up-tile", ".up-t", ".up-p", ".up-row", ".up-line"].map(box).flat();
  });
const job = async (page, steps, id = "tizenshelf") => {
  for (const step of steps) await play(page, id, step);
};
const atHome = (page) => page.waitForSelector("#root .os-scr");

test(
  "the store's update keeps one picture through both app changes, and ends on Home",
  { skip },
  async () => {
    const { page, context } = await open();
    await atHome(page);
    await play(page, "tizenshelf", "queued");
    assert.equal(await page.$(".up"), null);
    await play(page, "tizenshelf", "download", { percent: 0 });
    await line(page, "Downloading");
    assert.equal(await page.textContent(".up-t"), "Updating TizenShelf");
    // every key stops at the screen
    const focus = () =>
      page.evaluate(() => document.querySelector(".os-focus, .f, [data-focused]")?.outerHTML);
    const before = await focus();
    for (const key of ["ArrowRight", "ArrowDown", "Enter"]) await page.keyboard.press(key);
    assert.equal(await focus(), before);
    await job(page, ["verify", "sign", "install"]);
    await line(page, "Getting ready");
    await landed(page, 3);
    await play(page, "tizenshelf", "done");
    await landed(page, 4);
    await page.waitForTimeout(700);
    const store = await place(page);
    assert.deepEqual(Object.keys(await page.evaluate(() => window.moved)).sort(), [
      "opacity",
      "transform"
    ]);
    await page.close();

    const updater = await openHelper("installing");
    await line(updater.page, "Installing");
    await updater.page.evaluate(() => document.fonts.ready);
    assert.equal(await updater.page.$$eval(".up-row i.on", (all) => all.length), 4);
    const second = await place(updater.page);
    updater.state.step = "opening";
    await line(updater.page, "Opening TizenShelf");
    await landed(updater.page, 5);
    await updater.page.close();

    const { page: next } = await open({ context, version: "1.1.0" });
    await line(next, "Opening TizenShelf");
    await next.evaluate(() => document.fonts.ready);
    const third = await place(next);
    for (const other of [second, third])
      store.forEach((value, i) =>
        assert.ok(Math.abs(value - other[i]) <= 1, i + ": " + value + " " + other[i])
      );
    await line(next, "Version 1.1.0");
    assert.equal(await next.textContent(".up-t"), "TizenShelf is up to date");
    await next.waitForSelector(".up", { state: "detached" });
    assert.equal(await next.evaluate(() => localStorage.getItem("tizenshelf.updating")), null);
    assert.equal(
      await next.evaluate(() => document.querySelector(".os-mark").style.visibility),
      ""
    );
    await context.close();
  }
);

test(
  "a store that opens on the version it had starts as always, and forgets an update that never was",
  { skip },
  async (t) => {
    t.after(() => {
      service.state.queue = [];
    });
    const context = await browser.newContext();
    const started = JSON.stringify({ version: "1.0.0", language: "en" });
    const kept = (page) => page.evaluate(() => localStorage.getItem("tizenshelf.updating"));
    await context.addInitScript((value) => {
      if (!sessionStorage.getItem("set")) localStorage.setItem("tizenshelf.updating", value);
      sessionStorage.setItem("set", "1");
    }, started);
    // still on its way: kept
    service.state.queue = [
      { entryId: "tizenshelf", kind: "update", reason: "user", state: "queued" }
    ];
    const { page: first } = await open({ context });
    await atHome(first);
    assert.equal(await first.$(".up"), null);
    await first.waitForTimeout(500);
    assert.equal(await kept(first), started);
    await first.close();
    service.state.queue = [];
    const { page } = await open({ context });
    await atHome(page);
    await page.waitForFunction(() => localStorage.getItem("tizenshelf.updating") === null);
    assert.equal(await page.$(".up"), null);
    await context.close();
  }
);

test(
  "a failed step says why; a held key does not press; Try again starts over",
  { skip },
  async () => {
    const { page, posts, context } = await open();
    await atHome(page);
    await job(page, ["download", "verify"]);
    await page.waitForSelector(".up");
    await page.keyboard.down("Enter");
    await play(page, "tizenshelf", "failed", { code: "HASH_MISMATCH" });
    await page.waitForSelector(".up-btns.on");
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(80);
    }
    await page.keyboard.up("Enter");
    assert.deepEqual(posts, [], "OK held since before the buttons came");
    assert.equal(await page.textContent(".up-t"), "The update did not finish");
    assert.deepEqual(await page.$$eval(".up-btn", (all) => all.map((b) => b.textContent)), [
      "Try again",
      "Open TizenShelf"
    ]);
    await page.waitForTimeout(600);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll(".up-btns.on").length === 0);
    await page.waitForTimeout(100);
    assert.deepEqual(posts, ["update tizenshelf"]);
    await job(page, ["download", "failed"]);
    await page.waitForSelector(".up-btns.on");
    await page.waitForTimeout(600);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".up", { state: "detached" });
    assert.deepEqual(posts, ["update tizenshelf"]);
    assert.equal(await page.evaluate(() => localStorage.getItem("tizenshelf.updating")), null);
    await context.close();
  }
);

test(
  "an app's own request updates it and opens it; anyone else's only opens its page",
  { skip },
  async (t) => {
    const nuvio = {
      entryId: "nuvio",
      packageId: "TsNuvio123",
      version: "1.1.0",
      counter: 1,
      status: "installed",
      policy: "ask",
      installedAt: "",
      updateVersion: "1.2.0"
    };
    service.state.apps = [nuvio];
    t.after(() => (service.state.apps = []));
    const own = { caller: "TsNuvio123.NuvioTV", update: "TsNuvio123" };
    const { page, posts, context } = await open(own);
    await line(page, "Downloading");
    assert.equal(await page.textContent(".up-t"), "Updating Nuvio");
    await page.waitForFunction(() => window.play);
    while (!posts.length) await page.waitForTimeout(50);
    // the app is still closing: the store asks again by itself
    await job(page, ["queued"], "nuvio");
    await play(page, "nuvio", "failed", { code: "BUSY_APP_RUNNING" });
    while (posts.length < 2) await page.waitForTimeout(50);
    await job(page, ["download", "verify", "pack", "sign", "install"], "nuvio");
    await line(page, "Installing");
    await play(page, "nuvio", "done");
    await line(page, "Opening Nuvio");
    await landed(page, 6);
    assert.deepEqual(posts, ["update nuvio", "update nuvio", "open nuvio"]);
    await context.close();

    const forged = await open({ caller: "Elsewhere1.App", update: "TsNuvio123" });
    await atHome(forged.page);
    await forged.page.waitForTimeout(1500);
    assert.equal(await forged.page.$(".up"), null);
    assert.match(await forged.page.textContent("#root"), /Catalogs and add-ons in one app/);
    assert.deepEqual(forged.posts, []);
    await forged.context.close();

    // Nothing newer in the catalog (a forged notice): the app just opens again.
    nuvio.updateVersion = null;
    const none = await open(own);
    while (!none.posts.length) await none.page.waitForTimeout(50);
    assert.deepEqual(none.posts, ["open nuvio"]);
    await none.page.waitForSelector(".up", { state: "detached" });
    await none.context.close();
  }
);

test("Arabic fills the shelf from the right, in its own words", { skip }, async () => {
  const { page } = await openHelper("installing", "ar");
  await page.waitForSelector(".up-p.on");
  const lefts = await page.$$eval(".up-row i", (all) => all.map((e) => e.offsetLeft));
  assert.deepEqual(
    lefts,
    [...lefts].sort((a, b) => b - a)
  );
  assert.match(await page.textContent(".up-t"), /^جارٍ تحديث/);
  await page.close();
});
