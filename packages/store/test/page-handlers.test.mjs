import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeIo } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { h, options } = require("preact");
const { render } = require("preact-render-to-string");
await import("../build/page/screens/index.js");

// Renders once while recording every vnode, then calls each wanted item's onSelect.
async function press(root, ids) {
  const seen = [];
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && v.props.id && v.props.onSelect) seen.push(v.props);
    if (before) before(v);
  };
  render(root);
  options.vnode = before;
  for (const id of ids) {
    const found = seen.filter((p) => p.id === id).pop();
    assert.ok(found, "no item " + id);
    found.onSelect();
  }
  return seen.map((p) => p.id);
}

const entry = (id, badge, extra = {}) => ({
  id,
  name: id.toUpperCase(),
  summary: "s",
  category: "tools",
  kind: "wgt",
  source: { type: "github-release", repo: "a/" + id, ownerId: 1, tag: "v1.0.0", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 1024 },
  author: { name: "a", confirmed: false },
  badge,
  privileges: [],
  hosts: ["example.com"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "auto", mergedAt: "2026-12-01T03:00:00Z" },
  ...extra
});
const community = {
  ...entry("noisy", "community"),
  scan: { privileges: [], hosts: [], findings: 1, rules: [] },
  scannedAt: "2026-12-01T03:00:00Z"
};
const base = (extra = {}) => ({
  apps: [],
  queue: [],
  catalog: {
    entries: [entry("listed", "reviewed")],
    fetchedAt: "",
    expires: "",
    stale: false,
    community: [community]
  },
  settings: { language: "en" },
  ...extra
});
const api = () => {
  const calls = [];
  return new Proxy(
    { calls },
    {
      get: (t, k) => (k === "calls" ? calls : (...a) => (calls.push([k, ...a]), Promise.resolve()))
    }
  );
};

test("the app page: install a community app asks first, report opens the QR view", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const { CommunityConfirm, ReportView } = await import("../build/page/app-extra.js");
  const a = api();
  const state = base();
  const store = { status: "ready", state, jobs: {}, api: a };
  await press(h(AppParts, { entry: community, state, store }), ["app-primary", "app-report-btn"]);
  const reviewed = entry("listed", "reviewed");
  await press(h(AppParts, { entry: reviewed, state, store }), ["app-primary"]);
  assert.deepEqual(a.calls, [["install", "listed"]]);
  const done = [];
  await press(
    h(CommunityConfirm, {
      entry: community,
      onInstall: () => done.push("i"),
      onCancel: () => done.push("c")
    }),
    ["app-confirm-cancel", "app-confirm-install"]
  );
  await press(h(ReportView, { entry: community, version: "1", onClose: () => done.push("x") }), [
    "app-report-close"
  ]);
  assert.deepEqual(done, ["c", "i", "x"]);
});

test("the app page of an app this TV cannot run says why and has no Install", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const refused = entry("listed", "reviewed", { refuse: { tizen: "5.5" } });
  const state = base();
  state.catalog.entries = [refused];
  // (an install tried before the TV's version was known: "Try again" would fail the same way)
  const failed = { listed: { kind: "install", code: "NEEDS_TIZEN" } };
  const store = { status: "ready", state, jobs: {}, failed, api: api() };
  const { router } = await import("../build/page/router.js");
  router.go("search");
  router.push("app", { id: "listed" });
  const page = h(AppParts, { entry: refused, state, store });
  const seen = await press(page, ["app-more"]);
  assert.equal(router.current().name, "search", "it leads back to the other apps");
  assert.match(render(page), /It needs a 2020 TV.*f-app-report-end/s);
  assert.deepEqual(
    seen.filter((id) => /^app-(primary|report-btn)$/.test(id)),
    []
  );
});

test("an app with an update waiting opens from its page, also after the update failed", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const app = { entryId: "listed", version: "1", status: "installed", updateVersion: "2" };
  const state = base({ apps: [app] });
  const a = api();
  const page = (failed) => {
    const store = { status: "ready", state, jobs: {}, failed, api: a, dismiss: () => undefined };
    return h(AppParts, { entry: entry("listed", "reviewed"), state, store });
  };
  const buttons = () =>
    render(page({})).match(/(?<=id="f-)app-(primary|open|again|report-btn|remove)(?=")/g);
  await press(page({}), ["app-open", "app-primary"]);
  assert.deepEqual(a.calls.splice(0), [
    ["open", "listed"],
    ["update", "listed"]
  ]);
  // three buttons fit beside the picture
  assert.deepEqual(buttons(), ["app-primary", "app-open", "app-remove"]);
  const failed = page({ listed: { kind: "update", code: "HASH_MISMATCH" } });
  assert.match(render(failed), /f-app-report-end.*Report this failure/s);
  await press(failed, ["app-open"]);
  assert.deepEqual(a.calls.splice(0), [["open", "listed"]]);
  // without an update the main button opens it, and there is one
  app.updateVersion = null;
  assert.doesNotMatch(render(page({})), /f-app-(open|again)/);
  // signed with another key, it can be installed again, and says why
  app.otherKey = true;
  assert.deepEqual(buttons(), ["app-primary", "app-again", "app-remove"]);
  assert.match(render(page({})), /Its updates need a new install/);
  app.withdrawn = "It sent data home";
  assert.doesNotMatch(render(page({})), /f-app-again/, "not the version that was withdrawn");
});

test("home's community tile opens search", async () => {
  const { AllApps } = await import("../build/page/home-tiles.js");
  const { router } = await import("../build/page/router.js");
  const picked = [];
  await press(
    h(AllApps, {
      entries: [],
      community: 1,
      row: -1,
      onCommunity: () => picked.push("card")
    }),
    ["home-community"]
  );
  assert.deepEqual(picked, ["card"]);
  router.go("home");
});

test("For developers: the switch calls the store", async () => {
  const { DeveloperPane } = await import("../build/page/screens/settings/developer.js");
  const { createStore, replaceShared } = require("../build/page/state.js");
  replaceShared(createStore(fakeIo().io));
  const a = api();
  const state = base({ settings: { language: "en", testing: true } });
  await press(h(DeveloperPane, { state, api: a }), ["set-dev-testing"]);
  assert.deepEqual(a.calls, [["setSettings", { testing: false }]]);
  // before the service answers, nothing is called
  await press(h(DeveloperPane, { state, api: null }), ["set-dev-testing"]);
  assert.equal(a.calls.length, 1);
});

test("every store api call goes to its route", async () => {
  const { createApi } = await import("../build/page/api.js");
  const f = fakeIo();
  await f.io.startService();
  const api = createApi(f.io, "tok");
  await api.state();
  await api.install("a");
  await api.update("a");
  await assert.rejects(api.undo("a"), /Too late/);
  await api.remove("a");
  await api.setPolicy("a", "ask");
  await api.setSettings({ unreviewed: true });
  await api.refreshCatalog();
  await api.testingRefresh();
  await api.health();
  assert.deepEqual(
    f.log.requests.map((r) => r[0] + " " + r[1]),
    [
      "GET /state",
      "POST /install",
      "POST /update",
      "POST /undo",
      "POST /remove",
      "POST /policy",
      "POST /settings",
      "POST /catalog/refresh",
      "POST /testing/refresh",
      "GET /health"
    ].map((x) => x)
  );
});

test("the browser io reads the token, starts the service, calls http and listens to events", async () => {
  const { browserIo } = await import("../build/page/api.js");
  const launched = [];
  class Control {
    constructor(...a) {
      this.a = a;
    }
  }
  const read = [];
  const tizen = {
    filesystem: {
      resolve: (path, ok) => (read.push(path), ok({ readAsText: (done) => done("tok\n") }))
    },
    application: { launchAppControl: (c, id, ok) => (launched.push(id), ok()) },
    ApplicationControl: Control,
    ApplicationControlData: Control
  };
  const sent = [];
  class XHR {
    open(m, u) {
      sent.push(m + " " + u);
    }
    setRequestHeader() {}
    send() {
      this.status = 200;
      this.responseText = this.fail ? "" : '{"a":1}';
      this.onload();
    }
  }
  class ES {
    constructor(url) {
      ES.last = this;
      this.url = url;
      this.handlers = {};
    }
    addEventListener(type, fn) {
      this.handlers[type] = fn;
    }
    close() {
      this.closed = true;
    }
  }
  const saved = {
    window: globalThis.window,
    XMLHttpRequest: globalThis.XMLHttpRequest,
    EventSource: globalThis.EventSource
  };
  globalThis.window = { tizen };
  globalThis.XMLHttpRequest = XHR;
  globalThis.EventSource = ES;
  try {
    const io = browserIo();
    assert.equal(await io.readToken(), "tok");
    // The service's port note is read as it is, from the same private folder.
    assert.equal(await io.readPortNote(), "tok\n");
    assert.deepEqual(read, ["wgt-private/token", "wgt-private/port-problem.json"]);
    await io.startService();
    assert.deepEqual(launched, ["TizenShelf.Svc"]);
    assert.deepEqual(await io.request("POST", "/x", "t", { a: 1 }), {
      status: 200,
      body: { a: 1 }
    });
    assert.equal(sent[0], "POST http://127.0.0.1:2790/x");
    const events = [];
    const stream = io.openEvents(
      "/events",
      (e) => events.push(e),
      () => events.push("err"),
      () => events.push("open")
    );
    ES.last.onopen();
    ES.last.handlers.queue({ data: '{"step":"done"}' });
    ES.last.handlers.queue({ data: "not json" });
    ES.last.onerror();
    stream.close();
    assert.deepEqual(events, ["open", { type: "queue", data: { step: "done" } }, "err"]);
    assert.equal(ES.last.closed, true);
    await io.wait(1);
    globalThis.window = {};
    assert.equal(await io.readToken(), null);
    await io.startService();
  } finally {
    Object.assign(globalThis, saved);
    if (saved.window === undefined) delete globalThis.window;
  }
});

test("the browser io gives no token, no start and a network error when the TV says no", async () => {
  const { browserIo } = await import("../build/page/api.js");
  // Calls a Tizen call's error callback (its last function argument).
  const fail = (...args) => args.filter((a) => typeof a === "function").pop()();
  const throws = () => {
    throw new Error("not allowed");
  };
  class Control {}
  class XHR {
    open() {}
    setRequestHeader() {}
    send() {
      // what the browser does once xhr.timeout has passed (the page must have set one)
      if (this.silent) return this.timeout > 0 ? this.ontimeout() : undefined;
      if (this.down) return this.onerror();
      this.status = 403;
      this.responseText = "";
      this.onload();
    }
  }
  const saved = { window: globalThis.window, XMLHttpRequest: globalThis.XMLHttpRequest };
  globalThis.XMLHttpRequest = XHR;
  const io = browserIo();
  try {
    for (const tizen of [
      // no token file, a file that cannot be read, a filesystem that throws
      { filesystem: { resolve: fail } },
      { filesystem: { resolve: (p, ok) => ok({ readAsText: fail }) } },
      { filesystem: { resolve: throws } }
    ]) {
      globalThis.window = { tizen };
      assert.equal(await io.readToken(), null);
      assert.equal(await io.readPortNote(), null);
    }
    for (const launchAppControl of [fail, throws]) {
      globalThis.window = {
        tizen: {
          application: { launchAppControl },
          ApplicationControl: Control,
          ApplicationControlData: Control
        }
      };
      await io.startService(); // settles all the same
    }
    // A 403 has no JSON body; no answer at all is a network error.
    assert.deepEqual(await io.request("GET", "/state", "", null), { status: 403, body: null });
    XHR.prototype.down = true;
    await assert.rejects(io.request("GET", "/state", "", null), /network/);
    // a program that takes the connection and never answers: the request gives up, with a bound
    XHR.prototype.silent = true;
    await assert.rejects(io.request("GET", "/whoami", "", null), /timeout/);
    // Node 18 (the TV's service runtime) has no global crypto; its webcrypto is the same API.
    globalThis.window = { crypto: globalThis.crypto || (await import("node:crypto")).webcrypto };
    const nonce = io.nonce();
    assert.match(nonce, /^[0-9a-f]{32}$/);
    assert.notEqual(io.nonce(), nonce);
  } finally {
    Object.assign(globalThis, saved);
    if (saved.window === undefined) delete globalThis.window;
    if (saved.XMLHttpRequest === undefined) delete globalThis.XMLHttpRequest;
  }
});

// Presses every item a pane draws, with a recording store behind it.
async function pressEvery(root) {
  const seen = [];
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && v.props.id && v.props.onSelect) seen.push(v.props);
    if (before) before(v);
  };
  render(root);
  options.vnode = before;
  for (const p of seen) p.onSelect();
  return seen.length;
}

test("the settings panes call the store from every button", async () => {
  const a = api();
  const state = base({
    settings: {
      quietStart: "23:30",
      quietEnd: "07:00",
      unreviewed: false,
      language: "en",
      earlyGroup: false
    },
    certificate: {
      validUntil: "2028-01-01T00:00:00Z",
      deviceIds: ["ABCD"],
      signsApps: true,
      sharedCopyPresent: true,
      present: true
    }
  });
  const rows = [{ id: "catalog", ok: false, code: "catalog-stale", fix: "refresh-catalog" }];
  let pressed = 0;
  for (const [file, name, props] of [
    ["updates", "UpdatesPane", { state, api: a }],
    ["certificate", "CertificatePane", { state }],
    ["health", "HealthPane", { api: a, rows }],
    ["language", "LanguagePane", { state, api: a }],
    ["unreviewed", "UnreviewedPane", { state, api: a }]
  ]) {
    const mod = await import("../build/page/screens/settings/" + file + ".js");
    pressed += await pressEvery(h(mod[name], props));
  }
  assert.ok(pressed > 15);
  assert.ok(a.calls.some((c) => c[0] === "setSettings"));
});

test("the certificate and open calls go to their routes", async () => {
  const { createApi } = await import("../build/page/api.js");
  const f = fakeIo();
  await f.io.startService();
  const api = createApi(f.io, "tok");
  await api.open("a");
  await api.removeSharedCopy();
  assert.deepEqual(
    f.log.requests.map((r) => [r[0] + " " + r[1], r[3]]),
    [
      ["POST /open", { entryId: "a" }],
      ["POST /certificate/remove-shared", undefined]
    ]
  );
});
