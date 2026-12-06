import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");
await import("../build/page/screens/index.js");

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

test("For developers: the pairing command, DEV apps, remove all", async () => {
  const { DeveloperPane } = await import("../build/page/screens/settings/developer.js");
  const calls = [];
  const api = { devRemoveAll: async () => calls.push("all"), setDevtools: async () => {} };
  const phone = { url: "http://192.0.2.7:2792/381504/", code: "K7F2", paired: 0 };
  const html = render(h(DeveloperPane, { state: state({ phone }), api }));
  // the address in the groups read aloud, spaced by the stylesheet: nothing to type but itself
  assert.match(
    html,
    /tizenshelf dev \. --tv <span class="os-grp" dir="ltr"><span>192\.\u200b0\.\u200b2\.\u200b7<\/span><span>:2792<\/span><span>\/\u200b381<\/span><span>504<\/span><\/span> --code K7F2/
  );
  assert.match(html, /My Mod/);
  assert.match(html, /Remove all development apps/);
  // nothing that is not finished: no module sources, live reload or DevTools switches
  assert.doesNotMatch(html, /set-dt-|set-dev-npm|Live reload|DevTools/);
  const none = render(h(DeveloperPane, { state: state({ apps: [], phone: null }), api }));
  assert.doesNotMatch(none, /Remove all development apps/);
  assert.match(none, /phone page is not running/);
});

test("My apps marks a development app DEV and never calls it unlisted or updatable", async () => {
  const { boardRows } = await import("../build/page/board-model.js");
  const row = boardRows(state(), {})[0];
  assert.equal(row.name, "DEV My Mod");
  assert.equal(row.status, "current");
  assert.equal(row.canUpdate, false);
});
