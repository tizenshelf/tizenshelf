// The box that says what ended where the person could not see it (result-box.tsx): where it shows,
// where not, several installs as one box, and what ended while the store was closed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { ResultBox, boxesOf, whatEnded } from "../build/page/result-box.js";
import { createStore } from "../build/page/state.js";
import { fakeDocument, fakeIo, until } from "./page-fake.mjs";

const { h, render } = createRequire(import.meta.url)("preact");

const app = (entryId) => ({ entryId, status: "installed" });
const entry = (id, name) => ({ id, name });
const state = (apps, extra = {}) => ({
  apps: apps.map(app),
  queue: [],
  catalog: {
    entries: [
      entry("nuvio", "Nuvio"),
      entry("jellyfin", "Jellyfin"),
      entry("tizentube", "TizenTube"),
      entry("moonlight", "Moonlight")
    ]
  },
  ...extra
});
const told = (apps, failures = {}) => ({ apps, failures });
const titles = (s, ended) => boxesOf(ended, s).map((b) => [b.title, b.line]);

test("an install from the phone or after leaving its page shows a box; on its own page none", () => {
  const now = state(["nuvio"]);
  const fromPhone = whatEnded(told([]), now, "", { nuvio: "phone" });
  assert.deepEqual(titles(now, fromPhone.ended), [["Nuvio installed", "From your phone"]]);
  // the person left the app's page while it installed: they did not see it end
  const left = whatEnded(told([]), now, "", { nuvio: "user" });
  assert.deepEqual(titles(now, left.ended), [["Nuvio installed", "Find it in My apps"]]);
  // on the app's own page its button says it: no box, and none later either
  const here = whatEnded(told([]), now, "nuvio", { nuvio: "user" });
  assert.deepEqual(here.ended, []);
  assert.deepEqual(whatEnded(here.told, now, "", { nuvio: "user" }).ended, []);
  // a removal is no box; an update (the app was there) neither
  assert.deepEqual(whatEnded(told(["nuvio", "jellyfin"]), now, "", {}).ended, []);
  assert.deepEqual(whatEnded(told(["nuvio"]), now, "", {}).ended, []);
  // the store's own removal ends with the store still listed: never read as an install
  assert.deepEqual(whatEnded(told([]), state(["tizenshelf"]), "", {}).ended, []);
});

test("an app only found on the TV, or updated, is no news", () => {
  const found = state([], { apps: [{ entryId: "tizentube", status: "installed", version: "" }] });
  const known = whatEnded(told([]), found, "", { tizentube: "user" });
  assert.deepEqual(known.ended, []);
  // (also where its version could be read from it)
  const app = { ...found.apps[0], version: "1.0", installedAt: "" };
  assert.deepEqual(whatEnded(told([]), state([], { apps: [app] }), "", {}).ended, []);
  // from then on it is known, also while its update runs and once that ends
  const now = (status, version) => state([], { apps: [{ ...found.apps[0], status, version }] });
  const during = whatEnded(known.told, now("installing", ""), "", {});
  const after = whatEnded(during.told, now("installed", "1.0"), "", {});
  assert.deepEqual([during.ended, after.ended], [[], []]);
  // the phone's install of it, on its way when it was found, is told at its end
  const queue = [{ entryId: "tizentube", kind: "install", reason: "phone", state: "running" }];
  const running = whatEnded(told([]), { ...found, queue }, "", {});
  assert.deepEqual(running.ended, []);
  const ended = whatEnded(running.told, now("installed", "1.0"), "", { tizentube: "phone" });
  assert.deepEqual(titles(now("installed", "1.0"), ended.ended), [
    ["TizenTube installed", "From your phone"]
  ]);
});

test("an update that needs a yes is no failure; one that lost the app is", () => {
  const failures = { tizentube: { kind: "update", code: "INSTALL_REFUSED_AUTHOR" } };
  const app = { entryId: "tizentube", status: "installed", version: "", otherKey: true };
  const refused = whatEnded(told([]), state([], { apps: [app], failures }), "", {});
  assert.deepEqual([refused.ended, refused.told.failures], [[], {}]);
  const gone = state([], { failures: { tizentube: { kind: "update", code: "SDB_TIMEOUT" } } });
  const lost = whatEnded(told(["tizentube"]), gone, "", {});
  assert.deepEqual(titles(gone, lost.ended), [
    ["TizenTube not installed", "The TV did not answer in time."]
  ]);
});

test("a failure always has a box, but not on the failed app's own page", () => {
  const failures = { jellyfin: { kind: "install", code: "ENOSPC" } };
  const now = state([], { failures });
  const away = whatEnded(told([]), now, "", { jellyfin: "phone" });
  assert.deepEqual(titles(now, away.ended), [
    ["Jellyfin not installed", "The TV could not take the file."]
  ]);
  assert.equal(boxesOf(away.ended, now)[0].glyph, "warn");
  // told once: the same failure is not told again
  assert.deepEqual(whatEnded(away.told, now, "", {}).ended, []);
  assert.deepEqual(whatEnded(told([]), now, "jellyfin", {}).ended, []);
});

test("a refused connection is told by what to do about it", () => {
  const failures = { jellyfin: { kind: "install", code: "SDB_CLOSED" } };
  const now = state([], { failures });
  const away = whatEnded(told([]), now, "", { jellyfin: "phone" });
  assert.deepEqual(titles(now, away.ended), [
    ["Jellyfin not installed", "The TV does not allow installs"]
  ]);
});

test("installs that end together are one box: three by name, more by where they came from", () => {
  const three = state(["nuvio", "jellyfin", "tizentube"]);
  const phone = { nuvio: "phone", jellyfin: "phone", tizentube: "phone", moonlight: "phone" };
  const boxes = boxesOf(whatEnded(told([]), three, "", phone).ended, three);
  assert.equal(boxes.length, 1);
  assert.deepEqual(boxes[0].ids, ["nuvio", "jellyfin", "tizentube"]);
  assert.deepEqual(
    [boxes[0].title, boxes[0].line],
    ["3 apps installed", "Nuvio, Jellyfin and TizenTube"]
  );
  const four = state(["nuvio", "jellyfin", "tizentube", "moonlight"]);
  assert.deepEqual(titles(four, whatEnded(told([]), four, "", phone).ended), [
    ["4 apps installed", "From your phone"]
  ]);
});

test("what ended while the store was closed is told at the next start; a first start tells nothing", () => {
  const now = state(["nuvio", "tizentube"]);
  // the page never saw the job: it ended while the store was closed
  const later = whatEnded(told(["tizentube"]), now, "", {});
  assert.deepEqual(titles(now, later.ended), [["Nuvio installed", "While TizenShelf was closed"]]);
  // nothing told before (the store's first start): what is on the TV is known from now on
  const first = whatEnded(null, now, "", {});
  assert.deepEqual(first.ended, []);
  assert.deepEqual(first.told.apps, ["nuvio", "tizentube"]);
});

test("a phone that paired before the box was drawn still gets its box", async (t) => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const fake = fakeIo();
  fake.state.phone = { url: "http://192.0.2.10:2792/531904/", code: "K7QF", paired: 0 };
  const store = createStore(fake.io);
  store.start();
  const root = doc.body.appendChild(doc.createElement("div"));
  t.after(() => {
    render(null, root);
    store.stop();
    delete globalThis.document;
  });
  await until(() => store.view().status === "ready", "the store is ready");
  // the phone pairs while the splash still shows: the box is not on the page yet
  fake.state.phone = { ...fake.state.phone, paired: 1, device: "android" };
  fake.events().handler({ type: "catalog", data: {} });
  await until(() => store.view().state.phone.paired === 1, "the page read the pairing");
  render(h(ResultBox, { store }), root);
  await until(() => root.querySelector(".rb"), "the box shows");
  assert.match(root.textContent, /Apps you install there show up here/);
});
