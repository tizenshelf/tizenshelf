// The whole page as the TV runs it: the Shell mounted in a document, the remote's keys installed,
// every screen reached by route and driven by key presses. One store and one router for the file,
// so the tests run in order and each starts by going to its screen.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { fakeDocument, fakeIo, settle, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
const { h } = preact;

// A page opened with ?dev (search.tsx reads it once, when it loads).
globalThis.location = { search: "?x=1&dev" };
// pictures load only in the screenshot strip's test (a screenshot joins the page once loaded)
let shotsLoad = false;
// the bar's tabs stand side by side, so Left and Right move along them (every other box is at 0,0)
const TABS = ["f-rail-home", "f-rail-my-apps", "f-rail-search", "f-rail-settings"];
const doc = fakeDocument((el) => {
  Object.defineProperty(el, "offsetLeft", {
    get: () => 100 * (TABS.indexOf(el.attributes.id) + 1)
  });
  if (el.localName !== "img") return;
  let src = "";
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (value) => {
      src = value;
      if (!shotsLoad || !/\/s\d\.shot1\.jpg$/.test(value)) return;
      setTimeout(() => {
        el.complete = true;
        el.naturalWidth = 1;
        el.onload?.();
      }, 1);
    }
  });
});
const proto = Object.getPrototypeOf(doc.body);
proto.contains = function (node) {
  for (let n = node; n; n = n.parentNode) if (n === this) return true;
  return false;
};
// Every class any screen sets, for the last test.
const classes = new Set();
const setAttribute = proto.setAttribute;
proto.setAttribute = function (key, value) {
  if (key === "class") for (const name of String(value).split(" ")) classes.add(name);
  setAttribute.call(this, key, value);
};
Object.defineProperty(proto, "className", {
  get() {
    return this.getAttribute("class") ?? "";
  },
  set(value) {
    this.setAttribute("class", value);
  }
});
const keyListeners = [];
const launched = [];
let exits = 0;
globalThis.document = doc;
globalThis.window = {
  addEventListener: (type, fn) => {
    keyListeners.push(fn);
  },
  removeEventListener: (type, fn) => keyListeners.splice(keyListeners.indexOf(fn), 1),
  tizen: {
    tvinputdevice: { registerKeyBatch: (keys) => launched.push(["keys", keys]) },
    application: {
      getCurrentApplication: () => ({ exit: () => (exits += 1) }),
      launch: (id) => {
        launched.push(["launch", id]);
      }
    }
  }
};
globalThis.getComputedStyle = () => ({
  paddingTop: "0",
  paddingBottom: "0",
  direction: "ltr",
  fontSize: "60px"
});

require("../build/page/screens/index.js");
const { sharedStore } = require("../build/page/state.js");
const { artNow } = require("../build/page/art.js");
const { focus } = require("../build/page/focus.js");
const { router } = require("../build/page/router.js");
const { installKeys } = require("../build/page/keys.js");
const { followFocus, scrollFirst } = require("../build/page/scroll.js");
const { Shell } = require("../build/page/shell.js");
const { linkPhones } = require("../build/page/phone-link.js");
const { t } = require("../build/page/i18n.js");
// (a card's picture waits for it; set after Preact loads, which then keeps its timer)
globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
globalThis.cancelAnimationFrame = clearTimeout;

const entry = (id, badge, extra = {}) => ({
  id,
  name: id.toUpperCase(),
  summary: "Summary of " + id,
  category: "video",
  kind: "wgt",
  source: { type: "github-release", repo: "a/" + id, ownerId: 1, tag: "v1.0.0", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 1024 },
  author: { name: "Ann", confirmed: true },
  badge,
  privileges: [],
  hosts: ["example.com"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" },
  ...extra
});
const app = (entryId, extra = {}) => ({
  entryId,
  packageId: entryId + "pkg",
  version: "1.0.0",
  counter: 1,
  status: "installed",
  policy: "auto",
  installedAt: "2026-12-01T20:58:00Z",
  updateVersion: null,
  ...extra
});

const fake = fakeIo();
const failing = new Set();
const replies = {};
/** Paths whose answer waits for the promise here (a slow service). */
const held = {};
const request = fake.io.request;
fake.io.request = async (method, path, token, body) => {
  if (Object.hasOwn(held, path)) {
    fake.log.requests.push([method, path, token, body]);
    await held[path];
    return { status: 200, body: { ok: true } };
  }
  if (Object.hasOwn(replies, path)) {
    fake.log.requests.push([method, path, token, body]);
    return { status: 200, body: replies[path] };
  }
  if (failing.has(path)) {
    fake.log.requests.push([method, path, token, body]);
    return { status: 500, body: { code: "SOMETHING_ODD", message: "odd" } };
  }
  return request(method, path, token, body);
};
const setState = (patch) => {
  for (const key of Object.keys(fake.state)) delete fake.state[key];
  Object.assign(
    fake.state,
    {
      apps: [],
      queue: [],
      catalog: { entries: [], fetchedAt: "", expires: "", stale: false },
      settings: {
        quietStart: "23:30",
        quietEnd: "07:00",
        language: "en",
        unreviewed: false,
        firstRunDone: true
      },
      certificate: { present: false, deviceIds: [], signsApps: false },
      health: null
    },
    patch
  );
};
setState({});
const store = sharedStore(fake.io);
linkPhones();
installKeys({ focus, router, scroll: (dir) => scrollFirst(focus, dir) });
followFocus(focus);
const root = doc.body.appendChild(doc.createElement("div"));

// what the page asked the service to do (not the drawings it gives the store to keep)
const posts = () =>
  fake.log.requests
    // (not the drawings the page gives the store to keep, nor the QR codes it asks it to work out)
    .filter((r) => r[0] === "POST" && !r[1].startsWith("/icon/") && r[1] !== "/qr")
    .map((r) => [r[1], r[3]]);
let prevented = 0;
/** A remote key: the window's capturing listeners first, then the page's own on the document. */
function hit(code) {
  goesDown(code);
  doc.dispatch("keyup", { keyCode: code });
}
/** A key held for a second, on a remote that marks its repeats or on one that does not. */
async function hold(code, marked) {
  for (let i = 0; i < 7; i += 1) {
    goesDown(code, marked && i > 0);
    await settle();
  }
  doc.dispatch("keyup", { keyCode: code });
}
function goesDown(code, repeat = false) {
  let stopped = false;
  const event = {
    keyCode: code,
    repeat,
    stopPropagation: () => (stopped = true),
    preventDefault: () => (prevented += 1)
  };
  for (const fn of keyListeners.slice()) fn(event);
  if (!stopped) doc.dispatch("keydown", event);
}
async function key(code) {
  hit(code);
  await settle();
}
/**
 * Runs `act` in the turn the next screen change happens in, once the page has drawn the screen:
 * before a frame, a timer or an effect after a paint, where the browser's next key would come.
 * Resolves with what `act` returns.
 */
function atOpening(act) {
  return new Promise((resolve) => {
    const off = router.subscribe(() => {
      off();
      void Promise.resolve()
        .then(() => Promise.resolve())
        .then(() => {
          resolve(act());
        });
    });
  });
}
/** Focuses an item once it is on screen and presses OK on it. */
async function press(id) {
  await until(() => focus.set(id), id + " is on screen");
  await key(13);
}
/** Gives the service a new snapshot and lets the page fetch it (an event refreshes it). */
async function refresh(patch) {
  setState(patch);
  const reads = stateReads();
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => stateReads() > reads, "the page fetched the new state");
  await settle();
}
async function go(name, params) {
  router.go(name, params);
  await settle();
}
const stateReads = () => fake.log.requests.filter((r) => r[1] === "/state").length;
// (what is on the frame: Home waits beside it while another screen shows, and draws again as it returns)
const wordsOf = (node) => {
  if (node.nodeType === 3) return node.data;
  if (node.getAttribute?.("data-held") === "1") return "";
  return node.childNodes.map(wordsOf).join("");
};
const text = () => wordsOf(root);
// Each check waits for the page to get there: renders, effects and refreshes take their own time.
const has = (words) => until(() => text().includes(words), words + " is on screen");
const shows = (pattern) => until(() => pattern.test(text()), pattern + " is on screen");
const posted = (expected) =>
  until(
    () => isDeepStrictEqual(posts().at(-1), expected),
    "the page posted " + JSON.stringify(expected)
  );
const on = (name, params) =>
  until(
    () =>
      router.current().name === name &&
      (!params || isDeepStrictEqual(router.current().params, params)),
    "the router is on " + name
  );
const focused = async (id) => {
  await until(() => focus.current() === id, id + " has focus").catch((error) => {
    throw new Error(error.message + ": " + focus.current() + " has it", { cause: error });
  });
};
/**
 * Waits until `item`, which focusing `from` draws, has registered (an effect, after a paint), then
 * puts focus back on `from`: the key pressed next meets a page at rest. A late refresh may draw the
 * screen again and move focus, so `from` is focused again until `item` is there.
 */
async function reach(item, from) {
  await until(() => focus.set(item) || (focus.set(from) && false), item + " is on screen");
  focus.set(from);
}

// (never Mute or volume: a long press on Mute is the TV's accessibility shortcut)
test("the page starts, asks Tizen for the colour and number keys and draws Home", async () => {
  // Before the service answers, a screen draws nothing (the Shell shows the splash instead).
  const { render } = require("preact-render-to-string");
  const { screenFor } = require("../build/page/router.js");
  for (const name of ["home", "app", "my-apps", "search", "settings"]) {
    assert.equal(render(screenFor(name).render({ id: "x" })), "", name);
  }
  preact.render(h(Shell), root);
  await until(() => store.view().status === "ready", "the page is ready");
  assert.deepEqual(launched.shift(), ["keys", [..."0123456789"]]);
  await has(t("home.emptyTitle"));
});

test("Home with no catalog offers a retry and the health checks", async () => {
  replies["/health"] = [
    { id: "catalog", ok: false, code: "catalog-none", fix: "refresh-catalog" },
    { id: "certificate", ok: false, code: "cert-expired", fix: "renew-certificate" },
    { id: "brand-new-check", ok: true, code: "brand-new-check" }
  ];
  // a slow download: the line says so under the buttons, a second press does not ask again
  let answer;
  held["/catalog/refresh"] = new Promise((resolve) => (answer = resolve));
  await press("home-retry");
  await posted(["/catalog/refresh", undefined]);
  await has(t("home.refreshing"));
  const asked = posts().length;
  await press("home-retry");
  assert.equal(posts().length, asked);
  delete held["/catalog/refresh"];
  answer();
  await until(() => !text().includes(t("home.refreshing")), "the line is gone");
  await press("home-health");
  await on("settings", { pane: "health" });
  await settle();
  // the health pane: a check the page has no name for shows its id
  await shows(/1 of 3|brand-new-check/);
  await has(t("health.catalog-none"));
  await press("set-fix-catalog");
  await posted(["/catalog/refresh", undefined]);
  // a certificate is renewed from the installer: the row says so, there is no button
  await has(t("settings.cert.renewHow"));
  assert.equal(doc.getElementById("f-set-fix-certificate"), null);
});

test("a listed app nobody reviewed asks first, from Home and from its page", async () => {
  const wild = entry("wild", "community");
  await refresh({
    apps: [],
    catalog: { entries: [wild], fetchedAt: "", expires: "", stale: false },
    settings: { quietStart: "23:30", quietEnd: "07:00", language: "en", unreviewed: true }
  });
  const before = posts().length;
  await go("home");
  await press("home-primary");
  await on("app", { id: "wild", ask: "1" });
  await until(() => focus.set("app-confirm-cancel"), "the warning is up");
  await press("app-confirm-cancel");
  await on("home");
  await go("app", { id: "wild" });
  await press("app-primary");
  await until(() => focus.set("app-confirm-cancel"), "the page asks too");
  assert.ok(
    !posts()
      .slice(before)
      .some((c) => c[0] === "/install"),
    "nothing installed unasked"
  );
  await press("app-confirm-install");
  await posted(["/install", { entryId: "wild" }]);
});

test("Home asks before an app any device can reach, as its page does", async () => {
  const open = { ...entry("open", "reviewed"), effects: ["listens"] };
  await refresh({
    apps: [],
    catalog: { entries: [open], fetchedAt: "", expires: "", stale: false }
  });
  const before = posts().length;
  await go("home");
  await press("home-primary");
  await until(() => focus.set("app-confirm-cancel"), "the question is up");
  assert.ok(
    !posts()
      .slice(before)
      .some((c) => c[0] === "/install")
  );
});

test("an update that removes the app asks first, wherever it starts", async () => {
  const old = app("old", { version: "1.0.0", updateVersion: "2.0.0", otherKey: true });
  const catalog = { entries: [entry("old", "reviewed")], fetchedAt: "", expires: "", stale: false };
  await refresh({ apps: [old], catalog });
  const before = posts().length;
  const updates = () =>
    posts()
      .slice(before)
      .filter((c) => c[0] === "/update");
  for (const [screen, button] of [
    ["home", "home-primary"],
    ["my-apps", "row-old"],
    ["app", "app-primary"]
  ]) {
    await go(screen, screen === "app" ? { id: "old" } : {});
    if (screen === "my-apps") await has("Update ready. It needs your OK.");
    await press(button);
    await focused("app-replace-no");
    await has("This deletes the app's data on the TV, such as its sign-ins.");
    await press("app-replace-no");
    await focused(button);
  }
  assert.deepEqual(updates(), []);
  await press("app-primary");
  await press("app-replace-yes");
  await posted(["/update", { entryId: "old", replace: true }]);
  assert.equal(updates().length, 1);
});

test("an app of an unknown version is told as installed, and its page can install it again", async () => {
  const old = app("old", { version: "", updateVersion: null, otherKey: true });
  const catalog = { entries: [entry("old", "reviewed")], fetchedAt: "", expires: "", stale: false };
  await refresh({ apps: [old], catalog });
  for (const screen of ["home", "my-apps"]) {
    await go(screen);
    await has("Installed");
    await has("Open");
    assert.ok(!/Update/.test(text().replace("Updates", "")), text());
  }
  await go("app", { id: "old" });
  await has("An earlier TizenShelf installed it. Its updates need a new install.");
  await focused("app-primary");
  const before = posts().length;
  await press("app-again");
  await has("The TV takes a new copy only once that one is removed.");
  await press("app-replace-yes");
  await posted(["/update", { entryId: "old", replace: true }]);
  // signed with the store's own key: nothing to ask
  await refresh({ apps: [{ ...old, otherKey: undefined }], catalog });
  await go("app", { id: "old" });
  await has("On this TV");
  await press("app-again");
  await posted(["/update", { entryId: "old" }]);
  assert.equal(
    posts()
      .slice(before)
      .filter((c) => c[0] === "/update").length,
    2
  );
});

test("Back from a screen that a row's sheet opened comes to that row", async () => {
  const catalog = { entries: [entry("old", "reviewed")], fetchedAt: "", expires: "", stale: false };
  const apps = [app("old"), app("tizenshelf")];
  for (const [item, screen] of [
    ["sheet-page", "app"],
    ["sheet-remove", "settings"]
  ]) {
    await refresh({ apps, catalog });
    await go("my-apps");
    await reach("act-tizenshelf:more", "row-tizenshelf");
    await press("act-tizenshelf:more");
    await press(item);
    await on(screen);
    while (router.current().name === screen) router.back();
    await focused("row-tizenshelf");
  }
});

test("an update refused for its key opens the question, no failure", async () => {
  const catalog = { entries: [entry("old", "reviewed")], fetchedAt: "", expires: "", stale: false };
  const refusal = { old: { kind: "install", code: "INSTALL_REFUSED_AUTHOR" } };
  const found = app("old", { version: "", updateVersion: null, otherKey: true });
  for (const [screen, button] of [
    ["home", "home-primary"],
    ["app", "app-primary"]
  ]) {
    // the store has not found the app yet: the button says Install
    await refresh({ apps: [], catalog, failures: {} });
    await go(screen, screen === "app" ? { id: "old" } : {});
    await press(button);
    await posted(["/install", { entryId: "old" }]);
    await refresh({ apps: [found], catalog, failures: refusal });
    await focused("app-replace-no");
    await press("app-replace-no");
    await focused(button);
    assert.ok(!text().includes(t("fail.title")));
  }
  await refresh({ failures: {} });
});

test("Back in an install's question goes where the install began, and keeps its failure", async () => {
  const catalog = {
    entries: [entry("risky", "community")],
    fetchedAt: "",
    expires: "",
    stale: false
  };
  await refresh({
    apps: [],
    catalog,
    settings: { quietStart: "23:30", quietEnd: "07:00", language: "en", unreviewed: true }
  });
  await go("home");
  fake.events().handler({
    type: "queue",
    data: { entryId: "risky", kind: "install", step: "failed", code: "FETCH_FAILED" }
  });
  await has(t("start.retry"));
  await press("home-primary");
  await focused("app-confirm-cancel");
  await key(10009);
  await on("home");
  await focused("home-primary");
  await has(t("fail.title"));
  // begun on its page, it stays there, also with the button
  await go("app", { id: "risky" });
  for (const no of [() => key(10009), () => press("app-confirm-cancel")]) {
    await press("app-primary");
    await focused("app-confirm-cancel");
    await no();
    await focused("app-primary");
    await has(t("fail.title"));
    await has(t("report.title"));
  }
  // the yes runs it: the failure is over
  await press("app-primary");
  await press("app-confirm-install");
  await posted(["/install", { entryId: "risky" }]);
  await until(() => !text().includes(t("fail.title")), "the failure went");
});

test("Voice Guide hears of an install only when one ended", async () => {
  const catalog = { entries: [entry("new", "reviewed")], fetchedAt: "", expires: "", stale: false };
  const ends = [
    [{ apps: [] }, "NEW installed", false],
    [{ apps: [app("new")] }, "NEW installed", true]
  ];
  for (const [end, words, heard] of ends) {
    await refresh({ catalog });
    await go("app", { id: "new" });
    const job = { entryId: "new", kind: "install", reason: "user", state: "running" };
    await refresh({ catalog, queue: [{ ...job, step: "download" }] });
    await has("Downloading");
    await refresh({ ...end, catalog });
    await until(() => !text().includes("Downloading"), "the job ended");
    await settle();
    assert.equal(text().includes(words), heard);
  }
});

test("the store goes only once the apps that go with it are gone", async () => {
  const own = app("tizenshelf");
  const apps = [own, app("a"), app("b")];
  const removed = () =>
    posts()
      .filter((c) => c[0] === "/remove")
      .map((c) => c[1].entryId);
  const job = (entryId) => ({ entryId, kind: "remove", reason: "user", state: "running" });
  await refresh({ apps });
  await go("settings", { pane: "remove" });
  const before = removed().length;
  await press("rm-apps");
  await press("rm-yes");
  await has(t("app.step.remove"));
  await refresh({ apps: [own, app("b")], queue: [job("b")] });
  assert.deepEqual(removed().slice(before), ["a", "b"]);
  // the TV keeps one: the store stays with it, and Remove can be pressed again
  await refresh({ apps: [own, app("b")] });
  await until(() => !text().includes(t("app.step.remove")), "nothing is removed any more");
  assert.deepEqual(removed().slice(before), ["a", "b"]);
  await press("rm-yes");
  await refresh({ apps: [own] });
  await until(() => removed().at(-1) === "tizenshelf", "the store goes last");
  // also when the person left the page meanwhile
  await refresh({ apps: [own, app("c")] });
  await until(() => !text().includes(t("app.step.remove")), "Remove can be pressed again");
  const more = removed().length;
  await press("rm-yes");
  await until(() => removed().length > more, "the app goes first");
  await refresh({ apps: [own, app("c")], queue: [job("c")] });
  await go("home");
  await refresh({ apps: [own] });
  await until(() => removed().at(-1) === "tizenshelf", "and the store after it");
  await go("settings", { pane: "remove" });
  // its job ends a moment before the removal screen covers the page: the word stays
  const ends = (step) => ({
    type: "queue",
    data: { entryId: "tizenshelf", kind: "remove", step }
  });
  fake.events().handler(ends("queued"));
  await has(t("app.step.remove"));
  fake.events().handler(ends("done"));
  await refresh({ apps: [own] });
  await refresh({ apps: [own] });
  assert.ok(text().includes(t("app.step.remove")));
  // in sight again, the store is still there: Remove can be pressed again
  doc.dispatch("visibilitychange", {});
  await until(() => !text().includes(t("app.step.remove")), "the word went");
  // its removal failed: the screen says so
  await refresh({ apps: [own] });
  fake.events().handler({
    type: "queue",
    data: { entryId: "tizenshelf", kind: "remove", step: "failed", code: "SDB_TIMEOUT" }
  });
  await has("It was not removed. The TV did not answer in time.");
});

test("a failed repair is no install to try again: the app opens", async () => {
  const catalog = {
    entries: [entry("mine", "reviewed")],
    fetchedAt: "",
    expires: "",
    stale: false
  };
  await refresh({ apps: [app("mine")], catalog });
  await go("app", { id: "mine" });
  fake.events().handler({
    type: "queue",
    data: { entryId: "mine", kind: "repair", step: "failed", code: "HASH_MISMATCH" }
  });
  await has(t("fail.title"));
  await press("app-primary");
  await posted(["/open", { entryId: "mine" }]);
});

test("a removed app that did not install again says so and offers it", async () => {
  const catalog = { entries: [entry("old", "reviewed")], fetchedAt: "", expires: "", stale: false };
  await refresh({ apps: [], catalog });
  await go("app", { id: "old" });
  fake.events().handler({
    type: "queue",
    data: { entryId: "old", kind: "update", step: "failed", code: "SDB_TIMEOUT" }
  });
  await has("was removed, but not installed again");
  await press("app-primary");
  await posted(["/install", { entryId: "old" }]);
});

test("Home shows the featured app; its button installs, opens, updates or shows progress", async () => {
  const picks = ["a", "b", "c"].map((id) => entry(id, "verified"));
  const noisy = {
    ...entry("noisy", "community"),
    scan: { privileges: [], hosts: [], findings: 0, rules: [] }
  };
  await refresh({
    catalog: { entries: picks, fetchedAt: "", expires: "", stale: false, community: [noisy] }
  });
  await go("home");
  await shows(/Summary of a/);
  await press("home-primary");
  await posted(["/install", { entryId: "a" }]);
  await press("home-card-b");
  await on("app", { id: "b" });
  await go("home");
  await press("home-details");
  await on("app", { id: "a" });
  await go("home");
  await press("home-community");
  await on("search");

  // Every trusted app is installed: the first one is featured, and the store service opens it.
  await refresh({
    apps: picks.map((e) => app(e.id)),
    catalog: { entries: picks, fetchedAt: "", expires: "", stale: false }
  });
  await go("home");
  await press("home-primary");
  await posted(["/open", { entryId: "a" }]);
  await refresh({
    apps: [app("a", { updateVersion: "2.0.0" })],
    catalog: { entries: [entry("a", "verified")], fetchedAt: "", expires: "", stale: false }
  });
  await go("home");
  await press("home-primary");
  await posted(["/update", { entryId: "a" }]);
  await refresh({
    apps: [app("a", { status: "installing" })],
    catalog: { entries: [entry("a", "verified")], fetchedAt: "", expires: "", stale: false }
  });
  await go("home");
  await press("home-primary");
  await on("my-apps");
});

test("Home: the hero follows focus along the shelf once it rests, the icon row lifts the page", async () => {
  const picks = ["a", "b", "c"].map((id) => entry(id, "verified"));
  const catalog = (entries) => ({ entries, fetchedAt: "", expires: "", stale: false });
  await refresh({ catalog: catalog(picks), screenshots: { b: ["s0"] } });
  await go("home");
  await shows(/Summary of a/);
  // an app not visited yet: its large picture is ready
  await until(() => artNow(picks[2], "tile"), "the tile of c, drawn ahead");
  focus.set("home-card-b"); // it has a screenshot
  await shows(/Summary of b/);
  // a held D-pad: only where focus rests shows
  focus.set("home-card-a");
  focus.set("home-card-c");
  await shows(/Summary of c/);
  assert.doesNotMatch(text(), /Summary of a/);
  focus.set("home-all-a");
  await until(
    () => /\bdown\b/.test(root.querySelector(".hm").attributes.class),
    "the page moved up"
  );
  focus.set("home-card-c"); // back to the app shown: nothing fades
  await until(
    () => !/\bdown\b/.test(root.querySelector(".hm").attributes.class),
    "the page is back"
  );
  await press("home-all-b");
  await on("app", { id: "b" });
  await go("home");
  // the shown app leaves the catalog: the featured one takes its place
  await refresh({ catalog: catalog(picks.slice(0, 2)) });
  await shows(/Summary of a/);
  // resting Home warms the date formatter for the app page
  await new Promise((resolve) => setTimeout(resolve, 1600));
});

test("Home's first move to All apps draws the rows it shows, the others once the remote rests", async () => {
  const many = Array.from({ length: 30 }, (_, i) => entry("m" + i, "verified"));
  const cards = () =>
    many.filter((e) => doc.getElementById("f-home-all-" + e.id) !== null).map((e) => e.id).length;
  await refresh({ catalog: { entries: many, fetchedAt: "", expires: "", stale: false } });
  // (Home comes as after first run, a row in sight; a key ends that)
  await go("first-run");
  preact.render(null, root);
  preact.render(h(Shell), root);
  router.go("home");
  await until(() => cards() === 6, "the row in sight");
  hit(40);
  assert.ok(focus.set("home-all-m0"));
  await until(() => cards() > 6, "the rows of the move");
  assert.equal(cards(), 18);
  await until(() => cards() === 30, "the others");
});

test("an app the catalog no longer lists says so and leads Home or to My apps", async () => {
  await go("app", { id: "gone" });
  await has(t("app.goneTitle"));
  await press("app-gone-mine");
  await on("my-apps");
  await go("app", { id: "gone" });
  await until(() => focus.set("app-gone-home"), "the button is there");
  assert.equal(doc.getElementById("f-app-gone-home").textContent, "Home");
  await key(13);
  await on("home");
});

test("the app page: a community install asks first, Back closes the warning and the report", async () => {
  const noisy = {
    ...entry("noisy", "community"),
    scan: { privileges: [], hosts: [], findings: 0, rules: [] }
  };
  await refresh({
    apps: [app("mine", { packageId: "broken" })],
    catalog: {
      entries: [entry("mine", "verified"), entry("plain", "reviewed")],
      fetchedAt: "",
      expires: "",
      stale: false,
      community: [noisy]
    }
  });
  await go("app", { id: "noisy" });
  await press("app-primary");
  await until(() => focus.set("app-confirm-cancel"), "the warning is up");
  await key(10009); // Back closes the warning, not the page
  await on("app");
  await press("app-primary");
  await press("app-confirm-cancel");
  await press("app-primary");
  await press("app-confirm-install");
  await posted(["/install", { entryId: "noisy" }]);
  await press("app-report-btn");
  await until(() => focus.set("app-report-close"), "the report QR is up");
  await key(27);
  await until(() => focus.set("app-report-btn"), "Back returned to the page");
  // Back in the turn the report is drawn in, before any effect after a paint: it closes the report
  // (the closed one's item is forgotten after a paint)
  await until(() => !focus.has("app-report-close"), "the report is gone");
  focus.set("app-report-btn");
  hit(13);
  for (let i = 0; i < 50 && !focus.has("app-report-close"); i += 1) await Promise.resolve();
  assert.ok(focus.has("app-report-close"), "the report is drawn");
  hit(27);
  await on("app");
  await until(() => focus.set("app-report-btn"), "a Back at once returned to the page");
  await press("app-report-btn");
  await press("app-report-close");
  await until(() => focus.set("app-primary"), "app-primary is on screen");

  await go("app", { id: "plain" });
  await press("app-primary");
  await posted(["/install", { entryId: "plain" }]);
  // installed: Open asks the store service, which launches it
  await go("app", { id: "mine" });
  await press("app-primary");
  await posted(["/open", { entryId: "mine" }]);
  await on("app");
});

test("a failed action shows the generic notice when the page has no words for its code", async () => {
  failing.add("/install");
  await go("app", { id: "plain" });
  await press("app-primary");
  await has(t("notice.failed"));
  failing.delete("/install");
});

test("a TV that refuses the store: said at once, back and open again too, and gone by itself", async () => {
  const no = { takes: false, code: "SDB_CLOSED", restart: false, address: null };
  const catalog = {
    entries: [entry("plain", "reviewed")],
    fetchedAt: "",
    expires: "",
    stale: false
  };
  const tell = (tv) => {
    fake.state.tv = tv;
    fake.events().handler({ type: "tv", data: tv });
  };
  replies["/tv"] = no;
  await refresh({ catalog, tv: no });
  const installs = () => posts().filter((r) => r[0] === "/install").length;
  const before = installs();
  // Home says it, and its button leads to the step that ends it
  await go("home");
  await has(t("tv.not"));
  await press("home-primary");
  await on("tv");
  await has(t("tv.step3"));
  // (nothing listens on the TV)
  tell({ ...no, code: "SDB_UNREACHABLE" });
  await has(t("tv.step3.off"));
  tell(no);
  await press("fr-later");
  await on("home");
  await focused("home-primary");
  // the app's page, opened twice, says why before any press; its button only asks the TV again
  for (let i = 0; i < 2; i += 1) {
    await go("app", { id: "plain" });
    await has(t("tv.step3"));
    await has(t("tv.not"));
    await press("app-primary");
    await until(() => fake.log.requests.at(-1)[1] === "/tv", "the TV was asked");
    await key(10009);
    await until(() => router.current().name !== "app", "Back left the page");
  }
  // any other way to an install leads to the step too, and none reaches the service
  await go("app", { id: "plain" });
  await store.view().api.install("plain");
  await on("tv");
  assert.equal(installs(), before, "no job");
  // the TV takes the store: the step ends, and Install has the focus
  delete replies["/tv"];
  tell({ takes: true });
  await has(t("firstrun.ready"));
  await on("app");
  await focused("app-primary");
  await until(() => !text().includes(t("tv.step3")), "the steps are gone");
  assert.equal(doc.getElementById("f-app-primary").textContent, t("common.install"));
  await press("app-primary");
  await posted(["/install", { entryId: "plain" }]);
  // a job that the TV refused: the reason stays until the TV takes the store, then it is over
  const fail = (data) =>
    fake.events().handler({ type: "queue", data: { entryId: "plain", kind: "install", ...data } });
  tell(null);
  fail({ step: "failed", code: "SDB_CLOSED" });
  await has(t("tv.step3"));
  tell(no); // (nothing asks the TV within 5 s of this)
  // OK on the steps asks the TV again, as the main button does; when they go, that has the focus
  replies["/tv"] = no;
  const asked = () => fake.log.requests.filter((r) => r[1] === "/tv").length;
  const askedBefore = asked();
  await press("app-tv");
  await until(() => asked() > askedBefore, "the TV was asked");
  await focused("app-tv");
  delete replies["/tv"];
  tell({ takes: true });
  await until(() => !text().includes(t("tv.step3")), "the steps are gone");
  await focused("app-primary");
  assert.equal(store.view().failed.plain, undefined);
  // the TV takes the store, and yet the connection broke: not a Developer mode problem
  fail({ step: "failed", code: "SDB_CLOSED" });
  await has(t("notice.failed").split(". ")[0]);
  assert.doesNotMatch(text(), new RegExp(t("tv.title")));
  // the job fails: one sentence for its cause; the TV's own block when sdbd refused or closed
  fail({ step: "failed", code: "HASH_MISMATCH" });
  await has(t("fail.integrity").split(". ")[0]);
  // the TV took the package but never confirmed it: not a Developer mode problem
  fail({ step: "failed", code: "INSTALL_UNCONFIRMED" });
  await has(t("fail.INSTALL_UNCONFIRMED").split(". ")[0]);
  assert.doesNotMatch(text(), new RegExp(t("tv.title")));
  // the app's server answered with an error: the TV's connection is not to blame
  fail({ step: "failed", code: "SERVER_ERROR" });
  await has(t("fail.SERVER_ERROR").split(". ")[0]);
  // the main button is the recovery while a failure shows; Back leaves the page, and the failure
  // is there to report when the page opens again
  await focused("app-primary");
  await has(t("start.retry"));
  await key(10009);
  await until(() => router.current().name !== "app", "Back left the page");
  await go("app", { id: "plain" });
  await has(t("fail.SERVER_ERROR").split(". ")[0]);
  await has(t("report.title"));
  fail({ step: "failed" });
  await has(t("notice.failed").split(". ")[0]);
  fail({ step: "queued" });
  await until(() => !text().includes(t("notice.failed")), "a new job clears the failure");
  // the state the tests below start from
  await refresh({
    apps: [app("mine", { packageId: "broken" })],
    catalog: {
      entries: [entry("mine", "verified"), entry("plain", "reviewed")],
      fetchedAt: "",
      expires: "",
      stale: false
    }
  });
});

test("Try again repeats the job that failed, and the page says which one it was", async () => {
  const catalog = {
    entries: [entry("plain", "reviewed"), entry("mine", "verified")],
    fetchedAt: "",
    expires: "",
    stale: false
  };
  const fail = (entryId, kind, code = "SDB_TIMEOUT") =>
    fake.events().handler({ type: "queue", data: { entryId, kind, step: "failed", code } });
  for (const [kind, id, words, apps] of [
    ["install", "plain", "It did not install", []],
    ["update", "mine", "It did not install", [app("mine", { updateVersion: "2.0.0" })]],
    ["undo", "mine", "The update was not undone", [app("mine")]],
    ["remove", "mine", "It was not removed", [app("mine", { updateVersion: "2.0.0" })]]
  ]) {
    await refresh({ apps, catalog });
    await go("app", { id });
    fail(id, kind);
    await has(words);
    await press("app-primary");
    await posted(["/" + kind, { entryId: id }]);
    await until(() => !text().includes(words), "the failure is put away");
    assert.equal(posts().at(-1)[0], "/" + kind);
  }
  // a removal from the page: the focus goes to the main button, which shows it and then is Install
  await refresh({ apps: [app("mine")], catalog });
  await go("app", { id: "mine" });
  await press("app-remove");
  await has(t("replace.lost"));
  await press("app-remove-yes");
  await posted(["/remove", { entryId: "mine" }]);
  await focused("app-primary");
  // the state the tests below start from
  await refresh({
    apps: [app("mine", { packageId: "broken" })],
    catalog: { ...catalog, entries: [entry("mine", "verified"), entry("plain", "reviewed")] }
  });
});

test("the app page names a withdrawn version, its reason and what to do", async () => {
  const before = { ...fake.state };
  await refresh({
    ...before,
    apps: [app("mine", { packageId: "broken", withdrawn: "It sent data home" })]
  });
  await go("app", { id: "mine" });
  await has(t("withdrawn.title"));
  await has("It sent data home");
  await refresh(before);
});

test("Home comes back from another tab as it was, with the state of now", async () => {
  const before = { ...fake.state };
  await go("home");
  await until(() => focus.current()?.startsWith("home-"), "Home drew");
  const button = doc.getElementById("f-home-primary");
  await go("settings");
  await until(() => button.closest('[data-held="1"]'), "Home waits beside the frame");
  await refresh({ ...before, updateError: null });
  await go("home");
  assert.equal(doc.getElementById("f-home-primary"), button, "the same Home");
  assert.equal(button.closest('[data-held="1"]'), null);
  await refresh(before);
});

test("Home shows an app that was installed meanwhile in its first frame", async () => {
  const before = { ...fake.state };
  await refresh({
    apps: [],
    catalog: { entries: [entry("pics", "verified")], fetchedAt: "", expires: "", stale: false }
  });
  await go("home");
  const button = () => wordsOf(doc.getElementById("f-home-primary"));
  await until(() => button() === t("common.install"), "Home drew");
  await press("home-details");
  await on("app");
  await refresh({ ...fake.state, apps: [app("pics")] });
  hit(27);
  // (promises alone: the page as it is before its first frame)
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
  assert.equal(router.current().name, "home");
  assert.equal(button(), t("common.open"));
  await settle();
  await refresh(before);
});

test("a screen left before it drew does not take the focus on a later screen", async () => {
  await go("home");
  await until(() => focus.current()?.startsWith("home-"), "Home drew");
  const item = focus.current();
  await go("settings"); // Home is left with `item` focused: it is where a return to Home lands
  await until(() => focus.current()?.startsWith("set-"), "Settings drew");
  // Home opened and left at once: it never drew, and its return to `item` was still being tried
  router.go("home");
  router.go("settings");
  await until(() => focus.current()?.startsWith("set-"), "Settings drew again");
  // an item of that name that appears now, as on the next visit to Home, is not that try's to take
  const taken = [];
  const off = focus.onChange((id) => taken.push(id));
  focus.register(item, { x: 0, y: 0, w: 1, h: 1 }, {});
  await new Promise((resolve) => setTimeout(resolve, 100));
  off();
  focus.unregister(item);
  assert.ok(!taken.includes(item), String(taken));
});

test("Back returns to the item that had focus, and on Home it leaves the app", async () => {
  await go("home");
  await go("search", { q: "plain" });
  await shows(/PLAIN/);
  await go("search", { filter: "video" });
  await shows(/PLAIN/);
  await go("search");
  await has(t("search.placeholder"));
  await go("home");
  // Home stays drawn under the app's page: Back shows it again, it is not built anew
  const drawn = doc.getElementById("f-home-details");
  await press("home-details");
  await on("app");
  assert.notEqual(drawn.closest(".os-scr").style.display, "none", "its boxes stay too");
  await key(10009);
  await settle();
  await on("home");
  await focused("home-details");
  assert.equal(doc.getElementById("f-home-details"), drawn);
  // it fades under a page opened over it, and shows in no frame of one opened from elsewhere
  const under = () => drawn.closest(".os-scr").matches(".under");
  await press("home-details");
  await on("app");
  assert.ok(under());
  await go("my-apps");
  router.push("app", { id: "plain" });
  await on("app");
  assert.ok(!under());
  await go("home");
  await focused("home-details");
  const exitsBefore = exits;
  await key(10009);
  assert.equal(exits, exitsBefore + 1);
  const used = prevented;
  await key(65); // a key the page has no use for goes to the platform
  assert.equal(prevented, used);
});

test("a held OK or Back does one thing; a held Delete takes the word away", async () => {
  await refresh({
    catalog: { entries: [entry("plain", "verified")], fetchedAt: "", expires: "", stale: false },
    certificate: {
      present: true,
      deviceIds: [],
      signsApps: true,
      validUntil: "2030-01-01T00:00:00Z",
      sharedCopyPresent: true
    }
  });
  for (const marked of [true, false]) {
    const before = posts().length;
    await go("search");
    await until(() => focus.set("hit-plain"), "the app is listed");
    await hold(13, marked);
    await on("app");
    assert.equal(posts().length, before, "its page is open and nothing is installed");
    const exitsBefore = exits;
    await go("home");
    await press("home-details");
    await on("app");
    await hold(10009, marked);
    await on("home");
    assert.equal(exits, exitsBefore, "the store stays open");
    await go("settings", { pane: "cert" });
    await until(() => focus.set("set-cert-remove"), "the copy can be removed");
    await hold(13, marked);
    await has(t("settings.cert.removeWarn"));
    assert.equal(posts().length, before, "the question is still open");
    await go("search", { q: "plain" });
    await until(() => focus.set("kb-delete"), "the keys are drawn");
    await hold(13, marked);
    await until(() => !router.current().params.q, "all of the word is gone");
  }
});

test("Settings: the pane follows the list, OK enters it, each row shows its value", async () => {
  await refresh({
    settings: { quietStart: "23:30", quietEnd: "07:00", language: "de", unreviewed: true },
    certificate: {
      present: true,
      validUntil: "2028-03-14T00:00:00Z",
      deviceIds: ["0123456789abcdef7f2a"],
      signsApps: true,
      sharedCopyPresent: true
    },
    health: { ok: false, problems: 2 }
  });
  await go("settings");
  await shows(/Deutsch/);
  await has(t("settings.shown"));
  await has(t("settings.health.toFix", { n: 2 }));
  await reach("set-cert-remove", "set-li-cert");
  await shows(/7F2A/);
  await key(13); // OK on a row moves into its pane
  await focused("set-cert-remove");
  await press("set-cert-remove");
  await has(t("settings.cert.removeWarn"));
  focus.set("set-li-cert"); // leaving the button disarms it
  await settle();
  await until(
    () => !text().includes(t("settings.cert.removeWarn")),
    t("settings.cert.removeWarn") + " is gone"
  );
  await press("set-cert-remove");
  await press("set-cert-remove");
  await posted(["/certificate/remove-shared", undefined]);
  for (const id of ["unreviewed", "dev", "about", "language", "updates"]) {
    focus.set("set-li-" + id);
    await settle();
  }
  await shows(/23:30/);
  await refresh({
    settings: { quietStart: "23:30", quietEnd: "07:00", language: "auto", unreviewed: false },
    certificate: { present: false, deviceIds: [], signsApps: false }
  });
  focus.set("set-li-cert");
  await settle();
  await has(t("settings.language.tv"));
  await has(t("settings.hidden"));
  await has(t("settings.cert.none"));
});

test("Remove on TizenShelf's own page asks in Settings, and Keep leads back", async () => {
  await refresh({
    apps: [app("tizenshelf")],
    catalog: { entries: [entry("tizenshelf", "verified")], fetchedAt: "", stale: false }
  });
  for (const leave of [() => press("rm-keep"), () => key(10009)]) {
    await go("app", { id: "tizenshelf" });
    await press("app-remove");
    await on("settings", { pane: "remove", ask: "1" });
    await focused("rm-keep");
    await leave();
    await on("app", { id: "tizenshelf" });
  }
});

test("a setting shows from the press on, and the next press starts from it", async () => {
  await refresh({});
  await go("settings", { pane: "updates" });
  let answer;
  held["/settings"] = new Promise((resolve) => (answer = resolve));
  await press("set-qs-m");
  await press("set-qs-m");
  await has("22:00 – 07:00"); // the list says it too, and the service has answered neither
  assert.deepEqual(posts().slice(-2), [
    ["/settings", { quietStart: "23:00" }],
    ["/settings", { quietStart: "22:00" }]
  ]);
  delete held["/settings"];
  // the service's own word stands once it answers: here it kept what it had
  answer();
  await has("23:30 – 07:00");
});

test("My apps: Up from the first row reaches the filter, the page scrolls with focus", async () => {
  const many = Array.from({ length: 10 }, (_, i) => entry("m" + i, "verified"));
  await refresh({
    apps: many.map((e, i) => app(e.id, i === 1 ? { updateVersion: "2.0.0", policy: "ask" } : {})),
    catalog: { entries: many, fetchedAt: "", expires: "", stale: false }
  });
  await go("my-apps");
  await shows(/Waiting for you/);
  // the app waiting for you leads; Up from it (or its More) goes to the filter, not the top bar
  await reach("act-m1:more", "row-m1");
  await key(38);
  await focused("tab-all");
  // (the fake DOM lays nothing out: the page's scroll is followed through its viewport's offset)
  focus.set("row-m9");
  await settle();
  focus.set("row-m0");
  await settle();
  assert.equal(focus.current(), "row-m0");
  // a filter with nothing in it is left out
  assert.equal(doc.getElementById("f-tab-installing"), null);
});

test("a key pressed on a screen ends the return to the item it was left on", async (t) => {
  // Home left from its tab comes back to the tab, which registers after Home's own items
  await go("home");
  await until(() => focus.set("rail-home"), "the bar's tabs are there");
  await go("settings");
  await until(() => focus.current() !== null, "Settings drew");
  const register = focus.register;
  let tabs = false;
  focus.register = (id, ...rest) => {
    if (id === "rail-home") tabs = true;
    register(id, ...rest);
  };
  t.after(() => {
    focus.register = register;
  });
  router.go("home");
  // a key that moves nothing, pressed before the tab is back
  for (const fn of keyListeners.slice()) fn({ keyCode: 0 });
  await focused("home-primary");
  await until(() => tabs, "the bar's tabs are there again");
  // (the return tried every 25 ms)
  await settle();
  assert.equal(focus.current(), "home-primary");
});

test("the top bar: the screen follows the focused tab, OK goes into the open screen", async (t) => {
  const { followBar, trackContent } = require("../build/page/rail.js");
  t.after(followBar(focus));
  t.after(trackContent(focus));
  await go("home");
  await until(() => focus.current() !== null && !focus.current().startsWith("rail-"), "Home drew");
  // resting on a tab opens its screen; the focus stays on the tab
  // (the bar's tabs register an effect after Home's own item: a tab not there yet takes no focus)
  // (and a person gets to the bar with a key, which ends the Shell's return to the item Home
  // was left on: focus.set alone would leave it pending, to take the focus back off the tab)
  for (const fn of keyListeners.slice()) fn({ keyCode: 0 });
  await until(() => focus.set("rail-my-apps"), "the bar's tabs are there");
  // (not under the pill's glide, which would lose frames to it)
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(router.current().name, "home");
  await on("my-apps");
  await focused("rail-my-apps");
  // a tab passed by within the rest does not open
  focus.set("rail-search");
  focus.set("rail-settings");
  await on("settings");
  await focused("rail-settings");
  // OK on the open tab never redraws nor moves to another tab: the focus goes into the screen
  await key(13);
  await settle();
  assert.equal(router.current().name, "settings");
  // (to the screen's own item, which had the focus before the bar kept it: the pane's in the list
  // that Settings opened on, the one last used)
  assert.match(focus.current(), /^set-li-/);
});

test("from an app's page the Home tab goes Home, pressed or rested on", async (t) => {
  const { followBar } = require("../build/page/rail.js");
  const open = async () => {
    await go("home");
    router.push("app", { id: "gone" });
    await focused("app-gone-home");
  };
  await open();
  await until(() => focus.set("rail-home"), "the bar's tabs are there");
  await key(13);
  await on("home");
  // opened again, the page does not start on the tab it was left from: that would leave it at once
  t.after(followBar(focus));
  await open();
  for (const fn of keyListeners.slice()) fn({ keyCode: 0 });
  await until(() => focus.set("rail-home"), "the bar's tabs are there");
  await on("home");
  await focused("rail-home");
});

test("a key pressed as a tab's screen opens goes on along the bar", async (t) => {
  const { followBar, trackContent } = require("../build/page/rail.js");
  t.after(followBar(focus));
  t.after(trackContent(focus));
  await go("home");
  await until(() => focus.set("rail-my-apps"), "the bar's tabs are there");
  const pressed = atOpening(() => {
    const from = focus.current();
    hit(39);
    return [from, focus.current()];
  });
  await on("my-apps");
  assert.deepEqual(await pressed, ["rail-my-apps", "rail-search"]);
  // the key was not undone: the tab it went to opens its screen in turn, and keeps the focus
  // once that screen has drawn and placed its own
  await on("search");
  await settle();
  await settle();
  assert.equal(focus.current(), "rail-search");
});

test("a screen's items and the item Back returns to are there as the screen opens", async () => {
  await go("home");
  await press("home-details");
  await on("app");
  await settle();
  let there = atOpening(() => focus.current());
  hit(10009);
  assert.equal(await there, "home-details");
  there = atOpening(() => focus.current());
  router.go("settings");
  assert.match(await there, /^set-/);
});

test("a screen's first frame shows its focus: nothing waits for a paint", async () => {
  await go("home");
  await until(() => focus.set("home-details"), "Home drew");
  hit(13);
  // (promises alone, no timer and no frame: all of it in the key's own task)
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
  assert.equal(focus.current(), "app-primary");
  assert.match(doc.getElementById("f-app-primary").attributes.class, / f$/);
  await settle();
});

test("what Back returns to is focused as the page is drawn, closed view or screen", async () => {
  await refresh({
    catalog: { entries: [entry("pics", "verified")], fetchedAt: "", expires: "", stale: false }
  });
  const lit = () =>
    root
      .querySelectorAll(".f")
      .map((el) => el.attributes.id)
      .join(" ");
  // (promises alone: the page as it is before its first frame)
  const back = async (item) => {
    await settle();
    hit(27);
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    assert.equal(focus.current(), item);
    assert.equal(lit(), "f-" + item);
    await settle();
  };
  await go("home");
  await until(() => focus.set("home-details"), "Home drew");
  await key(13);
  await press("app-report-btn");
  await until(() => focus.current() === "app-report-close", "the report is up");
  await back("app-report-btn");
  await back("home-details");
});

test("a screen is told where Back put the focus: Settings shows the pane of its row", async () => {
  await go("settings");
  await until(() => focus.set("set-li-health"), "the list is there");
  const open = () => doc.getElementById("f-set-li-health")?.attributes["data-open"];
  await until(() => open() === "1", "the pane follows its row");
  router.push("app", { id: "gone" });
  await settle();
  hit(10009);
  // the screen is drawn, and drawn again by an event of the store, before any effect has run
  for (let i = 0; i < 5; i += 1) await null;
  fake
    .events()
    .handler({ type: "queue", data: { entryId: "none", kind: "install", step: "done" } });
  await on("settings");
  await focused("set-li-health");
  await until(() => open() === "1", "the pane follows the row the focus came back to");
});

test("Home is told where Back put the focus, before its first effects", async () => {
  const picks = ["a", "b", "c"].map((id) => entry(id, "verified"));
  await refresh({ catalog: { entries: picks, fetchedAt: "", expires: "", stale: false } });
  await go("home");
  focus.set("home-card-b");
  await shows(/Summary of b/);
  // left from c before c's words came in: Back puts the focus on c
  focus.set("home-card-c");
  router.push("app", { id: "gone" });
  await settle();
  hit(10009);
  // drawn, and drawn again by an event of the store, before any effect has run
  for (let i = 0; i < 5; i += 1) await null;
  fake
    .events()
    .handler({ type: "queue", data: { entryId: "none", kind: "install", step: "done" } });
  await on("home");
  await focused("home-card-c");
  await shows(/Summary of c/);
});

test("Search: Down from the letters is the best match, Play opens it, Back is the key", async () => {
  const many = ["Alpha", "Bravo", "Charlie", "Vector", "Victor"].map((name) => ({
    ...entry(name.toLowerCase(), "verified"),
    category: "tools",
    name
  }));
  await refresh({ catalog: { entries: many, fetchedAt: "", expires: "", stale: false } });
  await go("home");
  await press("rail-search");
  await on("search");
  await focused("kb-g");
  for (const e of many) assert.ok(doc.getElementById("f-hit-" + e.id), e.id + " listed");
  await press("kb-v");
  await until(() => router.current().params.q === "v", "the key typed");
  await until(() => !doc.getElementById("f-hit-alpha"), "the row follows the query");
  await until(() => focus.set("hit-victor"), "the found app has its place");
  await shows(/Summary of victor/);
  await key(10009);
  await focused("kb-v");
  await shows(/Summary of vector/);
  // Play, from the key: the first match, and Back is on the key
  await key(415);
  await on("app");
  assert.equal(router.current().params.id, "vector");
  await key(10009);
  await on("search");
  await focused("kb-v");
  // opened on an app of its row, wherever that stands
  await go("search", { at: "charlie" });
  await focused("hit-charlie");
  await shows(/Summary of charlie/);
  focus.set("kb-v");
  await press("kb-v");
  await until(() => router.current().params.q === "v", "the key typed");
  // the remote's number keys type wherever focus is
  await key(52);
  await until(() => router.current().params.q === "v4", "the number typed");
  await key(10009);
  await on("home");
});

test("the app page: a queued app shows its step and stages, an update updates, a report names the installed version", async () => {
  await refresh({
    apps: [app("old", { version: "0.9.0", updateVersion: "1.0.0" })],
    queue: [{ entryId: "waiting", kind: "install", state: "queued" }],
    catalog: {
      entries: [entry("old", "verified"), entry("waiting", "verified")],
      fetchedAt: "",
      expires: "",
      stale: false
    }
  });
  await go("app", { id: "waiting" });
  await has(t("app.step.queued"));
  await press("app-primary");
  await on("my-apps");
  await go("app", { id: "old" });
  await press("app-primary");
  await posted(["/update", { entryId: "old" }]);
  await press("app-report-end");
  // the QR carries the installed version (reportUrl); the address is not printed under it
  await has(t("app.reportNote"));
  // a download with its percent, then the app in place: the button says Open, and no box comes
  // over the app's own page
  const catalog = {
    entries: [entry("waiting", "verified")],
    fetchedAt: "",
    expires: "",
    stale: false
  };
  const job = {
    entryId: "waiting",
    kind: "install",
    state: "running",
    step: "download",
    percent: 40
  };
  await refresh({ apps: [], queue: [job], catalog });
  await go("app", { id: "waiting" });
  await has("24 %");
  // Cancel asks first, with Keep installing under the focus; the download goes on meanwhile
  const asked = posts().length;
  await press("app-primary");
  await has(t("app.stopAsk"));
  await has(t("app.keepOn"));
  assert.equal(posts().length, asked);
  await press("app-stop");
  await posted(["/cancel", { entryId: "waiting" }]);
  // (the question goes with the download)
  await press("app-primary");
  await has(t("app.stopAsk"));
  await refresh({ apps: [app("waiting")], queue: [], catalog });
  assert.doesNotMatch(text(), new RegExp(t("app.stopAsk").replace("?", "[?]")));
  await has(t("common.open"));
});

test("My apps: an update that ends while the person looks keeps its place until they leave", async () => {
  const entries = [entry("u", "verified"), entry("w", "verified")];
  const catalog = { entries, fetchedAt: "", expires: "", stale: false };
  const job = { entryId: "u", kind: "update", state: "running", step: "install" };
  const waits = app("w", { updateVersion: "2.0.0" });
  await refresh({ apps: [app("u", { updateVersion: "2.0.0" }), waits], queue: [job], catalog });
  await go("my-apps");
  await has(t("myApps.progress"));
  const row = doc.getElementById("f-row-u");
  const previous = { version: "1.0.0", counter: 1, sha256: "x", expires: "2026-12-08T00:00:00Z" };
  const updated = app("u", { version: "2.0.0", previous, installedAt: "2026-12-01T20:58:00Z" });
  await refresh({ apps: [updated, waits], queue: [], catalog });
  await has(t("myApps.line.updatedNow"));
  assert.equal(doc.getElementById("f-row-u"), row, "the same row");
  await press("tab-updates");
  await until(() => !doc.getElementById("f-row-u"), "Updates lists what waits");
  assert.ok(doc.getElementById("f-row-w"));
  await go("home");
  await go("my-apps");
  await has("Updated at");
});

test("My apps: More opens the sheet, Remove asks there, Back puts focus on More", async () => {
  await refresh({
    apps: [
      app("u", {
        version: "2.0.0",
        previous: { version: "1.0.0", counter: 1, sha256: "x", expires: "2026-12-08T00:00:00Z" }
      }),
      app("r")
    ],
    catalog: {
      entries: [entry("u", "verified"), entry("r", "verified")],
      fetchedAt: "",
      expires: "",
      stale: false
    }
  });
  await go("my-apps");
  await reach("act-u:more", "row-u");
  await press("act-u:more");
  await focused("sheet-open");
  await has(t("myApps.undo"));
  // the D-pad stays in the sheet
  await key(37);
  assert.ok(focus.current().startsWith("sheet-"));
  await key(10009);
  await focused("act-u:more");
  await on("my-apps");
  await reach("act-r:more", "row-r");
  await press("act-r:more");
  await press("sheet-remove");
  await focused("sheet-keep");
  await has(t("myApps.removeAsk", { name: "R" }));
  await has(t("replace.lost"));
  const answers = doc.getElementById("f-sheet-keep").parentElement.children.map((el) => el.id);
  assert.deepEqual(answers.slice(-2), ["f-sheet-keep", "f-sheet-remove"], "the safe one first");
  await press("sheet-remove");
  await posted(["/remove", { entryId: "r" }]);
  // an app that the TV lost stands in My apps: its tab says so
  const tab = () => doc.getElementById("f-rail-my-apps").getAttribute("aria-label");
  const without = tab();
  await refresh({ apps: [app("u")], lost: [app("r")] });
  assert.notEqual(tab(), without);
  assert.equal(tab(), "My apps, " + t("fail.title"));
});

test("Back to a screen whose item has gone lands on the screen's own first item", async () => {
  await go("my-apps");
  await reach("act-r:more", "row-r");
  await press("act-r:more");
  await press("sheet-page");
  await on("app", { id: "r" });
  await refresh({
    apps: [app("u")],
    catalog: {
      entries: [entry("u", "verified"), entry("r", "verified")],
      fetchedAt: "",
      expires: "",
      stale: false
    }
  });
  await key(10009);
  await on("my-apps");
  await focused("row-u");
});

test("the app page's screenshot strip keeps the focused one in view, mirrored in Arabic", async () => {
  const shas = ["s0", "s1", "s2", "s3", "s4"];
  // how far the strip is moved, in px
  const shifts = () =>
    Number(/translateX\((-?[\d.]+)px\)/.exec(root.querySelector(".ap-shots-c").style.transform)[1]);
  const art = () =>
    root
      .querySelectorAll(".ap-pic")
      .map((el) => el.firstChild?.src ?? "-")
      .join(" ");
  await refresh({
    catalog: { entries: [entry("pics", "verified")], fetchedAt: "", expires: "", stale: false },
    screenshots: { pics: shas },
    // (the strip shows the store's sized copy of each)
    made: shas.map((s) => s + ".shot1.jpg")
  });
  shotsLoad = true;
  await go("app", { id: "pics" });
  // (each one once decoded)
  await until(
    () => /\/s0\.shot1\.jpg .*\/s4\.shot1\.jpg$/.test(art()),
    "the strip shows every shot"
  );
  await settle(); // (the strip is drawn a frame after the header; it listens a frame later)
  focus.set("app-shot-4");
  await settle();
  const step = -shifts() / 2; // two along: 3 and 4 stay in view with 2
  assert.ok(step > 0);
  focus.set("app-shot-3");
  await settle();
  await until(() => shifts() === -2 * step, "3 is already in view");
  focus.set("app-shot-0");
  await settle();
  await until(() => shifts() === 0, "the strip moved to " + 0);
  await refresh({
    catalog: { entries: [entry("pics", "verified")], fetchedAt: "", expires: "", stale: false },
    screenshots: { pics: shas },
    settings: { quietStart: "23:30", quietEnd: "07:00", language: "ar" }
  });
  focus.set("app-shot-4");
  await settle();
  await until(() => shifts() === 2 * step, "the strip moved to " + 2 * step);
  shotsLoad = false;
  await refresh({});
});

test("the first-run route draws first run", async () => {
  await go("first-run");
  await has(t("firstrun.updatesTitle"));
  await go("home");
});

test("no screen uses a class the update screen styles", async () => {
  // The update screen's style sheet is on the same page: a class it styles would move the text
  // to the screen's corner (seen on a TV, where Search's `up` was pinned by `.up{position:fixed}`).
  const { CSS } = require("../build/updater/screen.js");
  // only a class that starts a selector can match by itself
  const taken = CSS.match(/(?:^|[},])\.[a-z][\w-]*/g).map((name) => name.replace(/^.?\./, ""));
  assert.deepEqual(
    taken.filter((name) => classes.has(name)),
    []
  );
});

test("an unmounted page no longer follows the router", async () => {
  preact.render(null, root);
  router.go("settings");
  await settle();
  assert.equal(text(), "");
  store.stop();
});
