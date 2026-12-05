// Key art and the backdrop, in a document with fake canvases and pictures: an address with "bad"
// in it never loads, one with "plain" loads only without CORS (its pixels cannot be read).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
const { h } = preact;

let tainted = false; // canvases refuse to be read back, as after drawing a picture without CORS
const doc = fakeDocument((el) => {
  if (el.localName === "canvas") {
    const context = el.getContext;
    el.getContext = () => {
      const c = context();
      if (tainted)
        c.getImageData = () => {
          throw new Error("SecurityError");
        };
      return c;
    };
    const own = el.toDataURL;
    el.toDataURL = (type) => {
      if (tainted) throw new Error("SecurityError");
      return own(type);
    };
  }
  if (el.localName !== "img") return;
  let src = "";
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (value) => {
      src = value;
      setTimeout(() => {
        // only the test's own addresses fail: a blob: address is a random UUID, which can
        // contain "bad" as well (hex digits), and the page's own drawn pictures always load
        const fails =
          !value.startsWith("blob:") &&
          (/bad/.test(value) || (/plain/.test(value) && el.crossOrigin === "anonymous"));
        // the "a" icon is a big picture, drawn small through halvings
        if (/\/a\.png/.test(value)) el.width = el.height = 1024;
        // as a real picture: an event with no handler set is not an error
        if (fails) el.onerror?.();
        else el.onload?.();
      }, 1);
    }
  });
});
globalThis.document = doc;

const art = require("../build/page/art.js");
const { setIconSources } = require("../build/page/kit.js");

const entry = (id, extra = {}) => ({
  id,
  name: id,
  summary: "",
  category: "video",
  kind: "tizenbrew-app",
  source: { type: "github-release", repo: "a/" + id, ownerId: 1, tag: "v1", asset: "x" },
  artifact: { url: "u", sha256: "s", size: 1 },
  author: { name: "Ann", confirmed: true },
  badge: "reviewed",
  privileges: [],
  hosts: [],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "human", mergedAt: "2026-11-28T10:00:00Z" },
  ...extra
});
const asked = (e, kind, shot) =>
  new Promise((resolve) => {
    art.requestArt(e, kind, shot, resolve);
  });

test("the palette follows the icon's strongest colours, or the category colour when it cannot", () => {
  const px = (...rgba) => rgba.flat();
  const red = px([230, 30, 30, 255], [230, 30, 30, 255], [30, 200, 40, 255], [0, 0, 0, 10]);
  const strong = art.paletteOf(red, "224,54,44");
  assert.match(strong.bg[0], /^hsla\(0,/); // red first, its own hue
  assert.match(strong.bg[1], /^hsla\(124,/); // then green
  const blue = art.paletteOf(px([20, 40, 230, 255]), "224,54,44");
  assert.match(blue.bg[0], /^hsla\(234,/);
  // one hue alone: no second colour made up
  assert.match(blue.bg[1], /^hsla\(234,/);
  // grey icons and unreadable ones take the category colour; grey ones quieter
  const grey = art.paletteOf(px([128, 128, 128, 255]), "40,120,220");
  const none = art.paletteOf(null, "40,120,220");
  assert.equal(grey.bg[0].split(",")[0], none.bg[0].split(",")[0]);
  assert.notEqual(grey.glow, none.glow);
});

test("each kind is drawn once and kept", async () => {
  setIconSources({
    a: "http://x/a.png",
    p: "http://x/plain.png",
    b: "http://x/bad.png",
    t: "http://x/t.png"
  });
  const a = entry("a");
  // two asks while the icon loads wait for the same picture
  const [card, tile] = await Promise.all([asked(a, "card"), asked(a, "tile")]);
  assert.match(card, /^blob:/);
  assert.match(tile, /^blob:/);
  assert.equal(art.artNow(a, "card"), card);
  assert.equal(await asked(a, "card"), card, "kept: at once");
  // the icon is loaded already: the lit icon draws without waiting for it
  assert.match(await asked(a, "lit", "shot1"), /^blob:/);
  assert.equal(art.artNow(a, "lit"), art.artNow(a, "lit", "other"), "an icon has no screenshot");
  // the soft copy is drawn on its own (small), not from the hero
  await asked(a, "hero", "s1");
  assert.equal(art.artNow(a, "soft", "s1"), null);
  assert.ok(await asked(a, "soft", "s1"));
  // no icon that loads: the letter tile; a screenshot that will not load: the icon on its field
  assert.ok(await asked(entry("b"), "card", "bad-shot"));
  assert.ok(await asked(entry("none"), "tile"));
  // a screenshot is the picture, whole and only scaled
  assert.ok(await asked(a, "card", "s2"));
});

test("drawing waits while keys are pressed; a picture that cannot be read back stays a canvas", async () => {
  tainted = true;
  try {
    doc.dispatch("keydown", { keyCode: 39 });
    const started = Date.now();
    const kept = await asked(entry("t"), "card");
    assert.ok(Date.now() - started >= 300, "it waited for the remote to rest");
    assert.equal(kept.localName, "canvas");
  } finally {
    tainted = false;
  }
  art.prefetchArt([entry("f1"), entry("f2")], ["tile"]);
  await until(() => art.artNow(entry("f2"), "tile") !== null, "the prefetched tiles");
});

test("an art box shows its picture: at once when kept, faded in when new, never after it leaves", async () => {
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const shown = () => root.querySelector(".os-art-w").firstChild;
  // kept and encoded: an image, shown without a fade once loaded
  preact.render(h(art.ArtCanvas, { entry: entry("a"), kind: "card", class: "x" }), root);
  await until(() => shown()?.className === "os-art x on now", "the kept card");
  assert.equal(shown().style.width, "420px");
  assert.equal(shown().localName, "img");
  assert.match(shown().src, /^blob:/);
  // new: it fades in
  preact.render(h(art.ArtCanvas, { entry: entry("n1"), kind: "tile" }), root);
  await until(() => shown()?.className === "os-art on", "the new tile");
  // a canvas that could not be encoded is copied
  preact.render(h(art.ArtCanvas, { entry: entry("t"), kind: "card" }), root);
  await until(() => shown()?.localName === "canvas", "the canvas copy");
  // drawn at its focused size, shown at its own: the lift never enlarges the bitmap
  assert.equal(shown().width, 462);
  assert.equal(shown().style.width, "420px");
  // gone before its picture loads: nothing changes after
  preact.render(h(art.ArtCanvas, { entry: entry("a"), kind: "hero" }), root);
  preact.render(null, root);
  await new Promise((resolve) => setTimeout(resolve, 20));
  // gone before it was drawn
  preact.render(h(art.ArtCanvas, { entry: entry("late"), kind: "tile" }), root);
  preact.render(null, root);
  await until(() => art.artNow(entry("late"), "tile") !== null, "the late tile");
  assert.equal(root.childNodes.length, 0);
});

test("the backdrop crossfades between two fixed slots, the next picture in the hidden one", async () => {
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const cls = (sel) => [...root.querySelectorAll(sel)].map((el) => el.attributes.class);
  const shownKids = () =>
    [...root.querySelectorAll(".os-bd-l")].map((el) => el.querySelectorAll(".os-art-w").length);
  art.setBackdrop(entry("a"), "hero");
  preact.render(h(art.Backdrop, null), root);
  assert.deepEqual(cls(".os-bd-l"), ["os-bd-l on", "os-bd-l"]);
  assert.deepEqual(shownKids(), [2, 0], "a hero brings its lit icon");
  assert.deepEqual(cls(".os-bd-s"), ["os-bd-s on"], "one scrim over a hero");
  await new Promise((resolve) => setTimeout(resolve, 150)); // its effect listens after a frame
  art.setBackdrop(entry("a"), "hero"); // the same: nothing changes
  art.setBackdrop(entry("b"), "soft", "s1");
  await until(() => cls(".os-bd-l")[1] === "os-bd-l on", "the next picture in the other slot");
  assert.deepEqual(cls(".os-bd-s"), ["os-bd-s"], "no scrim over the app page's backdrop");
  art.setBackdrop(entry("p"));
  await until(() => cls(".os-bd-l")[0] === "os-bd-l on", "and back into the first");
  art.setBackdrop(entry("b"), "soft", "s1"); // still in a slot: shown again, nothing redrawn
  await until(() => cls(".os-bd-l")[1] === "os-bd-l on", "the kept one again");
  assert.equal(root.querySelectorAll(".os-bd-l").length, 2);
  art.setBackdrop(null);
  await until(() => !cls(".os-bd-l").some((c) => c.endsWith(" on")), "none shown with no picture");
  preact.render(null, root);
  art.setBackdrop(entry("a")); // nothing listens: kept for the next backdrop
  preact.render(h(art.Backdrop, null), root);
  assert.deepEqual(cls(".os-bd-l"), ["os-bd-l on", "os-bd-l"]);
  preact.render(null, root);
});

test("the fake picture loads a blob: address even when its UUID spells bad", async () => {
  const img = doc.createElement("img");
  const loaded = new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error("failed"));
  });
  img.src = "blob:nodedata:0bad0000-0000-4000-8000-000000000000";
  await loaded;
  const quiet = doc.createElement("img");
  quiet.src = "http://x/bad.png"; // no handler: nothing is called, nothing throws
  await new Promise((resolve) => setTimeout(resolve, 5));
});
