import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { render } = require("preact-render-to-string");
// The screen gets there in its own time: each check waits for it rather than for a clock.
const sees = (el, pattern, what = String(pattern)) =>
  until(() => pattern.test(el.textContent), what + " is on screen");
const equals = (read, expected, what) =>
  until(() => isDeepStrictEqual(read(), expected), what + " is " + JSON.stringify(expected));

test("first run asks when apps may update, tells the service, then opens Home", async () => {
  const { fakeDocument, fakeIo } = await import("./page-fake.mjs");
  const { sharedStore } = require("../build/page/state.js");
  const { focus } = require("../build/page/focus.js");
  const { router } = require("../build/page/router.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
  const settle = () => new Promise((r) => setTimeout(r, 60));
  // Items register with the focus engine once drawn (an effect, a frame later).
  const press = async (id) => {
    await until(() => focus.set(id), id + " is on screen");
    focus.select();
    await settle();
  };

  const fake = fakeIo();
  Object.assign(fake.state, {
    certificate: { present: false },
    settings: { quietStart: "02:00", quietEnd: "05:00" }
  });
  const store = sharedStore(fake.io);
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  try {
    // no state yet: nothing (the shell shows its splash meanwhile)
    assert.equal(render(preact.h(FirstRun)), "");
    await until(() => store.view().status === "ready", "the store is connected"); // extras are wired
    const box = globalThis.document.createElement("div");
    preact.render(preact.h(FirstRun), box);
    await settle();
    // one question, no welcome, no steps counted
    await sees(box, /When may apps update\?/);
    assert.doesNotMatch(box.textContent, /Welcome/);
    assert.equal(box.querySelectorAll(".os-prog").length, 0);
    await until(() => focus.current() === "fr-next", "Continue has focus");

    // what the page asked the service to do (not the drawings it gives the store to keep)
    const posts = () =>
      fake.log.requests
        .filter((r) => r[0] === "POST" && !r[1].startsWith("/icon/"))
        .map((r) => [r[1], r[3]]);
    await press("fr-qs-p");
    await equals(() => posts().at(-1), ["/settings", { quietStart: "02:30" }], "the last post");
    await press("fr-qe-m");
    await equals(() => posts().at(-1), ["/settings", { quietEnd: "04:30" }], "the last post");
    await press("fr-pol-auto");
    await equals(() => posts().at(-1), ["/settings", { defaultPolicy: "auto" }], "the last post");

    await press("fr-next");
    await equals(() => posts().at(-1), ["/settings", { firstRunDone: true }], "the last post");
    await until(() => router.current().name === "home", "the router is on home");
    preact.render(null, box);
    await settle();
  } finally {
    store.stop();
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("first run asks about Developer mode next while the TV refuses the store", async () => {
  const { fakeDocument } = await import("./page-fake.mjs");
  const { sharedStore } = require("../build/page/state.js");
  const { focus } = require("../build/page/focus.js");
  const { router } = require("../build/page/router.js");
  const { t } = require("../build/page/i18n.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const press = async (id) => {
    await until(() => focus.set(id), id + " is on screen");
    focus.select();
    await settle();
  };
  // the page's one store, as the test above left it
  const store = sharedStore();
  const live = store.view();
  const sent = [];
  const setSettings = live.api.setSettings;
  live.api.setSettings = async (patch) => {
    sent.push(patch);
  };
  const health = live.api.health;
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  const draw = async () => {
    const box = globalThis.document.createElement("div");
    preact.render(preact.h(FirstRun), box);
    await settle();
    return box;
  };
  try {
    live.state.health = { ok: false, problems: 2, tv: false };
    let answer = () => Promise.reject(new Error("no answer"));
    live.api.health = () => answer();
    router.go("first-run");
    const tv = await draw();
    await press("fr-next");
    await sees(tv, new RegExp(t("tv.title")));
    assert.match(tv.textContent, /127\.0\.0\.1/);
    await press("fr-tv-check"); // no answer: the step stays
    const ready = live.api;
    live.api = null; // nor before the store is ready
    await press("fr-tv-check");
    live.api = ready;
    await sees(tv, new RegExp(t("tv.title")));
    // the TV takes the connection again: setup is done
    answer = async () => [
      { id: "developer-mode", ok: true, detail: "" },
      { id: "install-service", ok: true, detail: "" }
    ];
    await press("fr-tv-check");
    await until(() => router.current().name === "home", "the router is on home");
    assert.deepEqual(sent.at(-1), { firstRunDone: true });
    preact.render(null, tv);
    await settle();
    // Its address right, the TV still refuses: the restart comes first. Then, by itself, the step ends.
    live.state.health = { ok: false, problems: 1, tv: false, restart: true };
    answer = () => Promise.reject(new Error("no answer"));
    router.go("first-run");
    mock.timers.enable({ apis: ["setInterval"] });
    const waits = await draw();
    await press("fr-next");
    await sees(waits, new RegExp(t("tv.again").replace("?", "\\?")));
    assert.ok(waits.textContent.indexOf(t("tv.step4")) < waits.textContent.indexOf(t("tv.step1")));
    let asked = 0;
    let settleAsk;
    answer = () => {
      asked += 1;
      return new Promise((resolve) => (settleAsk = resolve));
    };
    mock.timers.tick(15000);
    assert.equal(asked, 1, "one question at a time");
    settleAsk([
      { id: "developer-mode", ok: true, code: "dev-on" },
      { id: "install-service", ok: true, code: "service-ok" }
    ]);
    await until(() => router.current().name === "home", "the router is on home");
    preact.render(null, waits);
    await settle();
    mock.timers.tick(15000);
    assert.equal(asked, 1, "nothing asks once the step is gone");
    mock.timers.reset();
    delete live.state.health.restart;
    // Continue on the step goes Home too, the TV still refusing
    answer = () => Promise.reject(new Error("no answer"));
    router.go("first-run");
    const again = await draw();
    await press("fr-next");
    await sees(again, new RegExp(t("tv.title")));
    sent.length = 0;
    await press("fr-next");
    await until(() => router.current().name === "home", "the router is on home");
    assert.deepEqual(sent, [{ firstRunDone: true }]);
    preact.render(null, again);
    await settle();
  } finally {
    live.api.health = health;
    live.api.setSettings = setSettings;
    delete live.state.health;
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("the store opens first run at start until it is finished, and Home after", async () => {
  const { fakeIo } = await import("./page-fake.mjs");
  const { createStore } = require("../build/page/state.js");
  const { router } = require("../build/page/router.js");
  for (const [done, opens] of [
    [false, "first-run"],
    [true, "home"]
  ]) {
    router.go("home");
    const fake = fakeIo();
    fake.state.settings = { firstRunDone: done };
    const store = createStore(fake.io);
    store.start();
    await until(() => store.view().status === "ready", "the store is connected");
    assert.equal(router.current().name, opens, "firstRunDone " + done);
    store.stop();
  }
});

test("first run's choice for new apps starts on the one saved", async () => {
  const { fakeIo } = await import("./page-fake.mjs");
  const { createStore, replaceShared } = require("../build/page/state.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
  const fake = fakeIo();
  fake.state.settings = { quietStart: "02:00", quietEnd: "05:00", defaultPolicy: "auto" };
  const store = createStore(fake.io);
  replaceShared(store);
  store.start();
  await until(() => store.view().status === "ready", "the store is connected");
  const picked = render(preact.h(FirstRun)).match(/<[^>]*class="os-tab on"[^>]*>/g);
  assert.equal(picked?.length, 1);
  assert.match(picked[0], /id="f-fr-pol-auto"/);
  store.stop();
});

test("what is new opens once per version, only with its changes", async () => {
  const { fakeIo } = await import("./page-fake.mjs");
  const { createStore, replaceShared } = require("../build/page/state.js");
  const { router, screenFor } = require("../build/page/router.js");
  require("../build/page/screens/index.js");
  const preact = require("preact");
  const self = (changes) => ({
    id: "tizenshelf",
    name: "TizenShelf",
    source: { type: "github-release", repo: "tizenshelf/tizenshelf", tag: "v0.11.0", asset: "x" },
    ...(changes === undefined ? {} : { changes })
  });
  const start = async (changes, shown, firstRunDone = true) => {
    router.go("home");
    const fake = fakeIo();
    fake.state.apps = [{ entryId: "tizenshelf", version: "0.11.0" }];
    fake.state.catalog = { entries: [self(changes)] };
    fake.state.settings = { firstRunDone, newShown: shown };
    const store = createStore(fake.io);
    store.start();
    await until(() => store.view().status === "ready", "the store is connected");
    const saved = fake.log.requests.filter((r) => r[1] === "/settings").map((r) => r[3]);
    return { store, opens: router.current().name, saved };
  };
  const lines = "- Cancel an install.\n- <b>Help</b> on your phone.";
  const first = await start(lines, "");
  assert.equal(first.opens, "whats-new");
  assert.deepEqual(first.saved, [{ newShown: "0.11.0" }]);
  // the lines are text: a tag in them is shown as written, never made into markup
  replaceShared(first.store);
  const html = render(preact.h(() => screenFor("whats-new").render({})));
  assert.match(html, /New in TizenShelf/);
  assert.match(html, /&lt;b>Help&lt;\/b> on your phone\./);
  assert.doesNotMatch(html, /<b>/);
  first.store.stop();
  for (const [changes, shown, done, opens] of [
    [lines, "0.11.0", true, "home"], // shown before
    [undefined, "", true, "home"], // nothing new said
    [lines, "", false, "first-run"] // a fresh install: first run, and nothing new later
  ]) {
    const again = await start(changes, shown, done);
    assert.equal(again.opens, opens, JSON.stringify([changes, shown, done]));
    assert.deepEqual(again.saved, opens === "first-run" ? [{ newShown: "0.11.0" }] : []);
    again.store.stop();
  }
});
