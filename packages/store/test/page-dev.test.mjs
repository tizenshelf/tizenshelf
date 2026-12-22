import assert from "node:assert/strict";
import test from "node:test";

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
