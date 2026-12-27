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
  // the card's styles (runtime/offer.css in the widget; the page's server knows no folders)
  copyFileSync(
    path.join(here, "..", "..", "runtime", "dist", "offer.css"),
    path.join(dist, "offer.css")
  );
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
      window.tell = function (name, data) { listeners[name]({ data: JSON.stringify(data) }); };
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
  for (const name of ["update", "open", "asked"])
    await page.route("http://127.0.0.1:2790/" + name, (route) => {
      if (route.request().method() === "POST")
        posts.push(name + " " + JSON.parse(route.request().postData()).entryId);
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
      const code = name === "update" && options.refuse;
      return route.fulfill({
        status: code ? 409 : 200,
        headers,
        contentType: "application/json",
        body: JSON.stringify(code ? { code } : {})
      });
    });
  // (the card's styles refused: the card cannot show)
  const styled = new Promise((resolve) => {
    if (options.noStyle)
      page.route("**/offer.css", (route) => (resolve(), route.fulfill({ status: 404 })));
    else resolve();
  });
  await page.addInitScript(world(options));
  await page.goto(service.base + "/index.html");
  return { page, posts, context, styled };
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
    // (this page cannot read the plan: the tiles land once its service says that it installs)
    await landed(updater.page, 4);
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
  "the store opened again by an updater that failed is the store at once",
  { skip },
  async () => {
    const { page, context } = await open();
    await atHome(page);
    await play(page, "tizenshelf", "download", { percent: 0 });
    await line(page, "Downloading");
    await job(page, ["verify", "sign", "install"]);
    await line(page, "Getting ready");
    await landed(page, 3);
    await play(page, "tizenshelf", "done");
    await landed(page, 4);
    const show = (hidden) =>
      page.evaluate((value) => {
        Object.defineProperty(document, "hidden", { configurable: true, value });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await show(true);
    assert.ok(await page.$(".up"));
    await show(false);
    await page.waitForSelector(".up", { state: "detached", timeout: 3000 });
    assert.equal(await page.evaluate(() => localStorage.getItem("tizenshelf.updating")), null);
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

test("a second try that the store refuses keeps its one reason", { skip }, async () => {
  const { page, context } = await open({ refuse: "SDB_CLOSED" });
  await atHome(page);
  await page.clock.install();
  await job(page, ["download", "failed"]);
  await page.waitForSelector(".up-btns.on");
  // the buttons take a key once none has come for half a second of the page's time
  await page.clock.runFor(600);
  // (the old buttons go with the key, before the store is asked)
  await Promise.all([page.waitForResponse("**/update"), page.keyboard.press("Enter")]);
  await page.waitForSelector(".up-btns.on");
  const failure = () =>
    page.evaluate(() => [".up-p", ".up-btns"].map((q) => document.querySelector(q).textContent));
  const [reason, buttons] = await failure();
  assert.equal(buttons, "Try againOpen TizenShelf");
  // longer than an update may be missing
  await page.clock.runFor(60000);
  assert.deepEqual(await failure(), [reason, buttons]);
  await context.close();
});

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
    await line(page, "Getting ready");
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
    service.state.catalogLoading = true;
    const none = await open(own);
    // until the store knows that, the screen says nothing
    await none.page.waitForSelector(".up");
    assert.equal(
      await none.page.$$eval(".up-t, .up-p", (all) => all.map((e) => e.textContent).join("")),
      ""
    );
    service.state.catalogLoading = false;
    await none.page.waitForFunction(() => window.play);
    await play(none.page, "jellyfin", "done");
    while (!none.posts.length) await none.page.waitForTimeout(50);
    assert.deepEqual(none.posts, ["open nuvio"]);
    await none.page.waitForSelector(".up", { state: "detached" });
    await none.context.close();
  }
);

// ---- the store's own card ----

const app = (entryId, more = {}) => ({
  entryId,
  packageId: "Ts" + entryId,
  version: "1.1.0",
  counter: 1,
  status: "installed",
  policy: "ask",
  installedAt: "",
  updateVersion: "v1.2.0",
  ask: {},
  ...more
});
const card = (page) =>
  page.evaluate(() => ({
    title: document.querySelector(".ts-title").textContent,
    text: document.querySelector(".ts-text").textContent,
    buttons: [...document.querySelectorAll(".ts-button")].map((b) => b.textContent),
    focused: document.querySelector(".ts-button.f").textContent
  }));
/** Opens the store with these apps on the TV and waits for its card. */
async function asks(t, apps, options) {
  service.state.apps = apps;
  t.after(() => (service.state.apps = []));
  const opened = await open(options);
  t.after(() => opened.context.close());
  await opened.page.waitForSelector(".ts-plate.on");
  // keys do nothing until none has come for half a second
  await opened.page.waitForTimeout(600);
  return opened;
}
const cards = (page) => page.$$eval(".ts-offer", (all) => all.length);
const gone = (page) => page.waitForSelector(".ts-offer", { state: "detached" });
const sent = async (page, posts, count) => {
  for (let i = 0; i < 100 && posts.length < count; i += 1) await page.waitForTimeout(20);
  return posts;
};

test("one update: Later has the focus, and the page gets no key", { skip }, async (t) => {
  const { page, posts } = await asks(t, [app("nuvio"), app("jellyfin", { ask: null })]);
  assert.deepEqual(await card(page), {
    title: "Nuvio 1.2.0 is ready",
    text: "You can also update it later in My apps.",
    buttons: ["Update now", "Later"],
    focused: "Later"
  });
  const under = () => page.evaluate(() => document.querySelector("#root .f")?.id);
  const before = await under();
  for (const key of ["ArrowDown", "ArrowLeft", "ArrowRight"]) await page.keyboard.press(key);
  assert.equal(await under(), before);
  await page.keyboard.press("Enter");
  await gone(page);
  assert.deepEqual(await sent(page, posts, 1), ["asked nuvio"]);
  // it waits in My apps, with the dot on the tab
  assert.match(await page.getAttribute("#f-rail-my-apps", "aria-label"), /Update available/);
  // the keys are the page's again, and nothing more is asked this time
  await page.waitForTimeout(900);
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction((id) => document.querySelector("#root .f")?.id !== id, before);
  service.state.apps = [app("nuvio"), app("tizentube")];
  await play(page, "jellyfin", "done");
  await page.waitForTimeout(600);
  assert.equal(await cards(page), 0);
});

test("an update started elsewhere takes the card about that app away", { skip }, async (t) => {
  const { page, posts } = await asks(t, [app("nuvio"), app("jellyfin", { ask: null })]);
  // another app's update leaves it up
  await play(page, "jellyfin", "download");
  await page.waitForTimeout(400);
  assert.equal(await cards(page), 1);
  // the phone starts this one's
  await play(page, "nuvio", "download");
  await gone(page);
  assert.deepEqual(await sent(page, posts, 1), ["asked nuvio"]);
  // the keys are the page's again
  const before = await page.evaluate(() => document.querySelector("#root .f")?.id);
  await page.waitForTimeout(900);
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction((id) => document.querySelector("#root .f")?.id !== id, before);
});

test("a TV that begins to refuse installs: the card gives way to the step", { skip }, async (t) => {
  const { page } = await asks(t, [app("nuvio")]);
  const no = { takes: false, code: "SDB_CLOSED", restart: false, address: null };
  service.state.tv = no;
  t.after(() => delete service.state.tv);
  await page.evaluate((tv) => window.tell("tv", tv), no);
  await gone(page);
  await page.waitForSelector("#f-fr-later.f");
});

test("Update now updates the app and shows its page", { skip }, async (t) => {
  const { page, posts } = await asks(t, [app("nuvio")]);
  await page.keyboard.press("ArrowLeft");
  assert.equal((await card(page)).focused, "Update now");
  await page.keyboard.press("Enter");
  assert.deepEqual(await sent(page, posts, 2), ["asked nuvio", "update nuvio"]);
  await page.waitForFunction(() => /Catalogs and add-ons/.test(document.body.textContent));
});

test("the store's own update says that the store closes", { skip }, async (t) => {
  const { page } = await asks(t, [app("tizenshelf")]);
  const { title, text } = await card(page);
  assert.equal(title, "TizenShelf 1.2.0 is ready");
  assert.equal(text, "TizenShelf closes, updates and opens again.");
});

test("several updates: one card; all of them, the store's own last", { skip }, async (t) => {
  const apps = ["tizenshelf", "nuvio", "jellyfin"].map((id) => app(id));
  const { page, posts } = await asks(t, apps);
  assert.deepEqual(await card(page), {
    title: "3 updates are ready",
    text: "Nuvio, Jellyfin, TizenShelf",
    buttons: ["Update all", "Later"],
    focused: "Later"
  });
  assert.equal(await cards(page), 1);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  const ids = ["nuvio", "jellyfin", "tizenshelf"];
  assert.deepEqual(
    await sent(page, posts, 6),
    ids.flatMap((id) => ["asked " + id, "update " + id])
  );
});

test("an update that removes the app is never in Update all", { skip }, async (t) => {
  const replaced = app("nuvio", { version: "", otherKey: true });
  const { page, posts, context } = await asks(t, [replaced, app("jellyfin")]);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  assert.deepEqual(await sent(page, posts, 3), [
    "asked nuvio",
    "asked jellyfin",
    "update jellyfin"
  ]);
  await context.close();
  // asked about alone, Update now leads to the question
  const alone = await asks(t, [replaced]);
  await alone.page.keyboard.press("ArrowLeft");
  await alone.page.keyboard.press("Enter");
  await alone.page.waitForSelector("#f-app-replace-no.f");
  assert.deepEqual(alone.posts, ["asked nuvio"]);
});

test(
  "urgent: Update now has the focus, the reason is text, a held OK does not answer",
  { skip },
  async (t) => {
    const why = "Fixes a hole & more.";
    const apps = [app("nuvio"), app("jellyfin", { ask: { why } })];
    service.state.apps = apps;
    t.after(() => (service.state.apps = []));
    const { page, posts, context } = await open();
    t.after(() => context.close());
    await page.waitForSelector(".ts-plate.on");
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(80);
    }
    await page.keyboard.up("Enter");
    const shown = await card(page);
    assert.equal(shown.title, "Important update for Jellyfin");
    assert.equal(shown.text.replace(/[\u2068\u2069]/g, ""), why);
    assert.equal(shown.focused, "Update now");
    assert.deepEqual(posts, []);
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await gone(page);
    assert.deepEqual(await sent(page, posts, 1), ["asked jellyfin"]);
    // not again in this opening; again in the next
    await page.waitForTimeout(500);
    assert.equal(await cards(page), 0);
    await page.reload();
    await page.waitForSelector(".ts-plate.on");
  }
);

test(
  "a card whose styles did not come asked nothing: the next opening asks",
  { skip },
  async (t) => {
    service.state.apps = [app("nuvio")];
    t.after(() => (service.state.apps = []));
    const { page, posts, context, styled } = await open({ noStyle: true });
    t.after(() => context.close());
    await styled;
    await page.waitForTimeout(1000);
    assert.equal(await cards(page), 0);
    assert.deepEqual(posts, []);
    // and the page is not left dimmed
    const veils = () =>
      page.$$eval("body > div", (all) => all.filter((d) => d.style.zIndex === "98").length);
    assert.equal(await veils(), 0);
  }
);

test("no card for a person who has moved on, or who came for an app", { skip }, async (t) => {
  service.state.apps = [app("nuvio", { packageId: "TsNuvio123", updateVersion: null })];
  t.after(() => (service.state.apps = []));
  const offer = await open({ caller: "Elsewhere1.App", update: "TsNuvio123" });
  t.after(() => offer.context.close());
  service.state.apps = [app("jellyfin", { ask: null })];
  const { page, context } = await open();
  t.after(() => context.close());
  await atHome(page);
  service.state.apps = [app("jellyfin")];
  await page.keyboard.press("ArrowDown");
  for (const opened of [page, offer.page]) {
    await opened.waitForTimeout(700);
    await play(opened, "nuvio", "done");
    await opened.waitForTimeout(700);
    assert.equal(await cards(opened), 0);
  }
});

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
