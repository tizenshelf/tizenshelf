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
