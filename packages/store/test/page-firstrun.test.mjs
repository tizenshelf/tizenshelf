import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");
// The screen gets there in its own time: each check waits for it rather than for a clock.
const sees = (el, pattern, what = String(pattern)) =>
  until(() => pattern.test(el.textContent), what + " is on screen");
const equals = (read, expected, what) =>
  until(() => isDeepStrictEqual(read(), expected), what + " is " + JSON.stringify(expected));

test("first run lists modules with unreviewed ones unticked and warns about DevTools", async () => {
  const { ModuleRow, Progress } = await import("../build/page/components/firstrun-parts.js");
  const row = render(
    h(ModuleRow, {
      module: {
        id: "tt",
        name: "TizenTube",
        source: "npm/@foxreis/tizentube",
        kind: "site",
        reviewed: true,
        devtools: true,
        autolaunch: true
      },
      ticked: true,
      onToggle() {}
    })
  );
  assert.match(row, /Starts with DevTools open/);
  assert.match(row, /opens on start/);
  const bars = render(h(Progress, { count: 3, current: 1 }));
  assert.match(bars, /<i class="d"><\/i><i class="n"><\/i><i><\/i>/);
});

test("first run walks its steps on the remote and tells the service each choice", async () => {
  const { fakeDocument, fakeIo } = await import("./page-fake.mjs");
  const { sharedStore } = require("../build/page/state.js");
  const { extras } = require("../build/page/components/settings-extras.js");
  const { focus } = require("../build/page/focus.js");
  const { router } = require("../build/page/router.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
  const settle = () => new Promise((r) => setTimeout(r, 60));
  // Items register with the focus engine once drawn (an effect, a frame later).
  const press = async (id) => {
    await until(() => focus.set(id), id + " is on screen");
    focus.select();
    await settle();
  };

  const fake = fakeIo();
  Object.assign(fake.state, {
    certificate: { present: false },
    settings: { quietStart: "02:00", quietEnd: "05:00" },
    queue: [{ entryId: "tt", state: "running", percent: 40 }],
    // the catalog's first apps stand on the welcome step's shelf
    catalog: {
      entries: [{ id: "tt", name: "TizenTube" }],
      fetchedAt: "",
      expires: "",
      stale: false
    }
  });
  const store = sharedStore(fake.io);
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  try {
    // no state yet: nothing (the shell shows its splash meanwhile)
    assert.equal(render(preact.h(FirstRun)), "");
    await until(() => store.view().status === "ready", "the store is connected"); // extras are wired
    const mod = (id, name, reviewed) => ({
      id,
      name,
      source: "npm/" + id,
      kind: "app",
      reviewed,
      devtools: false,
      autolaunch: false
    });
    extras.tizenbrew = async () => ({
      modules: [mod("tt", "TizenTube", true), mod("other", "Other", false)]
    });
    let imported = null;
    extras.importModules = async (ids) => {
      imported = ids;
    };
    const box = globalThis.document.createElement("div");
    preact.render(preact.h(FirstRun), box);
    await settle();
    await sees(box, /Welcome to TizenShelf/);
    // the progress bars sit on the title
    await until(() => box.querySelectorAll(".os-prog").length === 1, "the progress bars");
    await sees(box, /In the store now/, "the shelf's caption");
    await until(() => box.querySelectorAll(".os-fr-shelf").length === 1, "the shelf of apps");

    await press("fr-next");
    await sees(box, /TizenShelf found 2 modules/);
    await sees(box, /Pack 1 as apps/, "an unreviewed module starts unticked");
    await press("fr-mod-other");
    await sees(box, /Pack 2 as apps/);
    await press("fr-pack");
    await equals(() => imported, ["tt", "other"], "the import");

    const posts = () => fake.log.requests.filter((r) => r[0] === "POST").map((r) => [r[1], r[3]]);

    await press("fr-qs-p");
    await equals(() => posts().at(-1), ["/settings", { quietStart: "02:30" }], "the last post");
    await press("fr-qe-m");
    await equals(() => posts().at(-1), ["/settings", { quietEnd: "04:30" }], "the last post");
    await press("fr-pol-auto");
    await equals(() => posts().at(-1), ["/settings", { defaultPolicy: "auto" }], "the last post");

    await press("fr-next");
    await sees(box, /TizenTube\s*Installing, 40 %/);
    await sees(box, /Other\s*Queued/);
    await press("fr-home");
    await equals(() => posts().at(-1), ["/settings", { firstRunDone: true }], "the last post");
    await until(() => router.current().name === "home", "the router is on " + "home");
    preact.render(null, box);
    await settle();
  } finally {
    store.stop();
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("first run without TizenBrew, without the optional actions, and the done list's states", async () => {
  const { fakeDocument } = await import("./page-fake.mjs");
  const { sharedStore } = require("../build/page/state.js");
  const { extras } = require("../build/page/components/settings-extras.js");
  const { focus } = require("../build/page/focus.js");
  const { t } = require("../build/page/i18n.js");
  const { FirstRun } = require("../build/page/screens/first-run.js");
  const preact = require("preact");
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const press = async (id) => {
    await until(() => focus.set(id), id + " is on screen");
    focus.select();
    await settle();
  };
  // the page's one store, as the test above left it (quiet hours 02:00 to 05:00, no certificate)
  const store = sharedStore();
  const view = store.view();
  view.state.queue = [
    { entryId: "run", state: "running" },
    { entryId: "wait", state: "queued" }
  ];
  const sent = [];
  const setSettings = view.api.setSettings;
  view.api.setSettings = async (patch) => {
    sent.push(patch);
  };
  globalThis.document = fakeDocument();
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  const saved = { ...extras };
  const draw = async () => {
    const box = globalThis.document.createElement("div");
    preact.render(preact.h(FirstRun), box);
    await settle();
    return box;
  };
  try {
    await settle();
    // no TizenBrew (no way to ask, or asking fails): welcome, updates, done
    for (const tizenbrew of [undefined, () => Promise.reject(new Error("no access"))]) {
      extras.tizenbrew = tizenbrew;
      const box = await draw();
      await press("fr-next");
      await sees(box, new RegExp(t("firstrun.updatesTitle")));
      preact.render(null, box);
      await settle();
    }
    const box = await draw();
    await press("fr-next");
    await press("fr-qs-m");
    await equals(() => sent.at(-1), { quietStart: "01:30" }, "the last setting");
    await press("fr-qe-p");
    await equals(() => sent.at(-1), { quietEnd: "05:30" }, "the last setting");
    await press("fr-next");
    await sees(box, new RegExp(t("firstrun.doneNone")));
    preact.render(null, box);
    await settle();

    // TizenBrew, but no import in this version
    const mod = (id, name) => ({
      id,
      name,
      source: "npm/" + id,
      kind: "app",
      reviewed: true,
      devtools: false,
      autolaunch: false
    });
    extras.tizenbrew = async () => ({
      modules: [mod("run", "Runner"), mod("wait", "Waiter"), mod("none", "Nobody")]
    });
    delete extras.importModules;
    const again = await draw();
    await press("fr-next");
    await press("fr-pack");
    await sees(again, new RegExp(t("settings.unavailable")));
    for (const id of ["run", "wait", "none"]) await press("fr-mod-" + id);
    await until(() => !focus.set("fr-pack"), "nothing ticked: only Skip");
    await press("fr-skip");
    await sees(again, new RegExp(t("firstrun.updatesTitle")));
    preact.render(null, again);
    await settle();

    // packed: a running job with no percent yet, a queued one, one not in the queue yet
    extras.importModules = async () => undefined;
    // one of them already failed: its row says so, not "Queued"
    store.view().failed = { none: "SDB_CLOSED" };
    const done = await draw();
    await press("fr-next");
    await press("fr-pack");
    await press("fr-next");
    await sees(done, new RegExp(t("firstrun.doneLead")));
    const rows = done.textContent;
    assert.match(rows, new RegExp("Runner" + t("firstrun.installing") + "Waiter"));
    assert.match(
      rows,
      new RegExp("Waiter" + t("firstrun.queued") + "Nobody" + t("firstrun.notInstalled"))
    );
    preact.render(null, done);
    await settle();
    // no failure recorded at all: the same row says Queued
    delete store.view().failed;
    const clean = await draw();
    await press("fr-next");
    await press("fr-pack");
    await press("fr-next");
    await sees(clean, new RegExp("Nobody" + t("firstrun.queued")));
    preact.render(null, clean);
    await settle();

    // the TV refuses the store's own connection: a step of its own after Welcome, until a check
    // (Check again asks the service) finds the TV takes it again
    const live = store.view();
    live.state.health = { ok: false, problems: 2, tv: false };
    const health = live.api.health;
    let answer = () => Promise.reject(new Error("no answer"));
    live.api.health = () => answer();
    extras.tizenbrew = undefined;
    const tv = await draw();
    await press("fr-next");
    await sees(tv, new RegExp(t("tv.title")));
    assert.match(tv.textContent, /127\.0\.0\.1/);
    await press("fr-tv-check"); // no answer: the step stays
    const ready = live.api;
    live.api = null; // nor before the store is ready
    await press("fr-tv-check");
    live.api = ready;
    await sees(tv, new RegExp(t("tv.title")));
    answer = async () => [
      { id: "developer-mode", ok: true, detail: "" },
      { id: "install-service", ok: true, detail: "" }
    ];
    await press("fr-tv-check");
    await sees(tv, new RegExp(t("firstrun.updatesTitle")));
    live.api.health = health;
    delete live.state.health;
    preact.render(null, tv);
    await settle();
  } finally {
    Object.assign(extras, saved);
    view.api.setSettings = setSettings;
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});
