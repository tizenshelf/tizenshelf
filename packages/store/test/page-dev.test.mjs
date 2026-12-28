import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

const app = (entryId, extra = {}) => ({
  entryId,
  packageId: "TsDevABCDE",
  version: "1.0.0",
  counter: 1,
  status: "installed",
  policy: "manual",
  installedAt: "2026-12-01T20:58:00Z",
  updateVersion: null,
  ...extra
});
const state = (extra = {}) => ({
  apps: [app("dev-my-mod", { dev: true, name: "My Mod" })],
  queue: [],
  catalog: null,
  settings: { language: "en" },
  ...extra
});

test("My apps marks a development app DEV and never calls it unlisted or updatable", async () => {
  const { boardRows } = await import("../build/page/board-model.js");
  const row = boardRows(state(), {})[0];
  assert.equal(row.name, "DEV My Mod");
  assert.equal(row.status, "current");
  assert.equal(row.canUpdate, false);
});

test("My apps shows a tried app as Testing does, also once a new store found it", async () => {
  const { boardRows } = await import("../build/page/board-model.js");
  const { RowIcon } = await import("../build/page/board-row.js");
  const tried = { dev: true, name: "TV Arcade" };
  const rows = boardRows(
    state({
      apps: [
        app("try_7", { ...tried, trial: { id: "tv-arcade", pull: 7, author: "x", sha256: "a" } }),
        app("try_tv-tstryabcde", tried)
      ]
    }),
    {}
  );
  for (const row of rows) {
    assert.equal(row.name, "TV Arcade");
    assert.match(render(h(RowIcon, { row, size: 96 })), />TA</);
  }
  assert.equal(rows[0].tile.seed, "tv-arcade");
});
