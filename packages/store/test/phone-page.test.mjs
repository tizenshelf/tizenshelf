import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { buildWidget } from "../scripts/build-widget.mjs";
import { fakeClock, tempDir } from "./helpers.mjs";
import { fakeDocument, until } from "./page-fake.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

const entry = (extra = {}) => ({
  id: "demo-app",
  name: "Demo App",
  summary: "Does one thing well.",
  category: "video",
  kind: "wgt",
  source: { type: "github-release", repo: "demo/app", ownerId: 1, tag: "v1.9.0", asset: "a" },
  artifact: { url: "https://x/a", sha256: "0".repeat(64), size: 2516582 },
  author: { name: "demo", confirmed: true },
  badge: "reviewed",
  privileges: ["http://tizen.org/privilege/tv.inputdevice"],
  hosts: ["youtube.com"],
  minTizen: "3.0",
  debugStart: true,
  ...extra
});
const state = (extra = {}) => ({
  apps: [],
  queue: [],
  failures: {},
  icons: {},
  screenshots: {},
  mine: [],
  tv: { name: "", page: "home", app: "", letters: "" },
  catalog: { entries: [entry()] },
  ...extra
});

test("the phone page builds for modern browsers and is served by the phone server", async () => {
  const { stage } = await buildWidget({ outDir: tempDir("os-phone-build-"), env: {} });
  const html = readFileSync(path.join(stage, "phone", "index.html"), "utf8");
  assert.match(html, /name="viewport"/);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i);
  const css = readFileSync(path.join(stage, "phone", "phone.css"), "utf8");
  assert.match(css, /prefers-reduced-motion:reduce/);
  // what moves, moves by transform (and scale) and opacity alone
  for (const [, what] of css.matchAll(/transition:([^;}]*)/g))
    assert.match(what, /^(scale|opacity|none)/);
  const js = gunzipSync(readFileSync(path.join(stage, "phone", "phone.js.gz"))).toString("utf8");
  assert.doesNotMatch(js, /tizenshelf\.local/);
  const { startPhoneServer } = require("../build/service/phone-server.js");
  const phone = startPhoneServer({
    widgetDir: stage,
    address: "127.0.0.1",
    port: 0,
    now: () => 0,
    phones: { digits: () => "123456", find: () => null },
    state: () => ({}),
    subscribe: () => () => {},
    install: async () => {},
    log: () => {}
  });
  await phone.ready;
  const get = (name, headers = {}) =>
    new Promise((resolve) => {
      const path = new URL(phone.url).pathname + name;
      http.get({ host: "127.0.0.1", port: phone.port, path, headers }, async (r) => {
        const parts = [];
        for await (const part of r) parts.push(part);
        resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) });
      });
    });
  for (const name of ["", "phone.js", "phone.css", "overpass.woff2", "overpass-vi.woff2"]) {
    const first = await get(name);
    assert.equal(first.status, 200, name);
    // the next visit has it already
    const again = await get(name, { "If-None-Match": first.headers.etag });
    assert.equal(again.status, 304, name);
    assert.equal(again.body.length, 0, name);
    assert.equal((await get(name, { "If-None-Match": '"older"' })).status, 200, name);
  }
  const script = await get("phone.js");
  assert.equal(script.headers["content-encoding"], "gzip");
  assert.ok(gunzipSync(script.body).toString("utf8") === js, "the script, packed");
  phone.close();
});

test("every phone string key used in the views is defined", async () => {
  const source = readFileSync(path.join(here, "..", "src", "phone", "views.tsx"), "utf8");
  const used = new Set([...source.matchAll(/"(phone\.[A-Za-z]+)"/g)].map((m) => m[1]));
  const { t } = await import("../build/page/i18n.js");
  await import("../build/phone/views.js");
  for (const key of used) assert.notEqual(t(key), key, key);
});

const view = async (name, props) => {
  const views = await import("../build/phone/views.js");
  return render(h(views[name], props));
};
const none = () => undefined;

test("an app stands where the TV's queue, its apps and its last failure say", async () => {
  const { standingOf } = await import("../build/phone/views.js");
  const at = (extra, ...more) => standingOf(state(extra), "demo-app", ...more);
  const job = (extra) => ({ queue: [{ entryId: "demo-app", kind: "install", ...extra }] });
  const refused = { catalog: { entries: [entry({ refuse: { tizen: "5.5" } })] } };
  assert.deepEqual(at(refused), { is: "none", why: "It needs a 2020 TV" });
  const on = [{ entryId: "demo-app", status: "installed", version: "1" }];
  assert.deepEqual(at({ ...refused, apps: on }), { is: "on" });
  assert.deepEqual(at({}), { is: "free" });
  assert.deepEqual(at(job({ state: "running", step: "download", percent: 42 })), {
    is: "down",
    share: 0.42
  });
  assert.equal(at(job({ state: "running", step: "sign" })).words, "phone.sign");
  assert.equal(at(job({ state: "running", step: "install" })).words, "phone.installing");
  assert.equal(
    at({ queue: [{ ...job().queue[0], kind: "remove", state: "running" }] }).words,
    "phone.remove"
  );
  // alone in the queue it starts at once; behind another it waits
  assert.equal(at(job({ state: "queued" })).is, "down");
  const behind = job({ state: "queued" }).queue.concat({ entryId: "other", state: "running" });
  assert.equal(at({ queue: behind }).is, "next");
  const apps = [{ entryId: "demo-app", status: "installed", version: "1" }];
  assert.equal(at({ apps }).is, "on");
  // asked for and not yet in the queue: the page does not wait for the TV
  assert.equal(at({}, ["demo-app"]).is, "down");
  assert.deepEqual(at({ failures: { "demo-app": "SDB_TIMEOUT" } }), {
    is: "failed",
    code: "SDB_TIMEOUT"
  });
  assert.equal(at({}, [], { id: "demo-app", code: "NOT_AGREED" }).code, "NOT_AGREED");
  assert.equal(at({}, [], { id: "other", code: "NOT_AGREED" }).is, "free");
});

test("the list has every app with what the TV says of it, and all of them when nothing matches", async () => {
  const other = entry({ id: "other", name: "Other", badge: "community", category: "tools" });
  const list = (query, standing = { is: "free" }) =>
    view("Browse", {
      state: state({ catalog: { entries: [entry(), other] } }),
      query,
      standing: () => standing,
      onOpen: none
    });
  const all = await list("");
  assert.match(all, /Choose an app for your TV/);
  assert.match(all, /Demo App.*>Reviewed<.*Other.*>Not reviewed</s);
  assert.match(await list("", { is: "on" }), /On your TV/);
  assert.match(await list("", { is: "down", share: 0.42 }), /Downloading 42 %/);
  const one = await list("oth");
  assert.doesNotMatch(one, /Demo App|Choose/);
  assert.match(one, /Does one thing well/, "the only match says what it is");
  const nothing = await list("<b>kodi");
  assert.match(nothing, /No app matches “&lt;b>kodi”/, "typed words are words, never markup");
  assert.match(nothing, /Demo App.*Other/s);
});

test("the way back from an app that the address opened shows the list", async (t) => {
  const doc = fakeDocument((el) => {
    el.animate = () => ({ cancel: () => undefined });
    el.focus = () => undefined;
    Object.defineProperty(el, "dataset", { get: () => ({ id: el.getAttribute("data-id") }) });
    const one = el.querySelector.bind(el);
    // (".big .til", the only selector of two parts that is needed here)
    el.querySelector = (what) => what.split(" ").reduce((at, part) => at && one.call(at, part), el);
  });
  const env = {
    document: doc,
    window: globalThis,
    innerWidth: 400,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: (el) => el.style,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, env);
  const dom = require("preact");
  const root = doc.documentElement;
  t.after(() => {
    dom.render(null, root);
    Object.assign(globalThis, before);
  });
  const { Stage } = require("../build/phone/stage.js");
  const at = (place) =>
    dom.render(
      h(Stage, {
        state: state(),
        front: null,
        place,
        first: { current: false },
        asked: [],
        refused: null
      }),
      root
    );
  at({ app: "demo-app" });
  const list = root.querySelector(".br");
  assert.equal(list.style.opacity, "0", "the app is in front of it");
  await new Promise((done) => setTimeout(done, 50));
  at({});
  await until(() => list.style.opacity === "1", "the list is back");
});

test("a phone locked again as its wait ends waits again", async (t) => {
  const doc = fakeDocument();
  const root = doc.documentElement;
  doc.getElementById = () => root;
  const waits = [1, 30];
  const env = {
    document: doc,
    location: { hash: "", pathname: "/" },
    history: { state: null },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    fetch: async () => ({ ok: false, status: 429, json: async () => ({ seconds: waits.shift() }) })
  };
  // (Node 18 has no navigator)
  if (!globalThis.navigator) env.navigator = { language: "en-GB" };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, env);
  t.after(() => {
    require("preact").render(null, root);
    Object.assign(globalThis, before);
  });
  require("../build/phone/index.js");
  await until(() => root.textContent.includes("1 second"), "locked");
  await until(() => waits.length === 0, "the TV is asked again");
  await until(() => root.textContent.includes("30 seconds"), "the new wait counts");
});

test("the bottom of an app's page says what is true and offers the one thing to press", async () => {
  const bar = (standing, extra = {}) =>
    view("AppBar", {
      entry: entry(),
      standing,
      mine: false,
      onBack: none,
      onInstall: none,
      onStop: none,
      ...extra
    });
  assert.match(await bar({ is: "free" }), /Reviewed.*Install on the TV/s);
  assert.match(await bar({ is: "free" }, { entry: entry({ badge: "community" }) }), /Not reviewed/);
  const down = { is: "down", share: 0.42 };
  assert.match(await bar(down, { mine: true }), /Downloading.*42 %.*Stop/s);
  // another phone's or the TV's own download is not this phone's to stop
  assert.doesNotMatch(await bar(down), />Stop</);
  assert.match(await bar(down), /More apps/);
  assert.doesNotMatch(await bar({ is: "wait", words: "phone.sign" }, { mine: true }), />Stop</);
  assert.match(await bar({ is: "on" }), /On your TV.*remote.*More apps/s);
  const needs = await bar({ is: "none", why: "It needs a 2020 TV" });
  assert.match(needs, /It needs a 2020 TV.*More apps/s);
  assert.doesNotMatch(needs, /Install/);
  assert.match(
    await bar({ is: "failed", code: "INSTALL_REFUSED_AUTHOR" }),
    /Not installed.*another certificate.*Try again/s
  );
});

test("the question says who made it, and what an app that listens opens", async () => {
  const ask = (extra) =>
    view("Question", { entry: entry(extra), state: state(), onNo: none, onYes: none });
  const community = await ask({ badge: "community" });
  assert.match(
    community,
    /Nobody has reviewed Demo App.*only scanned it.*Made by.*demo.*Cancel.*Install anyway/s
  );
  assert.doesNotMatch(community, /Wi-Fi/);
  assert.match(
    await ask({ effects: ["listens"] }),
    /Demo App is open to your home network.*Wi-Fi/s
  );
  assert.match(
    await ask({ badge: "community", effects: ["listens"] }),
    /Nobody has reviewed.*Wi-Fi/s
  );
});

test("the drawn TV shows what the store says of itself, and nothing when it is off", async () => {
  const tv = (shown, extra = {}) =>
    view("DrawnTv", {
      state: shown && state({ tv: { name: "Den", page: "home", app: "", letters: "", ...shown } }),
      off: false,
      joined: false,
      standing: () => ({ is: "free" }),
      ...extra
    });
  assert.match(await tv({ app: "demo-app" }), /class="nm">Demo App</);
  // the letters, completed by the first app that they find
  assert.match(await tv({ page: "search", letters: "de" }), /De<s><\/s><u>mo App</);
  assert.match(await tv({ page: "search" }), /class="qr"/);
  assert.match(
    await tv({ page: "search" }, { joined: true }),
    /class="os-ic ph"|class="[^"]*ph[^"]*"/
  );
  assert.match(await tv({ page: "settings" }), />TizenShelf</);
  assert.doesNotMatch(await tv({ app: "demo-app" }, { off: true }), /Demo App/);
  assert.match(await tv(null), /class="qr"/, "before the phone is in");
});

test("beside the TV: Connected only while the store is on its screen", async () => {
  const head = (tv, queue = []) =>
    view("Head", {
      state: state({ tv: { name: "Den", app: "", letters: "", ...tv }, queue }),
      open: null
    });
  assert.match(await head({ page: "home" }), /Den.*Connected/);
  const elsewhere = await head({ page: "other" });
  assert.match(elsewhere, /Den.*The TV shows something else/);
  assert.doesNotMatch(elsewhere, /Connected/);
  const job = { entryId: "demo-app", kind: "install", state: "running", step: "sign" };
  assert.match(await head({ page: "other" }, [job]), /Demo App/, "a job is said first");
});

test("your TV lists what runs, what waits and what is installed", async () => {
  const queue = [{ entryId: "demo-app", state: "running" }];
  const apps = [
    { entryId: "demo-app", status: "installed", version: "v1.2.0" },
    { entryId: "gone", version: "1" }
  ];
  const out = await view("TvLists", {
    state: state({ queue, apps }),
    standing: () => ({ is: "down", share: 0.42 })
  });
  assert.match(out, /In progress.*Downloading 42 %.*On your TV.*1\.2\.0/s);
  assert.doesNotMatch(out, /gone/, "an app that the catalog does not name is not shown");
});

test("the phone's calls map replies to results", async () => {
  const net = await import("../build/phone/net.js");
  const run = async (status, body, call) => {
    globalThis.fetch = async () => ({ ok: status < 300, status, json: async () => body });
    return call();
  };
  const realFetch = globalThis.fetch;
  try {
    assert.equal(await run(200, {}, () => net.pair("ABCD")), "ok");
    assert.equal(await run(403, {}, () => net.pair("ABCD")), "bad");
    assert.deepEqual(await run(404, {}, () => net.pair("ABCD")), { is: "ended" });
    const locked = { is: "locked", seconds: 48 };
    assert.deepEqual(await run(429, { seconds: 48 }, () => net.pair("ABCD")), locked);
    assert.deepEqual(await run(429, { seconds: 48 }, () => net.loadState()), locked);
    assert.deepEqual(await run(401, {}, () => net.loadState()), { is: "code" });
    assert.deepEqual(await run(404, {}, () => net.loadState()), { is: "ended" });
    assert.deepEqual(await run(500, {}, () => net.loadState()), { is: "lost" });
    assert.deepEqual(await run(200, state(), () => net.loadState()), state());
    assert.equal(await run(200, {}, () => net.ask("install")), "");
    assert.equal(await run(409, { code: "NOT_AGREED" }, () => net.ask("install")), "NOT_AGREED");
    assert.equal(await run(500, {}, () => net.ask("install")), "INTERNAL");
    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    assert.equal(await net.ask("stop"), "NETWORK");
    assert.deepEqual(await net.pair("ABCD"), { is: "lost" });
    assert.deepEqual(await net.loadState(), { is: "lost" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("an app page's QR opens that app: the id after the code, only in an id's shape", () => {
  const { readAddress } = require("../build/phone/net.js");
  assert.deepEqual(readAddress("#k7qf/demo-app"), { code: "K7QF", app: "demo-app" });
  assert.deepEqual(readAddress("#K7QF"), { code: "K7QF", app: null });
  assert.deepEqual(readAddress(""), { code: "", app: null });
  for (const odd of ["<img src=x>", "Demo", "a", "x".repeat(41), "../state", "demo app"])
    assert.equal(readAddress("#K7QF/" + odd).app, null, odd);
});

test("a stream that falls silent, ends or forgets the phone says so once", async (t) => {
  const { listen, loadState } = await import("../build/phone/net.js");
  const heard = [];
  let stream;
  const clock = fakeClock(t, ["setTimeout"]);
  globalThis.window = globalThis;
  globalThis.document = { hidden: false, addEventListener: none, removeEventListener: none };
  globalThis.EventSource = class {
    constructor() {
      this.on = {};
      stream = this;
    }
    addEventListener(name, fn) {
      this.on[name] = fn;
    }
    close() {
      heard.push("shut");
    }
  };
  const start = () =>
    listen({
      job: (job) => heard.push(job.entryId),
      state: () => heard.push("state"),
      tv: (tv) => heard.push(tv.page),
      end: (how) => heard.push(how)
    });
  try {
    start();
    stream.on.alive({ data: "" });
    stream.on.queue({ data: '{"entryId":"demo-app"}' });
    stream.on.tv({ data: '{"page":"home"}' });
    clock.tick(2000);
    stream.on.alive({ data: "" });
    clock.tick(2400);
    assert.deepEqual(
      heard,
      ["state", "demo-app", "home"],
      "read again once, at the first sign of life"
    );
    clock.tick(200);
    assert.deepEqual(heard.splice(0), ["state", "demo-app", "home", "shut", "silent"]);
    // while it unpacks and signs an app it has no time for a word: longer for a larger one
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, json: async () => state() });
    await loadState();
    globalThis.fetch = realFetch;
    start();
    stream.on.queue({ data: '{"entryId":"demo-app","step":"sign"}' });
    clock.tick(7000);
    assert.deepEqual(heard.splice(0), ["demo-app"]);
    stream.on.queue({ data: '{"entryId":"demo-app","step":"done"}' });
    clock.tick(2600);
    assert.deepEqual(heard.splice(0), ["demo-app", "shut", "silent"]);
    for (const how of ["closed", "forgotten"]) {
      start();
      stream.on[how]({ data: "" });
      clock.tick(9000);
      assert.deepEqual(heard.splice(0), ["shut", how]);
    }
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.EventSource;
  }
});
