import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createStore } from "../build/page/state.js";
import { fakeIo, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

test("a failed action shows a notice, the day follows the language", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const { dayText } = await import("../build/page/entry-info.js");
  const i18n = await import("../build/page/i18n.js");
  const fake = fakeIo();
  fake.state.phone = { url: "http://192.0.2.14:2792/p/ab/", code: "K7F2", paired: true };
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  assert.doesNotMatch(render(h(Shell, { store })), /os-notice/);
  await store
    .view()
    .api.undo("x")
    .catch(() => undefined);
  const noticed = render(h(Shell, { store }));
  assert.match(noticed, /os-notice/);
  assert.match(noticed, /too late to undo/);
  // the service goes away (a self-update restarts it): a quiet plate, not a warning
  fake.io.request = async () => {
    throw new Error("network");
  };
  fake.events().onError();
  await until(() => store.view().away === true, "the page says it is away");
  const away = render(h(Shell, { store }));
  assert.match(away, /os-notice os-away/);
  assert.match(away, /back in a moment/);
  assert.doesNotMatch(away, /too late to undo/);
  i18n.setLanguage("de");
  assert.match(dayText("2026-12-08T10:00:00Z"), /Dez/);
  i18n.setLanguage("en");
  store.stop();
});

test("a notice without words of its own takes those of the failed install", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const noticed = (code) => render(h(Shell, { store: { ...store, view: () => viewWith(code) } }));
  const viewWith = (code) => ({ ...store.view(), notice: code });
  assert.match(noticed("BUSY_APP_RUNNING"), /The app is open on the TV/);
  assert.match(noticed("FETCH_FAILED"), /The download did not finish/);
  assert.match(noticed("UNDO_EXPIRED"), /too late to undo/);
  assert.match(noticed("NO_SUCH_CODE"), /That did not work/);
  store.stop();
});

test("an Open refused while the TV installs the app says why", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const request = fake.io.request;
  fake.io.request = async (method, path, ...rest) =>
    path === "/open"
      ? { status: 409, body: { code: "JOB_RUNNING" } }
      : request(method, path, ...rest);
  await store.view().api.open("x");
  assert.match(render(h(Shell, { store })), /os-notice.*The TV is still busy with this app/);
  store.stop();
});

test("a version that is a build date reads as the date, in the page's language", async () => {
  const { versionText } = await import("../build/page/entry-info.js");
  const i18n = await import("../build/page/i18n.js");
  i18n.setLanguage("en");
  assert.equal(versionText("1.2.0"), "1.2.0");
  assert.equal(versionText("2026-11-20-1200"), "Nov 20, 2026, 12:00");
  assert.equal(versionText("v2026.12.01"), "Dec 1, 2026");
  i18n.setLanguage("de");
  assert.match(versionText("2026-12-01-0438"), /^1\. Dez\. 2026, 04:38$/);
  i18n.setLanguage("en");
});

test("a service older than the page that stays says to restart the TV and offers no update of the store", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const tizen = { application: { getAppInfo: () => ({ version: "0.9.1" }) } };
  globalThis.window = { tizen };
  const fake = fakeIo();
  // (a store put back to 0.9.0 keeps the higher widget: only the version tells what runs)
  const own = { entryId: "tizenshelf", version: "v0.9.0", widget: "0.9.1", status: "installed" };
  fake.state.apps = [{ ...own, updateVersion: "v0.9.1" }];
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  assert.equal(store.view().state.apps[0].updateVersion, null);
  // one answer can be its last, also when the TV's own answer is put in it
  fake.events().handler({ type: "tv", data: { takes: true } });
  assert.doesNotMatch(render(h(Shell, { store })), /Restart the TV/);
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => store.view().restart, "it answers again");
  assert.match(render(h(Shell, { store })), /Restart the TV to finish the update/);
  // the new service took over after all
  fake.state.apps = [{ ...own, version: "v0.9.1", updateVersion: null }];
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => !store.view().restart, "the new service answers");
  assert.doesNotMatch(render(h(Shell, { store })), /Restart the TV/);
  store.stop();
  // the page and the service of one version: nothing to say, whatever the widget mark
  tizen.application.getAppInfo = () => ({ version: "0.9.0" });
  const same = createStore(fake.io);
  same.start();
  await until(() => same.view().status === "ready", "the store is ready");
  assert.doesNotMatch(render(h(Shell, { store: same })), /Restart the TV/);
  same.stop();
  delete globalThis.window;
});
