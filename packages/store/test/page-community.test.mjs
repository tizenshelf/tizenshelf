import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");
await import("../build/page/screens/index.js");

const base = (id, badge) => ({
  id,
  name: id.toUpperCase(),
  summary: "Summary of " + id,
  category: "tools",
  kind: "wgt",
  source: { type: "github-release", repo: "a/" + id, ownerId: 1, tag: "v1.0.0", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 1024 },
  author: { name: "a/" + id, confirmed: false },
  badge,
  privileges: ["http://tizen.org/privilege/internet"],
  hosts: ["example.com"],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "auto", mergedAt: "2026-12-01T03:00:00Z" }
});
const row = (id, findings) => ({
  ...base(id, "community"),
  scan: { privileges: [], hosts: [], findings, rules: [] },
  scannedAt: "2026-12-01T03:00:00Z"
});
const state = (community) => ({
  apps: [],
  queue: [],
  catalog: {
    entries: [base("listed", "reviewed")],
    fetchedAt: "",
    expires: "",
    stale: false,
    community
  },
  settings: { quietStart: "23:30" }
});
const store = (s) => ({ status: "ready", state: s, jobs: {}, api: null });

test("search lists community apps only when sent, each not reviewed with its scan", async () => {
  const { SearchView } = await import("../build/page/search-view.js");
  const off = render(h(SearchView, { state: state([]) }));
  assert.doesNotMatch(off, /Not reviewed/);
  const on = state([row("clean-app", 0), row("noisy-app", 3)]);
  const list = render(h(SearchView, { state: on }));
  assert.match(list, /Not reviewed · Scan: nothing found/);
  assert.match(list, /Not reviewed · Scan findings: 3/);
  const typed = render(h(SearchView, { state: on, start: { query: "noisy" } }));
  assert.match(typed, /hit-noisy-app/);
  assert.doesNotMatch(typed, /hit-clean-app/);
});

test("a community app asks first: the warning and the access list, then install", async () => {
  const { AppParts } = await import("../build/page/app-view.js");
  const { CommunityConfirm } = await import("../build/page/app-extra.js");
  const entry = row("noisy-app", 3);
  const page = render(h(AppParts, { entry, state: state([entry]), store: store(state([entry])) }));
  assert.match(page, /Install/);
  const confirm = render(h(CommunityConfirm, { entry, onInstall() {}, onCancel() {} }));
  assert.match(confirm, /Install NOISY-APP\?.*Nobody has reviewed this app\./s);
  assert.match(confirm, /Install anyway/);
  // The hosts a scan found in its code are not shown as the sites it talks to.
  assert.doesNotMatch(confirm, /example\.com/);
  assert.match(confirm, /Sites not checked/);
});

test("the question before a reviewed app that listens names it, and says once what it does", async () => {
  const { CommunityConfirm } = await import("../build/page/app-extra.js");
  const entry = { ...base("hearth", "reviewed"), effects: ["comes-forward", "listens"] };
  const confirm = render(h(CommunityConfirm, { entry, onInstall() {}, onCancel() {} }));
  assert.match(confirm, /Install HEARTH\?/);
  assert.equal(confirm.split("Open to your home network").length, 2);
  assert.ok(confirm.indexOf("Open to your home") < confirm.indexOf("Comes back by itself"));
});

test("an installed app no list names is shown as no longer listed", async () => {
  const { boardRows } = await import("../build/page/board-model.js");
  const s = state([]);
  s.apps = [
    {
      entryId: "gone",
      packageId: "OsGONE",
      version: "1.0.0",
      counter: 1,
      status: "installed",
      policy: "auto",
      installedAt: "2026-12-01T20:58:00Z",
      updateVersion: null,
      unlisted: true
    }
  ];
  assert.equal(boardRows(s, {})[0].status, "unlisted");
});

test("report this app: a QR to the catalog's issue form with the app id and version filled in", async () => {
  const { reportUrl, ReportView } = await import("../build/page/app-extra.js");
  assert.equal(
    reportUrl("noisy-app", "v1.0.0"),
    "https://github.com/tizenshelf/tizenshelf-catalog/issues/new?template=report-app.yml&app=noisy-app&version=v1.0.0"
  );
  const entry = base("noisy-app", "reviewed");
  const view = render(h(ReportView, { entry, version: "1.0.0", onClose() {} }));
  assert.match(view, /Report this app/);
  assert.match(view, /<svg[^>]*><path/);
  const { AppParts } = await import("../build/page/app-view.js");
  const page = render(h(AppParts, { entry, state: state([]), store: store(state([])) }));
  assert.match(page, /app-report-btn/);
});
