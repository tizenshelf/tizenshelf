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

test("home and search open the community list", async () => {
  const { CommunityLine } = await import("../build/page/community.js");
  const { AllApps } = await import("../build/page/home-tiles.js");
  const { router } = await import("../build/page/router.js");
  const picked = [];
  await press(
    h(AllApps, { entries: [], col: 0, community: 1, onCommunity: () => picked.push("card") }),
    ["home-community"]
  );
  await press(h(CommunityLine, { count: 1, onPick: () => picked.push("line") }), [
    "line-community"
  ]);
  assert.deepEqual(picked, ["card", "line"]);
  const { SearchView } = await import("../build/page/search-view.js");
  await press(h(SearchView, { state: base(), phone: null }), ["line-community"]);
  router.go("home");
});

test("For developers: remove all, DevTools and the add buttons call the store", async () => {
  const { DeveloperPane } = await import("../build/page/screens/settings/developer.js");
  const a = api();
  const state = base({
    apps: [
      {
        entryId: "dev-x",
        packageId: "TsDevAAAAA",
        version: "1",
        counter: 1,
        status: "installed",
        policy: "manual",
        installedAt: "",
        updateVersion: null,
        dev: true,
        name: "X"
      }
    ]
  });
  await press(h(DeveloperPane, { state, api: a }), [
    "set-dev-removeall",
    "set-dt-dev-x",
    "set-dev-npm",
    "set-dev-gh",
    "set-dev-url"
  ]);
  assert.deepEqual(a.calls, [["devRemoveAll"], ["setDevtools", "dev-x", true]]);
  const { extras } = await import("../build/page/components/settings-extras.js");
  extras.liveReload = async () => "watching x";
  extras.addModule = async () => {};
  await press(h(DeveloperPane, { state, api: null }), [
    "set-dev-npm",
    "set-dev-removeall",
    "set-dt-dev-x"
  ]);
  delete extras.liveReload;
  delete extras.addModule;
});

test("every store api call goes to its route", async () => {
  const { createApi } = await import("../build/page/api.js");
  const f = fakeIo();
  await f.io.startService();
  const api = createApi(f.io, "tok");
  await api.state();
  await api.install("a");
  await api.update("a");
  await api.updateAll();
  await assert.rejects(api.undo("a"), /Too late/);
  await api.remove("a");
  await api.setPolicy("a", "ask");
  await api.setSettings({ unreviewed: true });
  await api.refreshCatalog();
  await api.devRemoveAll();
  await api.setDevtools("a", true);
  await api.health();
  assert.deepEqual(
    f.log.requests.map((r) => r[0] + " " + r[1]),
    [
      "GET /state",
      "POST /install",
      "POST /update",
      "POST /update-all",
      "POST /undo",
      "POST /remove",
      "POST /policy",
      "POST /settings",
      "POST /catalog/refresh",
      "POST /dev/remove-all",
      "POST /dev/devtools",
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
      () => events.push("err")
    );
    ES.last.handlers.queue({ data: '{"step":"done"}' });
    ES.last.handlers.queue({ data: "not json" });
    ES.last.onerror();
    stream.close();
    assert.deepEqual(events, [{ type: "queue", data: { step: "done" } }, "err"]);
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
      earlyGroup: false,
      autolaunch: false,
      busyPrefixes: []
    },
    certificate: {
      validUntil: "2028-01-01T00:00:00Z",
      deviceIds: ["ABCD"],
      signsApps: true,
      sharedCopyPresent: true,
      present: true,
      locked: false
    }
  });
  const rows = [{ id: "catalog", ok: false, detail: "old", fix: "refresh-catalog" }];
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

test("the certificate, TizenBrew and open calls go to their routes", async () => {
  const { createApi } = await import("../build/page/api.js");
  const f = fakeIo();
  await f.io.startService();
  const api = createApi(f.io, "tok");
  await api.open("a");
  await api.armBackup();
  await api.lockCertificate("1234");
  await api.unlockCertificate("1234");
  await api.removeSharedCopy();
  await api.tizenbrew();
  assert.deepEqual(
    f.log.requests.map((r) => [r[0] + " " + r[1], r[3]]),
    [
      ["POST /open", { entryId: "a" }],
      ["POST /certificate/backup", undefined],
      ["POST /certificate/lock", { pin: "1234" }],
      ["POST /certificate/unlock", { pin: "1234" }],
      ["POST /certificate/remove-shared", undefined],
      ["GET /tizenbrew", undefined]
    ]
  );
});

test("the wired extras: the backup's passphrase line, TizenBrew's modules as unreviewed apps, or none", async () => {
  const { extras, wireExtras } = await import("../build/page/components/settings-extras.js");
  const { t } = await import("../build/page/i18n.js");
  const saved = { ...extras };
  let found = {
    modules: [{ id: "tt", name: "TizenTube", source: "npm/tt", autolaunch: true }]
  };
  wireExtras({
    armBackup: async () => "correct horse",
    tizenbrew: async () => found
  });
  try {
    assert.equal(await extras.backup(), t("settings.cert.backupReady", { pass: "correct horse" }));
    assert.deepEqual(await extras.tizenbrew(), {
      modules: [
        {
          id: "tt",
          name: "TizenTube",
          source: "npm/tt",
          autolaunch: true,
          kind: "app",
          reviewed: false,
          devtools: false
        }
      ]
    });
    found = null; // TizenBrew is not installed
    assert.equal(await extras.tizenbrew(), null);
  } finally {
    for (const key of Object.keys(extras)) delete extras[key];
    Object.assign(extras, saved);
  }
});
