import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { boardCounts, boardRows, nextPolicy } from "../build/page/board-model.js";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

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
  assert.equal(rows[0].percent, 70, "live SSE progress wins over the snapshot");
  assert.deepEqual([rows[0].from, rows[0].to], ["1.8.2", "1.9.0"]);
  assert.deepEqual([rows[2].from, rows[2].to], ["10.9.4", "10.9.6"]);
  assert.equal(rows[2].undoUntil, "2026-12-08T00:00:00Z");
  assert.equal(rows[3].canUpdate, true);
  assert.equal(rows[0].canUpdate, false);
});

test("filters and counts", () => {
  assert.deepEqual(boardCounts(state, {}), { all: 5, updates: 2, installing: 2 });
  assert.deepEqual(
    boardRows(state, {}, "installing").map((r) => r.id),
    ["a", "b"]
  );
  assert.equal(nextPolicy("manual"), "auto");
});

test("the board renders with its quiet-hours line and versions", async () => {
  await import("../build/page/screens/index.js");
  const { Board } = await import("../build/page/board-view.js");
  const board = render(h(Board, { state, jobs: {}, api: null }));
  assert.match(board, /My apps/);
  assert.match(board, /Automatic updates run in quiet hours, 23:30 to 07:00/);
  assert.match(board, /1\.8\.2.*1\.9\.0/);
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

test("the board's actions call the service", async () => {
  await import("../build/page/screens/index.js");
  const { Board } = await import("../build/page/board-view.js");
  const { focus } = await import("../build/page/focus.js");
  const { router } = await import("../build/page/router.js");
  const calls = [];
  const api = {};
  for (const m of ["undo", "update", "remove", "setPolicy", "open"])
    api[m] = (...a) => {
      calls.push([m, ...a]);
      return Promise.resolve();
    };
  focus.clear();
  focus.register("row-c", { x: 0, y: 0, w: 10, h: 10 });
  focus.set("row-c");
  let ids = await press(h(Board, { state, jobs: {}, api }), [
    "act-c:undo",
    "act-c:setting",
    "act-c:open",
    "act-c:remove",
    "row-c",
    "tab-updates"
  ]);
  assert.deepEqual(calls, [
    ["undo", "c"],
    ["setPolicy", "c", "ask"],
    ["open", "c"]
  ]);
  assert.ok(ids.includes("act-c:undo") && !ids.includes("act-c:update"));
  assert.deepEqual(router.current(), { name: "app", params: { id: "c" } });
  focus.clear();
  focus.register("row-d", { x: 0, y: 0, w: 10, h: 10 });
  focus.set("row-d");
  ids = await press(h(Board, { state, jobs: {}, api }), ["act-d:update"]);
  assert.deepEqual(calls.pop(), ["update", "d"]);
  assert.ok(!ids.includes("act-d:undo"));
  focus.clear();
  router.go("home");
});

test("the version column shows both versions, or only the coming one when both would not fit", async () => {
  const { versionText } = await import("../build/page/board-row.js");
  assert.equal(versionText("1.1.0", ""), "1.1.0");
  assert.equal(versionText("1.1.0", "1.2.0"), "1.1.0 → 1.2.0");
  assert.equal(versionText("2026-11-20-1200", "2026-12-01-0438"), "→ 2026-12-01-0438");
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
    queue: [{ entryId: "a", kind: "update", reason: "auto", state: "running" }]
  };
  const rows = boardRows(s, {});
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(byId.a.to, "2.1.0", "the staged version is the one coming");
  assert.deepEqual([byId.c.time, byId.d.time, byId.e.time], ["09:05", "14:30", ""]);
  const html = render(
    h("div", null, [
      h(BoardRowView, {
        row: byId.a,
        api: null,
        initial: false,
        open: false,
        confirm: false,
        onConfirm() {}
      }),
      h(BoardRowView, {
        row: byId.c,
        api: null,
        initial: false,
        open: true,
        confirm: false,
        onConfirm() {}
      })
    ])
  );
  assert.match(html, /class="os-run bd-bar"/, "a running job with no percent yet runs the line");
  assert.doesNotMatch(html, /\d%</);
  assert.match(html, /Undo possible until <\/span>/, "an unreadable date is left out");
});

test("a board opened on a tab shows only that tab's rows", async () => {
  await import("../build/page/screens/index.js");
  const { Board } = await import("../build/page/board-view.js");
  const html = render(h(Board, { state, jobs: {}, api: null, filter: "updates" }));
  assert.match(html, /Delta/);
  assert.doesNotMatch(html, /Epsilon/);
});
