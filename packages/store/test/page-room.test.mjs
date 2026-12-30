// SPDX-License-Identifier: GPL-3.0-only
// The room behind the screens, in a fake document: the same layers for every picture, a second
// change while the first still fades, the picture coming back from under a scrolled page, and the
// dark a download pushes up.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
let away = false; // the service does not answer: no picture loads
const doc = fakeDocument((el) => {
  Object.defineProperty(el, "className", {
    get: () => el.attributes.class ?? "",
    set: (value) => {
      el.attributes.class = String(value);
    }
  });
  if (el.localName !== "img") return;
  let src = "";
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (value) => {
      src = value;
      setTimeout(() => {
        if (away && !value.startsWith("blob:")) {
          el.onerror?.();
          return;
        }
        el.complete = true;
        el.naturalWidth = 1;
        el.onload?.();
      }, 1);
    }
  });
});
globalThis.document = doc;
globalThis.window ??= {};
const { Room, setRoom, scrollRoom, useAway } = require("../build/page/room.js");
const { setIconSources } = require("../build/page/kit.js");
const { setMade } = require("../build/page/art.js");
setIconSources({ a: "http://x/a.png", b: "http://x/b.png", c: "http://x/c.png" });
const entry = (id) => ({
  id,
  name: id,
  category: "video",
  source: { type: "npm", package: id, version: "1.0.0" },
  badge: "reviewed"
});

const root = doc.createElement("div");
doc.body.appendChild(root);
preact.render(preact.h(Room, null), root);
const all = (name) => root.querySelectorAll("." + name);
const slots = () => all("room-s");
/** The places that show, topmost last. */
const shown = () => slots().filter((el) => el.style.opacity === "1");
const pictures = () => shown().map((el) => el.firstChild?.src);
const layers = () => [...all("room-l"), ...slots(), ...all("room-c")];

test("one picture after another uses the same layers, and only their opacity and transform", async () => {
  const first = layers();
  assert.equal(first.length, 4);
  setRoom({ picture: "mark", light: 1 });
  assert.match(shown()[0].className, /mark/);
  setRoom({ picture: entry("a"), light: 1 });
  await until(() => slots()[1].style.opacity === "1", "a over the mark");
  // (two more while it still fades: only the last one is shown after it)
  setRoom({ picture: entry("b"), light: 0, ms: 120 });
  setRoom({ picture: entry("c"), light: 1 });
  assert.equal(all("room-l")[0].style.opacity, "0", "the old colour leaves before the new one");
  assert.match(slots()[1].style.transition, /^opacity/);
  await until(() => slots()[1].style.opacity === "0", "c under a, which goes");
  assert.equal(shown().length, 1);
  await until(() => all("room-l")[0].style.opacity === "1", "the light in c's colour");
  assert.deepEqual(layers(), first);
});

test("under a scrolled page it goes at once, and comes back late", async () => {
  const before = pictures();
  scrollRoom(true);
  assert.deepEqual(shown(), []);
  assert.ok(slots().every((el) => el.style.transition === "none"));
  setRoom({ picture: entry("c"), light: 1, back: 260 });
  assert.deepEqual(shown(), [], "still away");
  scrollRoom(false);
  assert.deepEqual(pictures(), before);
  assert.match(shown()[0].style.transition, / 260ms$/);
  setRoom({ picture: null });
  assert.deepEqual(shown(), []);
});

test("an app that the focus left leaves at once, and is not seen again beside the next one's words", async () => {
  setRoom({ picture: entry("a") });
  await until(() => shown()[0]?.firstChild, "a shows");
  const first = shown()[0].firstChild;
  setRoom({ picture: entry("a"), out: true });
  assert.deepEqual(shown(), [], "it goes with its words");
  setRoom({ picture: entry("b") });
  await until(() => shown()[0]?.firstChild, "the next one comes");
  assert.notEqual(shown()[0].firstChild, first);
  assert.match(shown()[0].style.transition, / 0ms$/, "without a wait");
  // back up from further down the list, to another app than the one that stood there
  let away;
  const Page = ({ down, out }) => ((away = useAway(down, out)), null);
  const page = doc.createElement("div");
  const at = (down, out) => (preact.render(preact.h(Page, { down, out }), page), away);
  assert.deepEqual([at(true, true), at(false, true), at(false, false)], [true, true, false]);
  assert.equal(at(false, true), false, "along the first row it fades");
});

test("no picture shows through the dim mark that takes its place", async () => {
  const seen = () => slots().filter((el) => Number(el.style.opacity) > 0);
  // (twice: the mark comes into the lower place and into the upper one)
  for (const id of ["a", "b", "c"]) {
    setRoom({ picture: entry(id) });
    await until(() => shown().length === 1 && shown()[0].firstChild?.localName === "img", id);
    await new Promise((resolve) => setTimeout(resolve, 200));
    setRoom({ picture: "mark", dim: true });
    await until(() => seen().some((el) => / mark/.test(el.className)), "the mark");
    assert.deepEqual(
      seen().map((el) => el.className),
      ["room-s mark"]
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (id === "b") setRoom({ picture: null });
  }
});

test("a download pushes the dark up by its share; a share that falls does not run back", () => {
  setRoom({ picture: entry("c"), light: 0.2, cover: 0 });
  const [cover] = all("room-c");
  const clip = cover.firstChild;
  assert.equal(cover.style.opacity, "1");
  setRoom({ picture: entry("c"), light: 0.4, cover: 0.5, ms: 200 });
  assert.equal(clip.style.transform, "translateY(-200px)");
  assert.equal(clip.firstChild.style.transform, "translateY(200px)");
  assert.match(clip.style.transition, /200ms linear/);
  setRoom({ picture: entry("c"), light: 0.2, cover: 0, ms: 200 });
  assert.equal(clip.style.transition, "none");
  setRoom({ picture: entry("c"), light: 1, cover: null });
  assert.equal(cover.style.opacity, "0");
});

test("the colour of a kept tile is read once, and not again at the next start", async () => {
  const storage = {};
  globalThis.localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => {
      storage[key] = value;
    }
  };
  let reads = 0;
  const create = doc.createElement;
  doc.createElement = (name) => {
    const el = create.call(doc, name);
    if (name !== "canvas") return el;
    const context = el.getContext;
    el.getContext = () => {
      const c = context();
      const read = c.getImageData;
      c.getImageData = (...box) => {
        reads += 1;
        return read(...box);
      };
      return c;
    };
    return el;
  };
  const kept = () => JSON.parse(storage["tizenshelf.lights-2"] ?? "[]");
  const hash = "d".repeat(64);
  setIconSources({ d: "http://x/icon/" + hash });
  // (the store has the drawing: making it reads pixels too)
  setMade([hash + ".tile1.png"]);
  const start = () => {
    const path = require.resolve("../build/page/room.js");
    delete require.cache[path];
    return require(path);
  };
  start().warmTile(entry("d"));
  await until(() => kept().length === 1, "the colour is kept");
  assert.ok(kept()[0][0].startsWith(hash));
  assert.equal(reads, 1);
  start().warmTile(entry("d"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(reads, 1);
  doc.createElement = create;
  delete globalThis.localStorage;
});

test("the letter that stands in for a lost icon gives way to it, and its colour is not kept", async (t) => {
  const storage = {};
  globalThis.localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => {
      storage[key] = value;
    }
  };
  setIconSources({ g: "http://x/icon/" + "a".repeat(64) });
  away = true;
  try {
    setRoom({ picture: entry("g"), light: 1 });
    const place = () => shown().map((el) => el.firstChild?.localName);
    await until(() => String(place()) === "canvas", "the letter");
    assert.deepEqual(storage, {});
    const later = performance.now() + 6000;
    t.mock.method(performance, "now", () => later);
    away = false;
    setMade([]);
    await until(() => Object.keys(storage).length === 1, "the icon's own colour is kept");
    await until(() => pictures().some((src) => src?.startsWith("blob:")) || place()[0], "the icon");
  } finally {
    away = false;
    delete globalThis.localStorage;
  }
});
