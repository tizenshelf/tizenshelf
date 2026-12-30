// The apps' pictures, in a document with fake canvases and pictures: an address with "bad"
// in it never loads, one with "plain" loads only without CORS (its pixels cannot be read).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
const { h } = preact;

let away = false; // the service does not answer: no picture of the test's own loads
const loads = []; // each address asked for
let tainted = false; // canvases refuse to be read back, as after drawing a picture without CORS
const doc = fakeDocument((el) => {
  // as in a browser: the class attribute and className are one (the page sets either)
  Object.defineProperty(el, "className", {
    get: () => el.attributes.class ?? "",
    set: (value) => {
      el.attributes.class = String(value);
    }
  });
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
    const blob = el.toBlob;
    el.toBlob = (done, type) => {
      if (tainted) throw new Error("SecurityError");
      blob(done, type);
    };
  }
  if (el.localName !== "img") return;
  let src = "";
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (value) => {
      src = value;
      loads.push(value);
      const load = () => {
        // only the test's own addresses fail: a blob: address is a random UUID, which can
        // contain "bad" as well (hex digits), and the page's own drawn pictures always load
        const fails =
          !value.startsWith("blob:") &&
          (away || /bad/.test(value) || (/plain/.test(value) && el.crossOrigin === "anonymous"));
        // the "a" icon is a big picture, drawn small through halvings
        if (/\/a\.png/.test(value)) el.width = el.height = 1024;
        // as a real picture: an event with no handler set is not an error
        el.complete = true;
        el.naturalWidth = fails ? 0 : el.width || 1;
        if (fails) el.onerror?.();
        else el.onload?.();
      };
      setTimeout(load, 1);
    }
  });
});
globalThis.document = doc;
globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
globalThis.cancelAnimationFrame = clearTimeout;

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
// as shown once encoded (a new drawing is shown as its canvas until then; what stands in for a
// picture that did not load is not kept)
const asked = (e, kind, shot) =>
  new Promise((resolve) => {
    art.requestArt(e, kind, shot, resolve);
  }).then((drawn) =>
    tainted || art.artNow(e, kind, shot) === null
      ? drawn
      : until(() => typeof art.artNow(e, kind, shot) === "string", "encoded").then(() =>
          art.artNow(e, kind, shot)
        )
  );

const SOURCES = {
  a: "http://x/a.png",
  p: "http://x/plain.png",
  b: "http://x/bad.png",
  t: "http://x/t.png"
};
test("each kind is drawn once and kept", async () => {
  setIconSources(SOURCES);
  const a = entry("a");
  // two asks while the icon loads wait for the same picture
  const [card, tile] = await Promise.all([asked(a, "card"), asked(a, "tile")]);
  assert.match(card, /^blob:/);
  assert.match(tile, /^blob:/);
  assert.equal(art.artNow(a, "card"), card);
  assert.equal(await asked(a, "card"), card, "kept: at once");
  // no icon that loads: the letter tile; a screenshot that will not load: the icon on its field
  assert.ok(await asked(entry("b"), "card", "bad-shot"));
  assert.ok(await asked(entry("none"), "tile"));
});

test("what is drawn once of a kept picture goes to the store, and a later start shows its file", async () => {
  const icon = "c".repeat(64);
  setIconSources({ ...SOURCES, h: "http://x/icon/" + icon, h2: "http://x/icon/" + icon });
  const sent = [];
  art.setArtKeeper((name, data) => sent.push([name, data.type]));
  try {
    await asked(entry("h"), "card");
    await asked(entry("h"), "tile");
    // (an app shown as a card gets its icon's sized copy too, made after what was asked for)
    await until(() => sent.length === 3, "the icon's sized copy is kept");
    sent.sort((x, y) => (x[0] < y[0] ? -1 : 1));
    assert.match(sent[0][0], /^c{64}\.card3-(square|rounded|logo)\.png$/);
    assert.equal(sent[0][1], "image/png", "a card is kept lossless");
    assert.deepEqual(sent[1], [icon + ".icon1.png", "image/png"]);
    assert.match(sent[2][0], /^c{64}\.tile1\.png$/);
    // the next start: the store's files, nothing drawn; a card's file says how its icon fills it
    art.setMade(sent.map((x) => x[0]));
    const card = art.artNow(entry("h2"), "card");
    assert.match(card, new RegExp("/icon/" + sent[0][0] + "$"));
    assert.match(art.artNow(entry("h2"), "tile"), /tile1\.png$/);
  } finally {
    art.setArtKeeper(null);
    art.setMade([]);
    setIconSources(SOURCES);
  }
});

test("a letter tile drawn for an icon that did not load is never kept as that icon's", async () => {
  const icon = "bad" + "c".repeat(61);
  setIconSources({ ...SOURCES, lost: "http://x/icon/" + icon });
  const sent = [];
  art.setArtKeeper((name) => sent.push(name));
  try {
    for (const kind of ["card", "tile"]) await asked(entry("lost"), kind);
    // (kept as it is encoded, before it is shown: nothing is on its way any more)
    assert.deepEqual(sent, []);
  } finally {
    art.setArtKeeper(null);
    setIconSources(SOURCES);
  }
});

test("a card has its place until its picture covers it, and none is drawn before its icon is there", async () => {
  const root = doc.body.appendChild(doc.createElement("div"));
  const place = { current: doc.createElement("i") };
  const show = () =>
    preact.render(h(art.ArtCanvas, { entry: entry("coming"), kind: "card", place }), root);
  const box = () => root.querySelector(".os-art-w");
  setIconSources(SOURCES, ["coming"]);
  try {
    show();
    await new Promise((resolve) => art.afterArt(resolve));
    assert.equal(box().firstChild, null, "nothing that would turn into the icon");
    assert.match(place.current.style.background, /rgb\(63,175,243\)$/, "its category's colour");
    setIconSources({ ...SOURCES, coming: "http://x/coming.png" });
    show();
    assert.notEqual(place.current.style.display, "none", "it stands while the icon is drawn");
    await until(() => box().firstChild !== null, "the icon's card");
    assert.equal(place.current.style.display, "none");
    await new Promise((resolve) => art.afterArt(resolve));
  } finally {
    preact.render(null, root);
    setIconSources(SOURCES);
  }
});

test("pictures that did not load come once the service answers again", async (t) => {
  const icon = "http://x/icon/" + "e".repeat(64);
  const file = "f".repeat(64) + ".card3-square.png";
  setIconSources({ ...SOURCES, gone: icon, filed: "http://x/icon/" + "f".repeat(64) });
  art.setMade([file]);
  const root = doc.body.appendChild(doc.createElement("div"));
  const boxes = ["gone", "filed"].map((id) => h(art.ArtCanvas, { entry: entry(id), kind: "card" }));
  const shown = () => root.querySelectorAll(".os-art-w").map((box) => box.firstChild?.localName);
  const tries = () => loads.filter((url) => url === icon).length;
  const start = performance.now();
  const clock = t.mock.method(performance, "now", () => start);
  away = true;
  try {
    preact.render(boxes, root);
    await until(() => shown()[0] === "canvas", "a letter stands in for the icon");
    assert.equal(art.artNow(entry("gone"), "card"), null, "and is not kept");
    assert.equal(shown()[1], undefined, "the store's file of the other card");
    const letter = root.querySelector(".os-art-w").firstChild;
    const before = tries();
    await asked(entry("gone"), "tile");
    assert.equal(tries(), before, "not tried again at once");
    // (a browser's timer can end a moment before its time by this clock)
    clock.mock.mockImplementation(() => start + 4999.9);
    away = false;
    art.setMade([file]);
    await until(() => shown()[1] === "img", "the store's file");
    await until(() => root.querySelector(".os-art-w").firstChild !== letter, "the icon's card");
    assert.notEqual(art.artNow(entry("gone"), "card"), null);
    // (with and without CORS while it was away, once after it)
    assert.equal(tries(), before + 1);
    await new Promise((resolve) => art.afterArt(resolve));
  } finally {
    away = false;
    clock.mock.restore();
    preact.render(null, root);
    art.setMade([]);
    setIconSources(SOURCES);
  }
});

test("an icon is let go once it is drawn, and loaded again for its next drawing", async () => {
  const open = new Set();
  let most = 0;
  let opened = 0;
  const list = Array.from({ length: 30 }, (_, i) => entry("many" + i));
  setIconSources(Object.fromEntries(list.map((e) => [e.id, "http://x/icon/" + e.id])));
  const create = doc.createElement;
  // (a browser refuses to draw a bitmap that is closed)
  doc.createElement = (name) => {
    const el = create.call(doc, name);
    if (name !== "canvas") return el;
    const context = el.getContext;
    el.getContext = () => {
      const c = context();
      const draw = c.drawImage;
      c.drawImage = (img, ...box) => {
        if (img.close && !open.has(img)) throw new Error("InvalidStateError");
        draw(img, ...box);
      };
      return c;
    };
    return el;
  };
  globalThis.fetch = async () => ({ ok: true, blob: async () => ({}) });
  globalThis.window = {
    createImageBitmap: async () => {
      const bitmap = { width: 512, height: 512, close: () => open.delete(bitmap) };
      open.add(bitmap);
      opened += 1;
      most = Math.max(most, open.size);
      return bitmap;
    }
  };
  const drawn = (kind) => () => list.every((e) => art.artNow(e, kind) !== null);
  try {
    art.prefetchArt(list, "card");
    await until(drawn("card"), "every card is drawn");
    await new Promise((resolve) => art.afterArt(resolve));
    assert.equal(opened, 30);
    assert.equal(open.size, 12);
    assert.ok(most <= 13, "never more than one above it: " + most);
    art.prefetchArt(list, "tile");
    await until(drawn("tile"), "every tile is drawn, also of an icon that was let go");
    await new Promise((resolve) => art.afterArt(resolve));
    assert.equal(open.size, 12);
    // a screen asks for all its cards at once: none is let go before it is drawn
    const more = list.map((e) => ({ ...e, id: "x" + e.id }));
    setIconSources(Object.fromEntries(more.map((e) => [e.id, "http://x/icon/" + e.id])));
    const before = opened;
    more.forEach((e) => art.requestArt(e, "card", undefined, () => undefined));
    await until(() => more.every((e) => art.artNow(e, "card") !== null), "every card is drawn");
    await new Promise((resolve) => art.afterArt(resolve));
    assert.equal(opened - before, 30, "each was loaded once");
    assert.equal(open.size, 12);
  } finally {
    doc.createElement = create;
    delete globalThis.fetch;
    delete globalThis.window;
    setIconSources(SOURCES);
  }
});

test("a clock set back while the page runs holds no picture up", async () => {
  const real = Date.now;
  try {
    doc.dispatch("keydown", { keyCode: 39 });
    // (the TV sets its clock from the network)
    Date.now = () => real() - 86400000;
    assert.ok(art.keysRest() <= 600, String(art.keysRest()));
    await asked(entry("set-back"), "card");
  } finally {
    Date.now = real;
  }
});

test("an icon beside a name shows its sized copy: one made since the start, or the store's file", async () => {
  const render = require("preact-render-to-string");
  const { AppIcon } = require("../build/page/kit.js");
  const { pictureUrl } = require("../build/page/picture.js");
  const shown = (id) => /url\(([^)]*)\)/.exec(render(h(AppIcon, { id, name: id, size: 96 })))[1];
  const whole = pictureUrl("1".repeat(64));
  const kept = pictureUrl("2".repeat(64));
  setIconSources({ ...SOURCES, i1: whole, i2: kept, i3: "http://x/bad.png" });
  const sent = [];
  art.setArtKeeper((name) => sent.push(name));
  try {
    // until its copy is made, the whole file
    assert.equal(shown("i1"), whole);
    art.sizeIcon(entry("i1"));
    await until(() => shown("i1").startsWith("blob:"), "the copy made now is shown");
    assert.deepEqual(sent, ["1".repeat(64) + ".icon1.png"]);
    // a later start: the store's file at once, and the copy made since the start stays
    art.setMade(sent.concat("2".repeat(64) + ".icon1.png"));
    assert.equal(shown("i2"), kept + ".icon1.png");
    assert.match(shown("i1"), /^blob:/);
    // an icon that will not load has no copy: nothing is kept under its name
    art.sizeIcon(entry("i3"));
    await new Promise((resolve) => art.afterArt(resolve));
    assert.equal(shown("i3"), "http://x/bad.png");
    assert.equal(sent.length, 1);
  } finally {
    art.setArtKeeper(null);
    art.setMade([]);
    setIconSources(SOURCES);
  }
});

test("the strip's copy of a screenshot: made on the first visit, the store's file later, a broken one never", async () => {
  const { Screenshots } = require("../build/page/app-shots.js");
  const { focus } = require("../build/page/focus.js");
  const shot = "9".repeat(64);
  const sent = [];
  art.setArtKeeper((name, data) => sent.push([name, data.type]));
  const root = doc.body.appendChild(doc.createElement("div"));
  const strip = (id, shas) =>
    preact.render(h(Screenshots, { entry: entry(id), shas, onOpen() {} }), root);
  // the pictures in each box (its plate and badge stay)
  const shown = (el) =>
    el.childNodes.filter((c) => c.localName === "img" || c.localName === "canvas");
  const pics = () => root.querySelectorAll(".ap-pic").map((el) => shown(el)[0]?.localName ?? "-");
  // as on the app page, the focus is elsewhere when the strip is drawn
  focus.register("app-install", { x: 0, y: 0, w: 1, h: 1 }, {});
  try {
    // the first visit: drawn while the remote rests and shown from its canvas; the broken one
    // (it will not load) leaves its plate and nothing of it is kept
    strip("a", [shot, "bad-shot"]);
    assert.deepEqual(pics(), ["-", "-"]);
    await until(() => pics()[0] === "canvas", "the copy is shown");
    await until(() => sent.length > 0, "the copy is kept");
    assert.deepEqual(sent[0], [shot + ".shot1.jpg", "image/jpeg"]);
    await until(() => !art.pictureOk("bad-shot"), "the broken one was tried");
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(pics(), ["canvas", "-"]);
    // over it lies the copy that the focus lifts; a larger one takes its place, for the first
    // screenshot before the focus comes
    const over = () => shown(root.querySelector(".ap-pic")).map((el) => el.className);
    const lifts = () => shown(root.querySelector(".ap-pic"))[1];
    await until(() => sent.length === 2, "the larger copy is kept");
    assert.deepEqual(sent[1], [shot + ".lift1.jpg", "image/jpeg"]);
    assert.deepEqual(over(), ["os-ld-in", "lf"]);
    assert.ok(lifts().width > shown(root.querySelector(".ap-pic"))[0].width);
    // the same visit again: the copy as the browser holds it encoded, an image
    preact.render(null, root);
    strip("a", [shot, "bad-shot"]);
    await until(() => pics()[0] === "img", "the copy is shown as an image");
    assert.match(shown(root.querySelector(".ap-pic"))[0].src, /^blob:/);
    // (it is there as the page comes in: no fade, which would make it a layer of its own)
    assert.deepEqual(over(), ["", "lf"]);
    assert.deepEqual(pics(), ["img", "-"]);
    // a later start: the store's file, nothing drawn or kept again
    preact.render(null, root);
    art.setMade([shot + ".shot1.jpg", shot + ".lift1.jpg"]);
    strip("t", [shot]);
    await until(() => pics()[0] === "img", "the kept copy is shown");
    assert.match(shown(root.querySelector(".ap-pic"))[0].src, /\/icon\/9{64}\.shot1\.jpg$/);
    assert.equal(sent.length, 2);
    // leaving takes the picture off the page
    const box = root.querySelector(".ap-pic");
    preact.render(null, root);
    assert.equal(shown(box).length, 0);
  } finally {
    preact.render(null, root);
    focus.clear();
    art.setArtKeeper(null);
    art.setMade([]);
  }
});

test("a screenshot focused before the strip listens is brought into view", async () => {
  const { Screenshots } = require("../build/page/app-shots.js");
  const { focus } = require("../build/page/focus.js");
  const root = doc.body.appendChild(doc.createElement("div"));
  focus.register("app-install", { x: 0, y: 0, w: 1, h: 1 }, {});
  try {
    const shas = ["a", "b", "c", "d", "e"].map((c) => c.repeat(64));
    preact.render(h(Screenshots, { entry: entry("far"), shas, onOpen() {} }), root);
    // drawn and registered, not yet painted: a return to the last one lands now
    await Promise.resolve();
    assert.equal(focus.set("app-shot-4"), true);
    const moved = () => root.querySelector(".ap-shots-c").style.transform !== "translateX(0px)";
    assert.equal(moved(), false);
    await until(moved, "the strip moved to the focused screenshot");
  } finally {
    preact.render(null, root);
    focus.clear();
  }
});

test("a card drawn while its icon was on its way is drawn again once the icon is kept", async () => {
  const late = entry("late");
  setIconSources({ ...SOURCES }, ["late"]);
  const waiting = await asked(late, "card");
  assert.equal(art.artNow(late, "card"), waiting);
  setIconSources({ ...SOURCES, late: "http://x/late.png" });
  assert.equal(art.artNow(late, "card"), null, "not the card drawn without its icon");
  assert.notEqual(await asked(late, "card"), waiting);
  setIconSources(SOURCES);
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
  art.prefetchArt([entry("f1"), entry("f2")], "tile");
  await until(() => art.artNow(entry("f2"), "tile") !== null, "the prefetched tiles");
});

test("an art box shows its picture: at once when kept, faded in when new, never after it leaves", async () => {
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const shown = () => root.querySelector(".os-art-w").firstChild;
  // kept and encoded: an image, shown without a fade once loaded, marked with how the icon fills it
  preact.render(h(art.ArtCanvas, { entry: entry("a"), kind: "card", class: "x" }), root);
  await until(() => shown()?.className === "os-art x on now", "the kept card");
  assert.ok(shown().getAttribute("data-fit"), "a card says how its icon fills it");
  assert.equal(shown().style.width, "248px");
  assert.equal(shown().localName, "img");
  assert.match(shown().src, /^blob:/);
  // new: it fades in
  preact.render(h(art.ArtCanvas, { entry: entry("n1"), kind: "tile" }), root);
  await until(() => shown()?.className === "os-art on", "the new tile");
  // a canvas that could not be encoded is copied
  preact.render(h(art.ArtCanvas, { entry: entry("t"), kind: "card" }), root);
  await until(() => shown()?.localName === "canvas", "the canvas copy");
  // drawn at its focused size, shown at its own: the lift never enlarges the bitmap
  assert.equal(shown().width, 278);
  assert.equal(shown().style.width, "248px");
  // gone before its picture loads: nothing changes after
  preact.render(h(art.ArtCanvas, { entry: entry("a"), kind: "tile" }), root);
  preact.render(null, root);
  await new Promise((resolve) => setTimeout(resolve, 20));
  // gone before it was drawn
  preact.render(h(art.ArtCanvas, { entry: entry("late"), kind: "tile" }), root);
  preact.render(null, root);
  await until(() => art.artNow(entry("late"), "tile") !== null, "the late tile");
  assert.equal(root.childNodes.length, 0);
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
