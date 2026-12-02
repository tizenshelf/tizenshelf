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

test("For developers shows the pairing command, the DEV apps, remove all and the DevTools hour", async () => {
  const { DeveloperPane } = await import("../build/page/screens/settings/developer.js");
  const calls = [];
  const api = { devRemoveAll: async () => calls.push("all"), setDevtools: async () => {} };
  const phone = { url: "http://192.0.2.7:2792/p/0123456789abcdef/", code: "K7F2", paired: 0 };
  const html = render(h(DeveloperPane, { state: state({ phone }), api }));
  assert.match(html, /tizenshelf dev \. --tv 192\.0\.2\.7:2792\/p\/0123456789abcdef --code K7F2/);
  assert.match(html, /My Mod/);
  assert.match(html, /Remove all development apps/);
  assert.match(html, /set-dt-dev-my-mod/);
  const on = render(
    h(DeveloperPane, {
      state: state({ phone, devtools: { "dev-my-mod": "2026-12-01T22:00:00Z" } }),
      api
    })
  );
  assert.match(on, /Off at \d\d:\d\d/);
  assert.match(on, /Anyone on your Wi-Fi/);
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
