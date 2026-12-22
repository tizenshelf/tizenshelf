import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { buildWidget } from "../scripts/build-widget.mjs";
import { tempDir } from "./helpers.mjs";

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
  catalog: { entries: [entry()] },
  ...extra
});

test("the phone page builds for modern browsers and is served by the phone server", async () => {
  const { stage } = await buildWidget({ outDir: tempDir("os-phone-build-"), env: {} });
  const html = readFileSync(path.join(stage, "phone", "index.html"), "utf8");
  assert.match(html, /name="viewport"/);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i);
  const css = readFileSync(path.join(stage, "phone", "phone.css"), "utf8");
  assert.match(css, /#fff8f5/); // the light surface
  assert.match(css, /#9a4521/); // the terracotta primary
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{[^}]*#1a110d/); // the dark scheme
  assert.doesNotMatch(css, /var\(--|display:grid|[{;]gap:|backdrop-filter/);
  const js = readFileSync(path.join(stage, "phone", "phone.js"), "utf8");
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
  for (const name of ["", "phone.js", "phone.css", "overpass.woff2"]) {
    const url = new URL(phone.url);
    const status = await new Promise((resolve) =>
      http.get({ host: "127.0.0.1", port: phone.port, path: url.pathname + name }, (r) => {
        r.resume();
        resolve(r.statusCode);
      })
    );
    assert.equal(status, 200, name);
  }
  phone.close();
});

test("every phone string key used in the views is defined", async () => {
  const source = readFileSync(path.join(here, "..", "src", "phone", "views.tsx"), "utf8");
  const used = new Set([...source.matchAll(/"(phone\.[A-Za-z]+)"/g)].map((m) => m[1]));
  const { t } = await import("../build/page/i18n.js");
  await import("../build/phone/views.js");
  for (const key of used) assert.notEqual(t(key), key, key);
});

test("the list shows icon, badge and an install button per state", async () => {
  const { ListView } = await import("../build/phone/views.js");
  const props = (s) => ({ state: s, query: "", onQuery() {}, onOpen() {}, onInstall() {} });
  const idle = render(h(ListView, props(state())));
  assert.match(idle, /Demo App/);
  assert.match(idle, /Reviewed/);
  assert.match(idle, />Install on TV</);
  const installed = render(
    h(
      ListView,
      props(state({ apps: [{ entryId: "demo-app", status: "installed", version: "1" }] }))
    )
  );
  assert.match(installed, /disabled/);
  assert.match(installed, />Installed</);
  const queued = render(
    h(
      ListView,
      props(state({ queue: [{ entryId: "demo-app", kind: "install", state: "queued" }] }))
    )
  );
  assert.match(queued, />Queued</);
  const job = { entryId: "demo-app", kind: "remove", state: "running" };
  const removing = render(h(ListView, props(state({ queue: [job] }))));
  assert.match(removing, />Removing</);
  const none = render(h(ListView, { ...props(state()), query: "zzz" }));
  assert.match(none, /No app matches/);
  assert.match(none, /0 apps/);
  assert.match(render(h(ListView, { ...props(state()), query: "VIDEO" })), /Demo App/);
});

test("the app page has the checks and the access list with the DevTools warning", async () => {
  const { DetailView } = await import("../build/phone/views.js");
  const out = render(
    h(DetailView, { entry: entry(), state: state(), onBack() {}, onInstall() {} })
  );
  for (const stop of ["Source", "Pinned", "Reviewed", "Your TV"])
    assert.match(out, new RegExp(">" + stop + "<"));
  assert.match(out, /Sites it may reach<ul><li>youtube\.com<\/li><\/ul>/);
  assert.match(out, /Media keys on the remote/);
  assert.match(out, /DevTools open on your network/);
  assert.match(out, /1\.9\.0/);
  assert.match(out, /2\.4 MB/);
  assert.match(out, /github\.com\/demo\/app/);
});

test("an install the TV could not finish says why on the phone", async () => {
  const { installFailed } = await import("../build/phone/views.js");
  const failures = { "demo-app": "INSTALL_REFUSED_AUTHOR", other: "SDB_TIMEOUT" };
  assert.equal(
    installFailed(state({ failures }), "demo-app"),
    "An earlier TizenShelf installed this app. Update it on the TV."
  );
  assert.match(installFailed(state({ failures }), "other"), /could not add that app/);
  // not what this phone asked for, and not while it is tried again
  assert.equal(installFailed(state({ failures }), ""), "");
  const queue = [{ entryId: "other", kind: "install", state: "queued" }];
  assert.equal(installFailed(state({ failures, queue }), "other"), "");
});

test("the dock shows the running job with its percent", async () => {
  const { Dock } = await import("../build/phone/views.js");
  const out = render(
    h(Dock, {
      state: state({
        queue: [{ entryId: "demo-app", kind: "install", state: "running", step: "x", percent: 64 }]
      })
    })
  );
  assert.match(out, />Now</);
  assert.match(out, /Demo App/);
  assert.match(out, /width:64%/);
  assert.equal(render(h(Dock, { state: state() })), "");
});

test("pairing view shows the right message per failure", async () => {
  const { PairView } = await import("../build/phone/views.js");
  const view = (error) => render(h(PairView, { error, busy: false, onPair() {} }));
  assert.match(view("bad"), /not right/);
  assert.match(view("locked"), /Wait a minute/);
  assert.match(view("error"), /does not answer/);
  assert.doesNotMatch(view(null), /class="err"/);
});

test("the phone's calls map replies to results", async () => {
  const net = await import("../build/phone/net.js");
  const reply = (status, body) => async () => ({
    ok: status < 300,
    status,
    json: async () => body
  });
  const run = async (status, body, call) => {
    globalThis.fetch = reply(status, body);
    return call();
  };
  assert.equal(await run(200, {}, () => net.pair("ABCD")), "ok");
  assert.equal(await run(403, {}, () => net.pair("ABCD")), "bad");
  assert.equal(await run(429, {}, () => net.pair("ABCD")), "locked");
  assert.equal(await run(500, {}, () => net.pair("ABCD")), "error");
  assert.equal(await run(401, {}, () => net.loadState()), "unpaired");
  assert.deepEqual(await run(200, { apps: [] }, () => net.loadState()), { apps: [] });
  assert.equal(await run(500, {}, () => net.loadState()), null);
  assert.equal(await run(200, {}, () => net.install("demo-app")), "");
  assert.equal(
    await run(409, { code: "JOB_RUNNING" }, () => net.install("demo-app")),
    "JOB_RUNNING"
  );
  assert.equal(
    await run(500, {}, () => net.install("demo-app")),
    "INTERNAL",
    "a refusal with no code"
  );
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  assert.equal(await net.install("demo-app"), "NETWORK");
  // a refusal reads as words, never as its code
  const { failedText } = await import("../build/phone/views.js");
  assert.equal(failedText("JOB_RUNNING"), "That app is already on its way to the TV.");
  assert.equal(failedText("BAD_CODE"), failedText("NOT_PAIRED"));
  assert.equal(failedText("INTERNAL"), "The TV could not add that app. Try again on the TV.");
  assert.equal(await net.pair("ABCD"), "error");
  assert.equal(await net.loadState(), null);
  assert.equal(net.versionOf(entry()), "1.9.0");
  assert.equal(
    net.versionOf(
      entry({ source: { type: "npm", package: "p", version: "2.0.0", maintainers: [] } })
    ),
    "2.0.0"
  );
});

test("taps and keys on the list and the app page call back with the entry id", async () => {
  const { ListView, DetailView } = await import("../build/phone/views.js");
  const calls = [];
  const fake = {
    key: "Enter",
    stopPropagation() {},
    preventDefault() {},
    currentTarget: { value: "pod" }
  };
  const press = (node) => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(press);
    if (typeof node.type === "function") return press(node.type(node.props));
    for (const [name, value] of Object.entries(node.props ?? {})) {
      if (/^on[A-Z]/.test(name) && typeof value === "function") value(fake);
    }
    press(node.props?.children);
  };
  const on = {
    onQuery: (q) => calls.push("query:" + q),
    onOpen: (id) => calls.push("open:" + id),
    onInstall: (id) => calls.push("install:" + id),
    onBack: () => calls.push("back")
  };
  press(ListView({ state: state(), query: "", ...on }));
  assert.deepEqual(new Set(calls), new Set(["query:pod", "open:demo-app", "install:demo-app"]));
  calls.length = 0;
  press(DetailView({ entry: entry(), state: state(), ...on }));
  assert.deepEqual(new Set(calls), new Set(["back", "install:demo-app"]));
});

test("the phone's views at their edges: npm and verified apps, no catalog, the dock's states", async () => {
  const { DetailView, Dock, InstallButton, ListView, Header } =
    await import("../build/phone/views.js");
  const none = () => undefined;
  const npm = entry({
    badge: "verified",
    source: { type: "npm", package: "demo", version: "2.0.0", maintainers: [] }
  });
  const detail = render(
    h(DetailView, { entry: npm, state: state(), onBack: none, onInstall: none })
  );
  assert.doesNotMatch(detail, /github\.com/, "an npm app names no repository");
  assert.match(detail, /os-badge/);
  const community = render(
    h(DetailView, {
      entry: entry({ badge: "community" }),
      state: state(),
      onBack: none,
      onInstall: none
    })
  );
  assert.match(community, /<li class="o"><i><\/i>Reviewed/, "the review stop is open");
  assert.match(
    render(
      h(ListView, {
        state: state({ catalog: null }),
        query: "",
        onQuery: none,
        onOpen: none,
        onInstall: none
      })
    ),
    /class="empty"/
  );
  const running = state({ queue: [{ entryId: "demo-app", state: "running" }] });
  assert.match(
    render(h(InstallButton, { entry: entry(), state: running, onInstall: none })),
    /Installing/
  );
  // no running job: the first queued one, by id when the catalog does not name it, at 0 %
  const queued = render(
    h(Dock, { state: state({ queue: [{ entryId: "gone", state: "queued" }] }) })
  );
  assert.match(queued, /Queued/);
  assert.match(queued, />gone</);
  assert.match(queued, /width:0%/);
  // running with no percent yet: the line runs, no number
  const step = render(
    h(Dock, { state: state({ queue: [{ entryId: "gone", state: "running" }] }) })
  );
  assert.match(step, /class="os-run pr"/);
  assert.doesNotMatch(step, /\d%</);
  assert.equal(render(h(Dock, { state: state() })), "");
  const early = state({
    catalog: null,
    queue: [{ entryId: "first", state: "running", percent: 5 }]
  });
  assert.match(render(h(Dock, { state: early })), />first</, "no catalog yet: the id");
  globalThis.location = { hostname: "tizenshelf.local" };
  try {
    assert.match(render(h(Header, {})), /tizenshelf\.local/);
  } finally {
    delete globalThis.location;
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

test("the pairing form sends the code in capitals, only once it has four characters", async () => {
  const preact = require("preact");
  const { fakeDocument, until } = await import("./page-fake.mjs");
  const { PairView } = await import("../build/phone/views.js");
  globalThis.document = fakeDocument();
  try {
    const box = globalThis.document.createElement("div");
    const paired = [];
    preact.render(
      h(PairView, { error: null, busy: false, onPair: (code) => paired.push(code) }),
      box
    );
    const form = box.firstChild;
    const input = form.querySelector('[type="text"]');
    const button = form.querySelector('[type="submit"]');
    // as a browser does: every listener of that type, called on the element
    const fire = (el, type, event) => {
      for (const name of Object.keys(el.listeners)) {
        if (name.toLowerCase() === type) {
          for (const fn of el.listeners[name]) fn.call(el, { type: name, ...event });
        }
      }
    };
    const type = (text) => fire(input, "input", { currentTarget: { value: text } });
    let prevented = 0;
    const submit = () => fire(form, "submit", { preventDefault: () => prevented++ });
    type("ab1");
    assert.notEqual(button.getAttribute("disabled"), null);
    submit();
    type("ab12");
    await until(() => button.getAttribute("disabled") === null, "the button is enabled");
    submit();
    assert.deepEqual(paired, ["AB12"]);
    assert.equal(prevented, 2, "the page never reloads");
    preact.render(null, box);
  } finally {
    delete globalThis.document;
  }
});
