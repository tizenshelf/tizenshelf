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
  const { ModuleRow, Steps } = await import("../build/page/components/firstrun-parts.js");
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
  const steps = render(h(Steps, { labels: ["A", "B", "C"], current: 1 }));
  assert.match(steps, /os-st1 done/);
  assert.match(steps, /os-st1 now/);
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
    queue: [{ entryId: "tt", state: "running", percent: 40 }]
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
      modules: [mod("tt", "TizenTube", true), mod("other", "Other", false)],
      installerCertificate: true
    });
    let imported = null;
    extras.importModules = async (ids) => {
      imported = ids;
    };
    const box = globalThis.document.createElement("div");
    preact.render(preact.h(FirstRun), box);
    await settle();
    await sees(box, /Welcome to TizenShelf/);
    await sees(box, /modules you already use in TizenBrew/);
    for (const step of ["Your modules", "Certificate", "Updates", "Done"]) {
      await sees(box, new RegExp(step));
    }

    await press("fr-next");
    await sees(box, /TizenShelf found 2 modules/);
    await sees(box, /Pack 1 as apps/, "an unreviewed module starts unticked");
    await press("fr-mod-other");
    await sees(box, /Pack 2 as apps/);
    await press("fr-pack");
    await equals(() => imported, ["tt", "other"], "the import");

    await sees(box, /TizenBrew Installer|certificate/i);
    await press("fr-cert-use");
    const posts = () => fake.log.requests.filter((r) => r[0] === "POST").map((r) => [r[1], r[3]]);
    await equals(() => posts().at(-1), ["/certificate/adopt", undefined], "the last post");

    await press("fr-qs-p");
    await equals(() => posts().at(-1), ["/settings", { quietStart: "02:30" }], "the last post");
    await press("fr-qe-m");
    await equals(() => posts().at(-1), ["/settings", { quietEnd: "04:30" }], "the last post");
    await press("fr-pol-auto");
    await equals(() => posts().at(-1), ["/settings", { defaultPolicy: "auto" }], "the last post");

    await press("fr-next");
    await sees(box, /TizenTube\s*Installing 40%/);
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
      assert.doesNotMatch(box.textContent, new RegExp(t("firstrun.welcomeTb")));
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

    // TizenBrew with an installer certificate, but no import or adopt in this version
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
      modules: [mod("run", "Runner"), mod("wait", "Waiter"), mod("none", "Nobody")],
      installerCertificate: true
    });
    delete extras.importModules;
    delete extras.adoptCertificate;
    const again = await draw();
    await press("fr-next");
    await press("fr-pack");
    await sees(again, new RegExp(t("settings.unavailable")));
    for (const id of ["run", "wait", "none"]) await press("fr-mod-" + id);
    await until(() => !focus.set("fr-pack"), "nothing ticked: only Skip");
    await press("fr-skip");
    await press("fr-cert-use");
    await sees(again, new RegExp(t("settings.unavailable")));
    await press("fr-cert-not");
    await sees(again, new RegExp(t("firstrun.updatesTitle")));
    preact.render(null, again);
    await settle();

    // packed: a running job with no percent yet, a queued one, one not in the queue yet
    extras.importModules = async () => undefined;
    const done = await draw();
    await press("fr-next");
    await press("fr-pack");
    await press("fr-cert-not");
    await press("fr-next");
    await sees(done, new RegExp(t("firstrun.doneLead")));
    const rows = done.textContent;
    assert.match(rows, new RegExp("Runner" + t("firstrun.installing") + "Waiter"));
    assert.match(
      rows,
      new RegExp("Waiter" + t("firstrun.queued") + "Nobody" + t("firstrun.queued"))
    );
    preact.render(null, done);
    await settle();
  } finally {
    Object.assign(extras, saved);
    view.api.setSettings = setSettings;
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});
