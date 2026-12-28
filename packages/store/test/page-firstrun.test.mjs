import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeClock } from "./helpers.mjs";
import { settle, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { render } = require("preact-render-to-string");
// The screen gets there in its own time: each check waits for it rather than for a clock.
const sees = (el, pattern, what = String(pattern)) =>
  until(() => pattern.test(el.textContent), what + " is on screen");

test("first run asks when apps may update, tells the service, then opens Home", async () => {
  const { fakeDocument, fakeIo } = await import("./page-fake.mjs");
  const { sharedStore } = require("../build/page/state.js");
  const { focus } = require("../build/page/focus.js");
  const { router } = require("../build/page/router.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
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
    assert.match(box.textContent, /between 02:00 and 05:00/);
    await until(() => focus.current() === "fr-ask", "Ask me has focus");

    // one press answers: the policy is saved, first run is done, and Home opens by itself
    const posts = () =>
      fake.log.requests
        .filter((r) => r[0] === "POST" && !r[1].startsWith("/icon/"))
        .map((r) => [r[1], r[3]]);
    await press("fr-auto");
    focus.select(); // (a second press while it leaves does nothing)
    await until(() => router.current().name === "home", "the router is on home");
    assert.deepEqual(posts(), [
      ["/settings", { firstRunDone: true }],
      ["/settings", { defaultPolicy: "auto" }]
    ]);
    preact.render(null, box);
    await settle();
  } finally {
    store.stop();
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

const no = { takes: false, code: "SDB_CLOSED", restart: false, address: null };

test("first run asks about Developer mode next while the TV refuses the store", async (context) => {
  const { fakeDocument, fakeIo } = await import("./page-fake.mjs");
  const { createStore, replaceShared } = require("../build/page/state.js");
  const { focus } = require("../build/page/focus.js");
  const { router } = require("../build/page/router.js");
  const { t } = require("../build/page/i18n.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
  const press = async (id) => {
    await until(() => focus.set(id), id + " is on screen");
    focus.select();
    await settle();
  };
  const fake = fakeIo();
  Object.assign(fake.state, {
    settings: { quietStart: "02:00", quietEnd: "05:00", firstRunDone: false },
    tv: no
  });
  const request = fake.io.request;
  let asked = 0;
  let answer = () => Promise.reject(new Error("no answer"));
  fake.io.request = (method, path, ...rest) => {
    if (path !== "/tv") return request(method, path, ...rest);
    asked += 1;
    return answer().then((body) => ({ status: 200, body }));
  };
  const saved = () => fake.log.requests.filter((r) => r[1] === "/settings").map((r) => r[3]);
  const done = () => saved().some((patch) => patch.firstRunDone);
  const clock = fakeClock(context, ["setInterval"]);
  const store = createStore(fake.io);
  replaceShared(store);
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  const draw = async () => {
    const box = globalThis.document.createElement("div");
    router.go("first-run");
    preact.render(preact.h(FirstRun), box);
    await settle();
    return box;
  };
  try {
    store.start();
    await until(() => store.view().status === "ready", "the store is connected");
    const tv = await draw();
    await press("fr-ask");
    await sees(tv, new RegExp(t("tv.title")));
    assert.match(tv.textContent, /127\.0\.0\.1/);
    assert.ok(!done(), "not done while the TV refuses");
    // Its address right, the TV still refuses: the restart comes first.
    fake.state.tv = { ...no, restart: true };
    fake.events().handler({ type: "tv", data: fake.state.tv });
    await sees(tv, new RegExp(t("tv.again").replace("?", "\\?")));
    assert.ok(tv.textContent.indexOf(t("tv.step4")) < tv.textContent.indexOf(t("tv.step1")));
    clock.tick(5000); // no answer: the step stays
    await settle();
    await sees(tv, new RegExp(t("tv.title")));
    // Then, by itself, the step ends.
    asked = 0;
    let settleAsk;
    answer = () => new Promise((resolve) => (settleAsk = resolve));
    clock.tick(15000);
    await settle();
    assert.equal(asked, 1, "one question at a time");
    fake.state.tv = { takes: true };
    settleAsk(fake.state.tv);
    await sees(tv, new RegExp(t("firstrun.ready")));
    await until(done, "first run is done");
    await until(() => router.current().name === "home", "the router is on home");
    preact.render(null, tv);
    clock.tick(15000);
    await settle();
    assert.equal(asked, 1, "nothing asks a TV that takes the store");
    // Not now goes Home too, the TV still refusing
    fake.state.tv = no;
    fake.events().handler({ type: "tv", data: no });
    fake.log.requests.length = 0;
    const again = await draw();
    await press("fr-ask");
    await sees(again, new RegExp(t("tv.title")));
    assert.ok(!done());
    await press("fr-later");
    await until(() => router.current().name === "home", "the router is on home");
    assert.ok(done());
    preact.render(null, again);
    await settle();
  } finally {
    store.stop();
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("the store opens on the TV's step at each start while the TV refuses it", async () => {
  const { fakeIo } = await import("./page-fake.mjs");
  const { createStore } = require("../build/page/state.js");
  const { router } = require("../build/page/router.js");
  for (const [atStart, later, opens] of [
    [no, undefined, "first-run"],
    [null, no, "first-run"], // known a moment after the page started
    [null, { takes: true }, "home"],
    [{ takes: true }, no, "first-run"], // what the service knew was old
    [{ takes: true }, null, "home"]
  ]) {
    router.go("home");
    const fake = fakeIo();
    fake.state.tv = atStart;
    const store = createStore(fake.io);
    store.start();
    await until(() => store.view().status === "ready", "the store is connected");
    if (later) {
      fake.state.tv = later;
      fake.events().handler({ type: "tv", data: later });
    }
    const what = JSON.stringify([atStart, later]);
    assert.equal(router.current().name, opens, what);
    assert.deepEqual(router.current().params, opens === "home" ? {} : { tv: "1" }, what);
    store.stop();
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
  const { fakeDocument } = await import("./page-fake.mjs");
  const { focus } = require("../build/page/focus.js");
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  const box = globalThis.document.createElement("div");
  preact.render(preact.h(FirstRun), box);
  await until(() => focus.current() === "fr-auto", "the saved answer has the focus");
  preact.render(null, box);
  delete globalThis.document;
  delete globalThis.getComputedStyle;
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
  // right after an update the old service answers first, then the new one, which has not read its
  // catalog yet: the answer that has it opens what is new
  globalThis.window = { tizen: { application: { getAppInfo: () => ({ version: "0.11.0" }) } } };
  router.go("home");
  const fake = fakeIo();
  fake.state.apps = [{ entryId: "tizenshelf", version: "0.10.1" }];
  fake.state.catalog = { entries: [self(lines)] };
  fake.state.settings = { firstRunDone: false, newShown: "" };
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is connected");
  assert.equal(router.current().name, "home");
  fake.state.apps = [{ entryId: "tizenshelf", version: "0.11.0" }];
  fake.state.settings = { firstRunDone: true, newShown: "" };
  fake.state.catalog = null;
  fake.events().onError();
  await until(() => store.view().state.settings.firstRunDone, "the new service answers");
  assert.equal(router.current().name, "home");
  fake.state.catalog = { entries: [self(lines)] };
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => router.current().name === "whats-new", "what is new opens");
  store.stop();
  delete globalThis.window;
});
