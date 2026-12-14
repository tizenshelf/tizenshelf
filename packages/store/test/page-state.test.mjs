// The store's state while the remote is in use: the screens are not drawn again inside a key's move.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, fakeIo, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
// (before the page's modules load: the art listens for keys)
const doc = fakeDocument();
globalThis.document = doc;
const { createStore } = require("../build/page/state.js");

test("news waits until the remote rests, an action's result does not, and the same state tells no screen", async (t) => {
  t.after(() => {
    delete globalThis.document;
  });
  const fake = fakeIo();
  // each /state answer is a snapshot of its own, as over HTTP
  const base = fake.io.request;
  fake.io.request = async (...args) => {
    const reply = await base(...args);
    return { ...reply, body: JSON.parse(JSON.stringify(reply.body)) };
  };
  const store = createStore(fake.io);
  store.start();
  t.after(() => {
    store.stop();
  });
  await until(() => store.view().status === "ready", "the store is ready");
  const reads = () => fake.log.requests.filter((r) => r[1] === "/state").length;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let told = 0;
  store.subscribe(() => (told += 1));

  // the service says something changed, and nothing has: the state is read, no screen is told
  fake.events().handler({ type: "catalog", data: null });
  let before = reads();
  await until(() => reads() > before, "the state is read again");
  await wait(20);
  assert.equal(told, 0);

  // a key, then news: it is read only once the remote has rested
  fake.state.apps = [{ entryId: "night" }];
  before = reads();
  doc.dispatch("keydown", { keyCode: 39 });
  fake.events().handler({ type: "catalog", data: null });
  await wait(300);
  assert.equal(reads(), before, "not while the key's move runs");
  await until(() => store.view().state.apps.length === 1, "the news shows after the rest");
  assert.equal(told, 1);

  // a key that is an action: its result is read at once
  fake.state.apps = [];
  doc.dispatch("keydown", { keyCode: 13 });
  await store.view().api.install("x");
  await wait(300);
  assert.equal(store.view().state.apps.length, 0);
});
