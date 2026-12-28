import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { boardCounts, boardRows } from "../build/page/board-model.js";
import { primaryOf, rowLine } from "../build/page/board-row.js";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render: renderHtml } = require("preact-render-to-string");
// versions inside a sentence are held left to right by marks the eye does not see
const render = (node) => renderHtml(node).replace(/[\u202A\u202C]/g, "");

const entry = (id, name, category, summary) => ({ id, name, category, summary });
const app = (entryId, o) => ({
  entryId,
  packageId: entryId + "pkg",
  version: "1.0.0",
  counter: 1,
  status: "installed",
  policy: "auto",
  installedAt: "2026-12-01T20:58:00Z",
  updateVersion: null,
  ...o
});
const state = {
  apps: [
    app("a", { version: "1.8.2", updateVersion: "1.9.0", status: "installing" }),
    app("b", { updateVersion: "2.0.0", status: "installing" }),
    app("c", {
      version: "10.9.6",
      previous: { version: "10.9.4", counter: 1, sha256: "x", expires: "2026-12-08T00:00:00Z" }
    }),
    app("d", { updateVersion: "1.1.0", policy: "ask" }),
    app("e", {})
  ],
  queue: [
    { entryId: "a", kind: "update", reason: "auto", state: "running", percent: 64 },
    { entryId: "b", kind: "update", reason: "auto", state: "queued" }
  ],
  catalog: {
    entries: [
      entry("a", "Alpha", "video", "Plays things"),
      entry("b", "Beta", "audio", "Podcasts"),
      entry("c", "Gamma", "video", "Pod player"),
      entry("d", "Delta", "tools", "x"),
      entry("e", "Epsilon", "games", "x")
    ],
    fetchedAt: "",
    expires: "",
    stale: false
  },
  settings: { quietStart: "23:30", quietEnd: "07:00" }
};

test("the board orders now, next, undoable, available, current", () => {
  const rows = boardRows(state, { a: { kind: "update", step: "download", percent: 70 } });
  assert.deepEqual(
    rows.map((r) => [r.id, r.status, r.timeKind]),
    [
      ["a", "running", "now"],
      ["b", "waiting", "next"],
      ["c", "updated", "time"],
      ["d", "available", "none"],
      ["e", "current", "none"]
    ]
  );
  assert.equal(rows[0].job.percent, 70, "live SSE progress wins over the snapshot");
  assert.deepEqual([rows[0].from, rows[0].to], ["1.8.2", "1.9.0"]);
  assert.deepEqual([rows[2].from, rows[2].to], ["10.9.4", "10.9.6"]);
  assert.equal(rows[2].undoUntil, "2026-12-08T00:00:00Z");
  assert.equal(rows[3].canUpdate, true);
  assert.equal(rows[0].canUpdate, false);
});

test("filters and counts", () => {
  assert.deepEqual(boardCounts(state, {}), { all: 5, updates: 3, installing: 2 });
  assert.deepEqual(
    boardRows(state, {}, "installing").map((r) => r.id),
    ["a", "b"]
  );
});

test("My apps groups the apps and says in one line where each stands", async () => {
  await import("../build/page/screens/index.js");
  const { Board } = await import("../build/page/board-view.js");
  const board = render(h(Board, { state, jobs: {}, api: null }));
  assert.match(board, /My apps/);
  assert.match(board, /In progress.*Alpha.*Beta.*Waiting for you.*Delta.*Installed.*Gamma/);
  assert.match(board, /Update ready: 1\.0\.0 to 1\.1\.0\./);
  assert.match(board, /Version 1\.0\.0\. Up to date\./);
  // a version that is a build date reads as the date inside the sentence too
  const dated = {
    ...state,
    apps: [app("d", { version: "2026-11-20", updateVersion: "2026-12-01" })]
  };
  assert.match(
    render(h(Board, { state: dated, jobs: {}, api: null })),
    /Update ready: Build of Nov 20(, 2026)? to Build of Dec 1(, 2026)?\./
  );
  const empty = (filter) =>
    render(h(Board, { state: { ...state, apps: [] }, jobs: {}, api: null, filter }));
  // no apps: a message and a way to find some, no filter
  assert.match(empty("all"), /Apps you install from TizenShelf appear here\..*Browse apps/);
  assert.doesNotMatch(empty("all"), /tab-all/);
  // a filter with nothing in it is left out unless it is the chosen one
  const one = { ...state, apps: [state.apps[4]], queue: [] };
  const bar = (filter) => render(h(Board, { state: one, jobs: {}, api: null, filter }));
  assert.match(bar("all"), /tab-all/);
  assert.doesNotMatch(bar("all"), /tab-updates|tab-installing/);
  assert.match(bar("installing"), /tab-installing.*Nothing is installing/);
});

// Drives the handlers: renders once while recording every vnode, then calls each item's onSelect.
async function press(vnodeRoot, ids) {
  const { options } = require("preact");
  const seen = [];
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && v.props.id && v.props.onSelect) seen.push(v.props);
    if (before) before(v);
  };
  render(vnodeRoot);
  options.vnode = before;
  for (const id of ids) {
    const found = seen.filter((p) => p.id === id).pop();
    assert.ok(found, "no item " + id);
    found.onSelect();
  }
  return seen.map((p) => p.id);
}

const service = () => {
  const calls = [];
  const api = { calls };
  for (const m of ["undo", "update", "remove", "setPolicy", "open", "install"])
    api[m] = (...a) => {
      calls.push([m, ...a]);
      return Promise.resolve();
    };
  return api;
};

test("OK on a row presses its one action, and the focused row offers More", async () => {
  await import("../build/page/screens/index.js");
  const { Board } = await import("../build/page/board-view.js");
  const { focus } = await import("../build/page/focus.js");
  const api = service();
  focus.clear();
  focus.register("row-d", { x: 0, y: 0, w: 10, h: 10 });
  focus.set("row-d");
  const ids = await press(h(Board, { state, jobs: {}, api }), ["row-d", "row-e"]);
  assert.deepEqual(api.calls, [
    ["update", "d"],
    ["open", "e"]
  ]);
  assert.ok(ids.includes("act-d:more") && !ids.includes("act-e:more"));
  // in progress, a row has no white button: OK opens More
  const rows = boardRows(state, {});
  assert.deepEqual(
    rows.map((r) => primaryOf(r)),
    [null, null, "open", "update", "open"]
  );
  assert.equal(primaryOf({ ...rows[4], withdrawn: "x" }), "remove");
  focus.clear();
});

test("an app that a cut install took keeps its row, to install it or to let it go", async () => {
  await import("../build/page/screens/index.js");
  const { Board, Sheet } = await import("../build/page/board-view.js");
  const api = service();
  const gone = {
    ...state.apps[4],
    entryId: "gone",
    status: "installing",
    updateVersion: "9.0.0",
    withdrawn: "x"
  };
  const cut = { ...state, apps: [], queue: [], lost: [gone] };
  const [row] = boardRows(cut, {});
  assert.deepEqual([row.status, row.canUpdate, primaryOf(row)], ["lost", false, "install"]);
  assert.equal(rowLine(row), "It did not install");
  await press(h(Board, { state: cut, jobs: {}, api }), ["row-gone"]);
  const sheet = h(Sheet, { row, ask: false, api, onClose() {} });
  assert.doesNotMatch(render(sheet), /Automatic|Open</);
  await press(sheet, ["sheet-open", "sheet-remove"]);
  assert.deepEqual(api.calls, [
    ["install", "gone"],
    ["install", "gone"],
    ["remove", "gone"]
  ]);
  // while its install runs it is one row
  const job = { entryId: "gone", kind: "install", reason: "user", state: "running" };
  assert.deepEqual(
    boardRows({ ...cut, queue: [job] }, {}).map((r) => r.status),
    ["running"]
  );
});

test("the sheet calls the service, and Remove asks before it removes", async () => {
  await import("../build/page/screens/index.js");
  const { Sheet } = await import("../build/page/board-view.js");
  const api = service();
  const row = boardRows(state, {}).find((r) => r.id === "c");
  const asked = [];
  const left = [];
  let closed = 0;
  const sheet = (ask) =>
    h(Sheet, {
      row,
      ask,
      api,
      onAsk: (a) => asked.push(a),
      onClose: () => (closed += 1),
      onLeave: (screen, params) => left.push([screen, params])
    });
  const html = render(sheet(false));
  assert.match(html, /Undo update.*Until Dec 8/);
  assert.match(html, />Automatic<.*>Ask me<.*>Manual</s, "the words of Settings");
  const store = (policy) =>
    render(h(Sheet, { row: { ...row, self: true, policy }, ask: false, api }));
  assert.match(store("auto"), /Updates itself.*Only while TizenShelf is open/);
  assert.doesNotMatch(store("ask"), /Updates itself/);
  await press(sheet(false), [
    "sheet-open",
    "sheet-policy-ask",
    "sheet-undo",
    "sheet-remove",
    "sheet-page"
  ]);
  assert.deepEqual(api.calls, [
    ["open", "c"],
    ["setPolicy", "c", "ask"],
    ["undo", "c"]
  ]);
  assert.deepEqual(asked, [true]);
  assert.deepEqual(left, [["app", { id: "c" }]]);
  const undone = h(Sheet, { row: { ...row, undone: "2.1" }, ask: false, api, onClose() {} });
  assert.match(render(undone), />Update<.*2\.1/);
  await press(undone, ["sheet-update"]);
  assert.deepEqual(api.calls.pop(), ["update", "c"]);
  assert.match(render(sheet(true)), /Remove Gamma from this TV\?.*Keep/);
  await press(sheet(true), ["sheet-keep", "sheet-remove"]);
  assert.deepEqual(asked, [true, false]);
  assert.deepEqual(api.calls.pop(), ["remove", "c"]);
  assert.equal(closed, 3);
});

test("rows: a staged next version, clock times, a job with no percent yet, an unreadable date", async () => {
  const { BoardRowView } = await import("../build/page/board-row.js");
  const at = (hh, mm) => new Date(2026, 11, 1, hh, mm).toISOString();
  const s = {
    ...state,
    apps: [
      app("a", { next: { version: "2.1.0", counter: 2 }, updateVersion: "2.0.0" }),
      app("c", {
        installedAt: at(9, 5),
        previous: { version: "1.0.0", counter: 1, sha256: "x", expires: "not a date" }
      }),
      app("d", {
        installedAt: at(14, 30),
        previous: { version: "1.0.0", counter: 1, sha256: "x", expires: "2026-12-08T00:00:00Z" }
      }),
      app("e", {
        installedAt: "never",
        previous: { version: "0.1.0", counter: 1, sha256: "x", expires: "" }
      })
    ],
    queue: [{ entryId: "a", kind: "update", reason: "auto", state: "running", step: "sign" }]
  };
  const rows = boardRows(s, {});
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(byId.a.to, "2.1.0", "the staged version is the one coming");
  assert.deepEqual([byId.c.time, byId.d.time, byId.e.time], ["09:05", "14:30", ""]);
  const view = (row, open) =>
    h(BoardRowView, { row, initial: false, open, focused: open, onPrimary() {}, onMore() {} });
  const html = render(h("div", null, [view(byId.a, false), view(byId.c, true)]));
  assert.match(html, /class="job-b"[^>]*>.*class="os-run"/, "a step with no percent runs the line");
  assert.match(html, /Signing for this TV<.*2\.1\.0</);
  assert.match(html, /Updated at 09:05\.</, "an unreadable date is left out");
  assert.match(html, /os-btn ma-btn f.*Open.*More/, "the focused row's button is white");
});

test("a board opened on a filter shows only its rows", async () => {
  await import("../build/page/screens/index.js");
  const { Board } = await import("../build/page/board-view.js");
  const html = render(h(Board, { state, jobs: {}, api: null, filter: "updates" }));
  assert.match(html, /Delta/);
  assert.doesNotMatch(html, /Gamma/, "it is updated");
  assert.doesNotMatch(html, /Epsilon/);
});

test("a row's sentence: a running job's step, an app the catalog dropped", () => {
  const line = (row) => rowLine({ policy: "auto", withdrawn: null, ...row }).replace(/[‪‬]/g, "");
  const runs = (kind, step) => line({ status: "running", job: { kind, step } });
  assert.equal(runs("install", "download"), "Downloading");
  assert.equal(runs("remove", "remove"), "Removing");
  assert.equal(line({ status: "updated", time: "", undoUntil: null }), "Updated.");
  assert.match(line({ status: "unlisted" }), /No longer in the catalog/);
  assert.equal(line({ status: "current", from: "v2.0" }), "Version 2.0. Up to date.");
  assert.equal(
    line({ status: "current", from: "v2.0", needsNewerTv: true }),
    "The newest version needs a newer TV."
  );
  assert.equal(
    line({ status: "current", from: "v2.0", undone: "2.1" }),
    "Version 2.0. Update undone."
  );
  // found on the TV, at a version nobody knows
  assert.equal(line({ status: "current", from: "" }), "Installed");
  assert.equal(line({ status: "available", from: "", to: "2.0" }), "Installed");
  assert.match(
    line({ status: "current", from: "2026-11-20" }),
    /^Build of Nov 20(, 2026)?\. Up to date\.$/
  );
});

test("an update that removes the app first waits for the person", async () => {
  const { Board } = await import("../build/page/board-view.js");
  const found = { ...state.apps[4], version: "1.0", updateVersion: "2.0", otherKey: true };

  const s = { ...state, apps: [found], queue: [] };
  assert.equal(rowLine(boardRows(s, {})[0]), "Update ready. It needs your OK.");
  assert.match(render(h(Board, { state: s, jobs: {}, api: null })), /Waiting for you/);
});

test("a first install is in My apps from its start, under its name", async () => {
  const { Board } = await import("../build/page/board-view.js");
  const { router } = await import("../build/page/router.js");
  const job = { kind: "install", reason: "user", state: "running", step: "download", percent: 40 };
  const s = {
    ...state,
    apps: [],
    queue: [
      { ...job, entryId: "e" },
      { ...job, entryId: "wild", state: "queued" }
    ],
    catalog: { ...state.catalog, community: [entry("wild", "Wild", "tools", "x")] }
  };
  assert.deepEqual(
    boardRows(s, {}).map((r) => [r.name, rowLine(r)]),
    [
      ["Epsilon", "Downloading"],
      ["Wild", "Next in line."]
    ]
  );
  assert.equal(boardCounts(s, {}).installing, 2);
  // nothing to set yet: OK leads to its page
  const ids = await press(h(Board, { state: s, jobs: {}, api: service() }), ["row-e"]);
  assert.ok(!ids.includes("act-e:more"));
  assert.deepEqual(router.current(), { name: "app", params: { id: "e" } });
  router.go("home");
});

test("a job in line is not running, and one the TV works on is", () => {
  const update = (id) => ({ entryId: id, kind: "update", reason: "user" });
  const s = {
    ...state,
    apps: ["a", "b", "c"].map((id) => app(id, { updateVersion: "2.0" })),
    queue: [
      { ...update("a"), state: "running", step: "download", percent: 5 },
      { ...update("b"), state: "queued" }
    ]
  };
  // the page hears of each job as it is queued
  const live = { b: { kind: "update", step: "queued" } };
  const said = (rows) => rows.map((r) => [r.id, r.status]);
  assert.deepEqual(said(boardRows(s, live)), [
    ["a", "running"],
    ["b", "waiting"],
    ["c", "available"]
  ]);
  // the service started anew while the TV installs
  const alone = { ...s, queue: [], apps: [app("a", { status: "installing" })] };
  assert.deepEqual(said(boardRows(alone, {})), [["a", "running"]]);
});

test("a withdrawn version says so with the catalog's reason as a sentence", () => {
  const why = "It sent data home";
  const line = (row) => rowLine({ policy: "ask", withdrawn: why, ...row });
  assert.equal(line({ status: "current" }), "Withdrawn from the catalog. It sent data home.");
  // an update already on its way is the remedy: its progress shows
  assert.equal(
    line({ status: "running", to: "2", job: { kind: "update", step: "download" } }),
    "Downloading"
  );
  assert.equal(line({ status: "waiting" }), "Waiting in line.");
  const rows = boardRows({ ...state, apps: [app("a", { withdrawn: why })] }, {});
  assert.equal(rows[0].withdrawn, why);
});

test("the store's own row: its own name and mark, nothing to open", () => {
  const s = { ...state, apps: [app("tizenshelf", { name: "tizenshelf" })], queue: [] };
  const [row] = boardRows(s, {});
  assert.equal(row.name, "TizenShelf");
  assert.equal(row.self, true);
  assert.equal(primaryOf(row), null);
  assert.equal(primaryOf({ ...row, canUpdate: true }), "update");
});

test("a running removal is marked on its row, from the live job or the queue", async () => {
  const { boardRows } = await import("../build/page/board-model.js");
  const s = {
    ...state,
    queue: [{ entryId: "e", kind: "remove", reason: "user", state: "running" }].concat(state.queue)
  };
  const rows = boardRows(s, {}, "all");
  assert.equal(rows.find((r) => r.id === "e").removing, true);
  assert.equal(rows.find((r) => r.id === "a").removing, false);
  const live = boardRows(state, { d: { kind: "remove", step: "install" } }, "all");
  assert.equal(live.find((r) => r.id === "d").removing, true);
});
