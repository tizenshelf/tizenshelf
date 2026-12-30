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
import { fakeDocument, setClock, until } from "./page-fake.mjs";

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
  tv: { name: "" },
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
    share: 0.252
  });
  // one share for the whole job, as on the TV: the line goes on after the download
  assert.deepEqual(at(job({ state: "running", step: "sign" })), {
    is: "down",
    share: 0.6,
    words: "phone.sign"
  });
  assert.deepEqual(at(job({ state: "running", step: "install", percent: 50 })), {
    is: "down",
    share: 0.8,
    words: "phone.installing"
  });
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

test("the line never goes back: not before the first step is told, nor as the job ends", async () => {
  const { standingOf } = await import("../build/phone/views.js");
  const { withStep } = await import("../build/phone/net.js");
  const one = { entryId: "demo-app", kind: "install" };
  let now = state({ queue: [{ ...one, state: "running" }] });
  const shares = [standingOf(now, "demo-app").share];
  for (const step of [
    { step: "download", percent: 50 },
    { step: "sign" },
    { step: "install", percent: 100 },
    { step: "done" }
  ]) {
    now = withStep(now, { ...one, ...step });
    shares.push(standingOf(now, "demo-app").share);
  }
  assert.deepEqual(shares, [0, 0.3, 0.6, 0.99, 0.99]);
});

test("a search shows what it finds with what the TV says of it, and all apps when nothing matches", async () => {
  const other = entry({ id: "other", name: "Other", badge: "community", category: "tools" });
  const found = (query, standing = { is: "free" }) =>
    view("Results", {
      state: state({ catalog: { entries: [entry(), other] } }),
      query,
      standing: () => standing,
      onOpen: none
    });
  const one = await found("oth");
  assert.doesNotMatch(one, /Demo App/);
  assert.match(one, /Other.*>Not reviewed</s);
  assert.match(one, /Does one thing well/, "the only match says what it is");
  assert.match(await found("demo"), />Reviewed</);
  assert.match(await found("oth", { is: "on" }), /On your TV/);
  assert.match(await found("oth", { is: "down", share: 0.42 }), /Downloading 42\u00a0%/);
  const nothing = await found("<b>kodi");
  assert.match(nothing, /No app matches “&lt;b>kodi”/, "typed words are words, never markup");
  assert.match(nothing, /Demo App.*Other/s);
});

test("an icon is read once: the next visit has its colours, and asks for no file to read", async (t) => {
  const doc = fakeDocument();
  const kept = {};
  let asked = 0;
  const env = {
    document: doc,
    localStorage: {
      getItem: (key) => kept[key] ?? null,
      setItem: (key, value) => (kept[key] = value)
    },
    fetch: async () => ({ blob: async () => ((asked += 1), {}) }),
    createImageBitmap: async () => ({ close: () => undefined })
  };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, env);
  const dom = require("preact");
  const root = doc.documentElement;
  t.after(() => {
    dom.render(null, root);
    Object.assign(globalThis, before);
  });
  const visit = async () => {
    delete require.cache[require.resolve("../build/phone/tile.js")];
    const { Tile } = require("../build/phone/tile.js");
    dom.render(null, root);
    dom.render(h(Tile, { entry: entry(), src: "icon/1" }), root);
    await until(() => root.querySelector('[src="icon/1"]'), "the icon is there");
  };
  await visit();
  assert.equal(asked, 1);
  await visit();
  assert.equal(asked, 1);
  kept.looks = "{broken";
  await visit();
  assert.equal(asked, 2, "what cannot be read is read again");
});

/** Draws the page of apps in a small document; `at` goes to a place. */
function stage(t, props = {}) {
  const doc = fakeDocument((el) => {
    // (no time passes: each move ends at once)
    el.animate = () => {
      const move = { cancel: () => undefined };
      queueMicrotask(() => move.onfinish?.());
      return move;
    };
    el.focus = el.blur = () => undefined;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, bottom: 76, width: 76, height: 76 });
    Object.defineProperty(el, "dataset", { get: () => ({ id: el.getAttribute("data-id") }) });
    const all = el.querySelectorAll.bind(el);
    el.querySelectorAll = (what) => what.split(",").flatMap((one) => all(one));
  });
  doc.querySelector = () => null;
  const env = {
    document: doc,
    window: globalThis,
    innerWidth: 400,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: (el) => el.style,
    IntersectionObserver: class {
      observe() {}
      disconnect() {}
    }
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
  const at = (place, more = {}) =>
    dom.render(
      h(Stage, { state: state(), away: null, place, asked: [], refused: null, ...props, ...more }),
      root
    );
  return { root, at };
}

test("an app lies over the list, and goes when the phone goes back", async (t) => {
  const { root, at } = stage(t);
  at({ app: "demo-app" });
  const page = root.querySelector(".pg");
  assert.equal(page.style.visibility, "visible");
  assert.match(root.querySelector(".pb").className, / on$/, "the bar is the app's");
  await until(() => root.querySelector(".br").inert === true, "the list takes no part");
  at({});
  assert.equal(root.querySelector(".br").inert, false);
  await until(() => page.style.visibility === "hidden", "the app is away");
  assert.match(root.querySelector(".tabs").className, / on$/);
});

test("the apps stay while the TV is away, and the bar says what to do", async (t) => {
  const { root, at } = stage(t);
  at({});
  assert.match(root.textContent, /Demo App.*Apps.*Your TV/s);
  assert.doesNotMatch(root.textContent, /does not answer/);
  at({}, { away: "lost" });
  assert.match(root.textContent, /Demo App.*The TV does not answerTurn it on and open TizenShelf/s);
  assert.doesNotMatch(root.querySelector(".tabs").className, / on$/);
  at({}, { away: "closed" });
  assert.match(root.textContent, /TizenShelf is closed/);
  at({}, { away: null });
  assert.match(root.querySelector(".tabs").className, / on$/);
});

test("the bar's tab has the TV's name without its maker", async () => {
  const tabs = (name) => view("Tabs", { name, tv: false });
  assert.match(await tabs("Samsung QN90C"), /<bdi>QN90C</);
  assert.match(await tabs("Den"), /<bdi>Den</);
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

test("the bar's fill goes on through quick shares, and is never far behind them", async (t) => {
  const { AppBar } = await import("../build/phone/views.js");
  const dom = require("preact");
  let now = 1000;
  let frame = now;
  let move = null;
  const doc = fakeDocument((el) => {
    el.animate = ([{ transform: from }, { transform: to }], { duration }) =>
      (move = { from, to, began: null, duration, cancel: () => (move = null) });
  });
  // the share that a transform shows (the fill is moved in from the start)
  const shown = (transform) => 1 + parseFloat(/\+ (-?[\d.]+)%/.exec(transform)[1]) / 100;
  const place = () => {
    if (!move) return shown(fill().style.transform);
    const part = move.began === null ? 0 : (frame - move.began) / move.duration;
    return shown(move.from) + (shown(move.to) - shown(move.from)) * part;
  };
  const env = {
    document: doc,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({
      transform: "translate(calc(0px + " + String((place() - 1) * 100) + "%),0px) scale(1)"
    })
  };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, globalThis[key]]));
  const clock = performance.now;
  Object.assign(globalThis, env);
  setClock(() => now);
  const root = doc.documentElement;
  const fill = () => root.querySelector(".go").querySelector("i");
  t.after(() => {
    dom.render(null, root);
    setClock(clock);
    Object.assign(globalThis, before);
  });
  const report = (share) => {
    const none = () => undefined;
    const props = { entry: entry(), mine: true, onBack: none, onInstall: none, onStop: none };
    dom.render(h(AppBar, { ...props, standing: { is: "down", share } }), root);
  };
  const told = [];
  let last = 0;
  // a frame each 16 ms, a report each 20 ms
  for (let ms = 0; ms <= 2000; ms += 4) {
    now = 1000 + ms;
    if (ms % 20 === 0) {
      told.push([now, ms / 2000]);
      report(ms / 2000);
    }
    if (ms % 16 !== 0) continue;
    // (as in a browser, a move begins with the first frame after it was asked for, and stands still
    // between two frames)
    frame = now;
    if (move) move.began ??= now;
    if (move && now >= move.began + move.duration) {
      const { onfinish } = move;
      move = null;
      onfinish?.();
    }
    const at = place();
    assert.ok(
      at >= last - 1e-6,
      `at ${String(ms)} ms it goes back from ${String(last)} to ${String(at)}`
    );
    const old = told.filter(([when]) => when <= now - 400).pop();
    if (old) assert.ok(at >= old[1], `at ${String(ms)} ms it shows ${String(at)}, 0.4 s behind`);
    last = at;
  }
  report(0.1);
  assert.equal(move, null, "a new job");
  assert.ok(Math.abs(place() - 0.1) < 1e-6, "starts at once");
});

test("an app's bar offers the one thing to press, and the line under its name says why", async () => {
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
  const page = (standing, extra) =>
    view("AppPage", { entry: entry(extra), state: state(), standing, still: false });
  assert.match(await bar({ is: "free" }), /Back.*Install</s);
  assert.match(await page({ is: "free" }), /demo<.*Review<.*>Reviewed</s);
  assert.match(await page({ is: "free" }, { badge: "community" }), />Not reviewed</);
  const down = { is: "down", share: 0.42 };
  assert.match(await bar(down, { mine: true }), /Downloading 42\u00a0%.*Stop/s);
  // another phone's or the TV's own download is not this phone's to stop
  assert.doesNotMatch(await bar(down), />Stop</);
  assert.match(await page(down), /You can put the phone away/);
  const sign = await bar({ is: "down", share: 0.6, words: "phone.sign" }, { mine: true });
  assert.match(sign, /Signing for this TV.*60\u00a0%/s);
  assert.doesNotMatch(sign, />Stop</);
  assert.match(await bar({ is: "on" }), /On your TV.*remote/s);
  const why = { is: "none", why: "It needs a 2020 TV" };
  assert.match(await page(why), /It needs a 2020 TV/);
  assert.match(await bar(why), /More apps/);
  assert.doesNotMatch(await bar(why), /Install/);
  const failed = { is: "failed", code: "INSTALL_REFUSED_AUTHOR" };
  assert.match(await page(failed), /another certificate/);
  assert.match(await bar(failed), /Try again/);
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

test("your TV lists what runs, what waits and what is installed", async () => {
  const queue = [{ entryId: "demo-app", state: "running" }];
  const apps = [
    { entryId: "demo-app", status: "installed", version: "v1.2.0" },
    { entryId: "gone", version: "1" }
  ];
  const out = await view("TvPage", {
    state: state({ queue, apps }),
    standing: () => ({ is: "down", share: 0.42 }),
    here: true
  });
  assert.match(
    out,
    /Your TV.*Connected.*In progress.*Downloading 42\u00a0%.*On your TV.*1\.2\.0.*Disconnect this phone/s
  );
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
      tv: (tv) => heard.push(tv.name),
      end: (how) => heard.push(how)
    });
  try {
    start();
    stream.on.alive({ data: "" });
    stream.on.queue({ data: '{"entryId":"demo-app"}' });
    stream.on.tv({ data: '{"name":"Den"}' });
    clock.tick(2000);
    stream.on.alive({ data: "" });
    clock.tick(2400);
    assert.deepEqual(
      heard,
      ["state", "demo-app", "Den"],
      "read again once, at the first sign of life"
    );
    clock.tick(200);
    assert.deepEqual(heard.splice(0), ["state", "demo-app", "Den", "shut", "silent"]);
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
