import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createStore } from "../build/page/state.js";
import { fakeIo, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");

test("a failed action shows a notice, a paired phone shows in the rail, the day follows the language", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const { dayText } = await import("../build/page/entry-info.js");
  const i18n = await import("../build/page/i18n.js");
  const fake = fakeIo();
  fake.state.phone = { url: "http://192.0.2.14:2792/p/ab/", code: "K7F2", paired: true };
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  assert.match(render(h(Shell, { store })), /os-rail-phone/);
  assert.doesNotMatch(render(h(Shell, { store })), /os-notice/);
  await store
    .view()
    .api.undo("x")
    .catch(() => undefined);
  const noticed = render(h(Shell, { store }));
  assert.match(noticed, /os-notice/);
  assert.match(noticed, /too late to undo/);
  i18n.setLanguage("de");
  assert.match(dayText("2026-12-08T10:00:00Z"), /Dez/);
  i18n.setLanguage("en");
  store.stop();
});
