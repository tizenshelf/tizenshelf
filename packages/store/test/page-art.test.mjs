// Key art and the backdrop, in a document with fake canvases and pictures: an address with "bad"
// in it never loads, one with "plain" loads only without CORS (its pixels cannot be read).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, setClock, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");
const { h } = preact;

let tainted = false; // canvases refuse to be read back, as after drawing a picture without CORS
let stepped = false; // canvases read back a sharp edge, and keep what is written back in `put`
const put = [];
// a picture with "stuck" in its address loads only once the test lets it (all but the hero's own
// element, which loads at once): what is drawn from it, a veil, comes that late
const stuck = [];
const unstick = () => stuck.splice(0).forEach((load) => load());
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
      if (stepped) {
        // a picture dark on its left half and light on its right; what is written back is kept
        c.getImageData = (x, y, w, hh) => ({
          data: Array.from({ length: w * hh * 4 }, (_, i) => ((i >> 2) % w < w / 2 ? 0 : 255))
        });
        c.putImageData = (d) => put.push(d);
      }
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
      const load = () => {
        // only the test's own addresses fail: a blob: address is a random UUID, which can
        // contain "bad" as well (hex digits), and the page's own drawn pictures always load
        const fails =
          !value.startsWith("blob:") &&
          (/bad/.test(value) || (/plain/.test(value) && el.crossOrigin === "anonymous"));
        // the "a" icon is a big picture, drawn small through halvings
        if (/\/a\.png/.test(value)) el.width = el.height = 1024;
        // as a real picture: an event with no handler set is not an error
        el.complete = true;
        el.naturalWidth = fails ? 0 : el.width || 1;
        if (fails) el.onerror?.();
        else el.onload?.();
      };
      setTimeout(() => {
        if (/stuck/.test(value) && el.className !== "os-art pic") stuck.push(load);
        else load();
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
// as shown once encoded (a new drawing is shown as its canvas until then)
const asked = (e, kind, shot) =>
  new Promise((resolve) => {
    art.requestArt(e, kind, shot, resolve);
  }).then((drawn) =>
    tainted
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
  const [card, hero] = await Promise.all([asked(a, "card"), asked(a, "hero")]);
  assert.match(card, /^blob:/);
  assert.match(hero, /^blob:/);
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
  assert.ok(await asked(entry("none"), "lit"));
  // a screenshot is the picture, whole and only scaled
  assert.ok(await asked(a, "card", "s2"));
});

test("the soft backdrop is blurred once at its own size, with no steps", async () => {
  stepped = true;
  await asked(entry("soft-edge"), "soft", "s9");
  stepped = false;
  const [w, hh] = [240, 135];
  const blurred = put.find((d) => d.data.length === w * hh * 4);
  assert.ok(blurred, "the soft art's pixels are blurred and written back");
  const row = Array.from({ length: w }, (_, x) => blurred.data[(67 * w + x) * 4]);
  const steps = row.slice(1).map((v, x) => Math.abs(v - row[x]));
  // the sharp edge (255) becomes a ramp of about twenty pixels, with no step over 30
  assert.ok(Math.max(...steps) < 30, "largest step " + Math.max(...steps));
  assert.ok(row[w / 2 - 12] < 40 && row[w / 2 + 12] > 215, "only the edge is soft");
});

test("what is drawn once of a kept picture goes to the store, and a later start shows its file", async () => {
  const icon = "c".repeat(64);
  const shot = "d".repeat(64);
  setIconSources({ ...SOURCES, h: "http://x/icon/" + icon, h2: "http://x/icon/" + icon });
  const sent = [];
  art.setArtKeeper((name, data) => sent.push([name, data.type]));
  try {
    await asked(entry("h"), "card");
    await asked(entry("h"), "veil", shot);
    await asked(entry("h"), "hero", shot);
    // (an app shown as a card gets its icon's sized copy too, made after what was asked for)
    await until(() => sent.length === 3, "the icon's sized copy is kept");
    sent.sort((x, y) => (x[0] < y[0] ? -1 : 1));
    // (a hero under a picture is the ground only: nothing to keep)
    assert.match(sent[0][0], /^c{64}\.card2-(square|rounded|logo)\.png$/);
    assert.equal(sent[0][1], "image/png", "a card is kept lossless");
    assert.deepEqual(sent[1], [icon + ".icon1.png", "image/png"]);
    assert.deepEqual(sent[2], [shot + ".veil3l.png", "image/png"]);
    // the next start: the store's files, nothing drawn; a card's file says how its icon fills it
    art.setMade(sent.map((x) => x[0]));
    const card = art.artNow(entry("h2"), "card");
    assert.match(card, new RegExp("/icon/" + sent[0][0] + "$"));
    assert.match(art.artNow(entry("h2"), "veil", shot), /veil3l\.png$/);
    assert.equal(art.artNow(entry("h2"), "veil", "e".repeat(64)), null, "another picture's veil");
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
    for (const kind of ["card", "lit", "hero", "veil"]) await asked(entry("lost"), kind);
    // (kept as it is encoded, before it is shown: nothing is on its way any more)
    assert.deepEqual(sent, []);
  } finally {
    art.setArtKeeper(null);
    setIconSources(SOURCES);
  }
});

test("a change of reading direction draws a hero and its veil for the other side", async () => {
  const e = entry("turn");
  setIconSources({ ...SOURCES, turn: "http://x/turn.png" });
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 1);
  const pictures = () =>
    ["bg", "veil"].map((part) => root.querySelector("." + part)?.src).filter((src) => src);
  try {
    doc.documentElement.dir = "ltr";
    for (const kind of ["hero", "veil", "card"]) await asked(e, kind);
    const left = ["hero", "veil"].map((kind) => art.artNow(e, kind));
    const card = art.artNow(e, "card");
    art.setBackdrop(e, "hero");
    preact.render(h(art.Backdrop, null), root);
    await until(() => pictures().length === 2, "the hero");
    assert.deepEqual(pictures(), left);
    // Settings, where the language is changed, then Home again
    art.setBackdrop(null);
    doc.documentElement.dir = "rtl";
    for (const kind of ["hero", "veil"]) {
      assert.equal(art.artNow(e, kind), null, kind + " of the other side");
      await asked(e, kind);
    }
    assert.equal(art.artNow(e, "card"), card, "a card has no side");
    art.setBackdrop(e, "hero");
    const right = ["hero", "veil"].map((kind) => art.artNow(e, kind));
    await until(() => pictures().join() === right.join(), "the hero of the other side");
  } finally {
    preact.render(null, root);
    art.setBackdrop(null);
    doc.documentElement.dir = "";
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
    await asked(entry("i3"), "lit");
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
    await until(() => sent.length === 1, "the copy is kept");
    assert.deepEqual(sent, [[shot + ".shot1.jpg", "image/jpeg"]]);
    await until(() => !art.pictureOk("bad-shot"), "the broken one was tried");
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(pics(), ["canvas", "-"]);
    // focused, it is shown larger: a larger copy is made then, and lies over the first
    const over = () => shown(root.querySelector(".ap-pic")).map((el) => el.className);
    assert.deepEqual(over(), ["os-ld-in"]);
    focus.set("app-shot-0");
    await until(() => over().length === 2, "the larger copy is shown");
    assert.deepEqual(over(), ["os-ld-in", "lf"]);
    await until(() => sent.length === 2, "the larger copy is kept");
    assert.deepEqual(sent[1], [shot + ".lift1.jpg", "image/jpeg"]);
    // the same visit again: the copy as the browser holds it encoded, an image
    preact.render(null, root);
    strip("a", [shot, "bad-shot"]);
    await until(() => pics()[0] === "img", "the copy is shown as an image");
    assert.match(shown(root.querySelector(".ap-pic"))[0].src, /^blob:/);
    // (it is there as the page comes in: no fade, which would make it a layer of its own)
    assert.deepEqual(over(), [""]);
    assert.deepEqual(pics(), ["img", "-"]);
    // a later start: the store's file, nothing drawn or kept again
    preact.render(null, root);
    art.setMade([shot + ".shot1.jpg"]);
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
  art.prefetchArt([entry("f1"), entry("f2")], ["lit"]);
  await until(() => art.artNow(entry("f2"), "lit") !== null, "the prefetched tiles");
});

test("an art box shows its picture: at once when kept, faded in when new, never after it leaves", async () => {
  globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 1);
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
  preact.render(h(art.ArtCanvas, { entry: entry("n1"), kind: "lit" }), root);
  await until(() => shown()?.className === "os-art on", "the new tile");
  // a canvas that could not be encoded is copied
  preact.render(h(art.ArtCanvas, { entry: entry("t"), kind: "card" }), root);
  await until(() => shown()?.localName === "canvas", "the canvas copy");
  // drawn at its focused size, shown at its own: the lift never enlarges the bitmap
  assert.equal(shown().width, 278);
  assert.equal(shown().style.width, "248px");
  // gone before its picture loads: nothing changes after
  preact.render(h(art.ArtCanvas, { entry: entry("a"), kind: "hero" }), root);
  preact.render(null, root);
  await new Promise((resolve) => setTimeout(resolve, 20));
  // gone before it was drawn
  preact.render(h(art.ArtCanvas, { entry: entry("late"), kind: "lit" }), root);
  preact.render(null, root);
  await until(() => art.artNow(entry("late"), "lit") !== null, "the late tile");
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
  assert.deepEqual(shownKids(), [0, 0], "a hero without a picture comes whole, in its own box");
  art.setBackdrop(entry("a"), "hero"); // the same: nothing changes
  art.setBackdrop(entry("b"), "soft", "s1");
  await until(() => cls(".os-bd-l")[1] === "os-bd-l on", "the next picture in the other slot");
  assert.deepEqual(shownKids(), [0, 1], "no veil over the app page's backdrop");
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

test("the hero's picture is the catalog's own file, shown once decoded, and held for going back", async () => {
  globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 1);
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const shot = "9".repeat(64);
  // (the fake document's selectors read one class attribute: the picture is in the shown slot's <i>)
  const pic = () =>
    [...root.querySelectorAll(".os-bd-l")]
      .find((el) => el.attributes.class === "os-bd-l on")
      ?.childNodes.find((c) => c.localName === "i")?.firstChild ?? null;
  art.setBackdrop(entry("a"), "hero", shot);
  preact.render(h(art.Backdrop, null), root);
  await until(() => pic()?.className === "os-art pic on", "the picture, faded in");
  // the file itself, not a copy drawn at another size
  assert.match(pic().src, new RegExp("/icon/" + shot + "$"));
  const first = pic();
  art.setBackdrop(entry("p"));
  await until(() => !pic() || pic() !== first, "another app");
  art.setBackdrop(entry("a"), "hero", shot);
  await until(() => pic()?.className === "os-art pic on", "back again");
  assert.equal(pic(), first, "the element held, decoded");
  preact.render(null, root);
});

test("a hero's picture starts to decode once its key has rested a moment; the next key drops it", async () => {
  globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 1);
  const shot = "8".repeat(64);
  const made = [];
  const create = doc.createElement;
  doc.createElement = function (name) {
    const el = create.call(doc, name);
    if (name === "img") made.push(el);
    return el;
  };
  // (the hero's own element; the veil is drawn from another copy)
  const ahead = () =>
    made.filter(
      (el) => String(el.src).endsWith("/icon/" + shot) && /^os-art pic/.test(el.className)
    );
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  try {
    // focus moved to the app, and a key came before the wait was over: nothing is decoded
    art.heroAhead(shot);
    doc.dispatch("keydown", { keyCode: 39 });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(ahead().length, 0);
    // the remote rests: the picture is on its way before Home asks for the hero
    art.heroAhead(shot);
    await until(() => ahead().length === 1, "the picture, ahead of the hero");
    art.setBackdrop(entry("a"), "hero", shot);
    preact.render(h(art.Backdrop, null), root);
    const pic = () =>
      [...root.querySelectorAll(".os-bd-l")]
        .find((el) => el.attributes.class === "os-bd-l on")
        ?.childNodes.find((c) => c.localName === "i")?.firstChild ?? null;
    await until(() => pic()?.className === "os-art pic on", "the picture, faded in");
    assert.equal(pic(), ahead()[0], "the element decoded ahead is the one shown");
    assert.equal(ahead().length, 1);
  } finally {
    doc.createElement = create;
    preact.render(null, root);
  }
});

test("a hero's decode ahead waits out the pace of a walk, and leaves a slow walk to the rest", (t) => {
  const real = { setTimeout: globalThis.setTimeout, now: performance.now };
  let now = performance.now() + 100000;
  let asked = [];
  setClock(() => now);
  globalThis.setTimeout = (fn, ms) => {
    asked.push(ms);
    return real.setTimeout(() => undefined, 0);
  };
  t.after(() => {
    setClock(real.now);
    globalThis.setTimeout = real.setTimeout;
    // (a key of now: with the last one 100 s ahead, art still to be drawn would wait that long)
    doc.dispatch("keydown", { keyCode: 39 });
  });
  // the wait asked for after two keys `gap` ms apart
  const after = (gap) => {
    doc.dispatch("keydown", { keyCode: 39 });
    now += gap;
    doc.dispatch("keydown", { keyCode: 39 });
    asked = [];
    art.heroAhead("7".repeat(64));
    return asked;
  };
  assert.deepEqual(after(5000), [120], "a key after a rest");
  assert.deepEqual(after(100), [120], "a held key");
  assert.deepEqual(after(130), [156], "keys at a quick pace: past the next one");
  assert.deepEqual(after(300), [], "a slow walk");
  art.heroAhead();
});

test("a first-time hero picture comes with its veil, at rest, in the slot that shows", async (t) => {
  // the page's clock in the test's hands (a frame is 16 ms): its waits and its time
  const real = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    now: performance.now
  };
  let now = performance.now();
  let ids = 0;
  const waits = new Map();
  globalThis.setTimeout = (fn, ms = 0) => {
    waits.set((ids += 1), { at: now + Math.max(0, ms), fn });
    return ids;
  };
  globalThis.clearTimeout = (id) => waits.delete(id);
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 16);
  setClock(() => now);
  t.after(() => {
    setClock(real.now);
    delete real.now;
    Object.assign(globalThis, real);
  });
  const pass = async (ms) => {
    for (let i = 0; i < ms; i += 1) {
      now += 1;
      // (a wait may plan another that is due at once)
      for (let due; (due = [...waits].find(([, w]) => w.at <= now));) {
        waits.delete(due[0]);
        due[1].fn();
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const passUntil = async (check, what) => {
    for (let i = 0; i < 5000 && !check(); i += 1) await pass(1);
    assert.ok(check(), what);
  };
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const boxOf = (slot) => slot?.childNodes.find((c) => c.localName === "i") ?? null;
  const box = () =>
    boxOf(
      [...root.querySelectorAll(".os-bd-l")].find((el) => el.attributes.class === "os-bd-l on")
    );
  const kids = (b = box()) => (b?.childNodes ?? []).map((c) => c.className);
  const key = () => doc.dispatch("keydown", { keyCode: 39 });
  const PIC = "os-art pic";
  const VEIL = "os-art veil on now";
  const shots = [8, 7, 6].map((n) => "stuck" + String(n).repeat(59));
  await pass(700); // (the remote at rest)
  // art asked for by the screen waits in the queue while the remote is in use; the veil of the
  // hero on the screen only for Home's rest, and not behind the queue
  key();
  art.requestArt(entry("q1"), "lit", undefined, () => undefined);
  art.setBackdrop(entry("a"), "hero", shots[0]);
  preact.render(h(art.Backdrop, null), root);
  await pass(300);
  // the picture is decoded, its veil not drawn yet: it does not stand there unveiled
  assert.deepEqual(kids(), []);
  unstick();
  const seen = [];
  await passUntil(() => seen.push(kids().join()) && kids()[0] === PIC + " on", "the picture");
  assert.deepEqual(kids(), [PIC + " on", VEIL], "the picture under its veil");
  assert.ok(!seen.some((k) => k.startsWith(PIC) && !k.includes(VEIL)), "never without its veil");
  assert.equal(art.artNow(entry("q1"), "lit"), null, "the veil did not wait for the queue");
  // the next hero, its veil in: a key in the frame before the picture shows, and it does not show
  // late; it comes once the remote has rested long enough for Home to have named another hero
  art.setBackdrop(entry("a"), "hero", shots[1]);
  await pass(50);
  unstick();
  await passUntil(() => kids()[0] === PIC, "decoded, a frame before it shows");
  key();
  await pass(20);
  assert.deepEqual(kids(), [VEIL], "not shown late");
  await pass(300);
  assert.deepEqual(kids(), [VEIL], "not at Home's own rest either");
  await passUntil(() => kids()[0] === PIC + " on", "shown at the longer rest");
  // a hero left before its veil is drawn: its picture is not decoded into the slot nobody sees,
  // and it shows when the hero is back
  art.setBackdrop(entry("a"), "hero", shots[2]);
  await pass(50);
  const left = box();
  art.setBackdrop(entry("p"));
  await pass(50);
  unstick();
  await pass(2000);
  assert.deepEqual(kids(left), [VEIL], "its veil is drawn later, its picture not shown");
  art.setBackdrop(entry("a"), "hero", shots[2]);
  await passUntil(() => kids()[0] === PIC + " on", "back: the picture");
  assert.equal(box(), left);
  // a veil kept from before is in at once, before the picture
  art.setBackdrop(entry("p"));
  await pass(50);
  art.setBackdrop(entry("a"), "hero", shots[0]);
  await pass(5);
  assert.ok(kids().includes(VEIL) && !kids().includes(PIC + " on"));
  await passUntil(() => kids()[0] === PIC + " on", "the kept one's picture");
  preact.render(null, root);
  // what is still to be drawn, while the clock is the test's: its waits end with it
  await passUntil(() => waits.size === 0, "nothing left to draw");
});

/** What each image and canvas in the backdrop's slot that shows is: "veil", "lit", "pic", "bg". */
const heroParts = (root) => {
  const slot = [...root.querySelectorAll(".os-bd-l")].find(
    (el) => el.attributes.class === "os-bd-l on"
  );
  const all = slot ? slot.querySelectorAll(".os-art") : [];
  return [...all].map((el) => /veil|lit|pic|bg/.exec(el.className)?.[0] ?? "?");
};

test("under a hero's picture is the ground alone, also when the picture does not load", async () => {
  for (const shot of ["8".repeat(64), "bad" + "8".repeat(61)]) {
    const drawn = await new Promise((done) => art.requestArt(entry("ground"), "hero", shot, done));
    assert.deepEqual([drawn.width, drawn.height], [16, 9], shot.slice(0, 4));
  }
});

test("a hero from an icon shows whole: never its colour without the veil over its edge", async () => {
  globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 1);
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  setIconSources({ ...SOURCES, w1: "http://x/w1.png" });
  try {
    await new Promise((r) => setTimeout(r, 700)); // (the remote at rest)
    // drawn ahead, as Home does for its shelf: the colour and the icon, not the veil
    await asked(entry("w1"), "hero");
    await asked(entry("w1"), "lit");
    // (a veil is drawn once the key that moved to its app has rested)
    doc.dispatch("keydown", { keyCode: 39 });
    art.setBackdrop(entry("w1"), "hero");
    preact.render(h(art.Backdrop, null), root);
    const seen = new Set();
    await until(() => {
      seen.add(heroParts(root).join());
      return heroParts(root).length === 3;
    }, "the hero");
    assert.deepEqual([...seen], ["", "bg,veil,lit"]);
  } finally {
    preact.render(null, root);
    setIconSources(SOURCES);
  }
});

test("a slot taken by another app shows nothing of the app before", async () => {
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  const icons = { x1: "http://x/x1.png", x2: "http://x/x2.png", x3: "http://x/stuck-x3.png" };
  setIconSources({ ...SOURCES, ...icons });
  try {
    preact.render(h(art.Backdrop, null), root);
    for (const id of ["x1", "x2"]) {
      art.setBackdrop(entry(id), "hero");
      await until(() => heroParts(root).length === 3, id);
    }
    // the third goes where the first was; its icon is not in yet
    art.setBackdrop(entry("x3"), "hero");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(heroParts(root), []);
    unstick();
    await until(() => heroParts(root).length === 3, "the third");
    // an app whose icon is still on its way has the ground, not a letter that becomes the icon
    setIconSources(SOURCES, ["x4"]);
    art.setBackdrop(entry("x4"), "hero");
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(heroParts(root), []);
    setIconSources({ ...SOURCES, x4: "http://x/x4.png" });
    preact.render(h(art.Backdrop, null), root);
    await until(() => heroParts(root).length === 3, "the icon's hero");
  } finally {
    unstick();
    preact.render(null, root);
    setIconSources(SOURCES);
  }
});

test("a veil has no step where the bright part of a picture ends under the words", async () => {
  // a picture white up to a column under the words, black after it
  const create = doc.createElement;
  let drawn = null;
  doc.createElement = function (name) {
    const el = create.call(doc, name);
    if (name === "canvas") {
      const context = el.getContext;
      el.getContext = () => {
        const c = context();
        c.getImageData = (x, y, w, hh) => {
          const data = new Uint8ClampedArray(w * hh * 4);
          for (let i = 0; i < w * hh; i += 1) data.fill(i % w < 170 ? 255 : 0, i * 4, i * 4 + 4);
          return { data };
        };
        c.createImageData = (w, hh) => ({ data: new Uint8ClampedArray(w * hh * 4), width: w });
        c.putImageData = (d) => {
          drawn = d;
        };
        return c;
      };
    }
    return el;
  };
  try {
    await asked(entry("a"), "veil", "step");
  } finally {
    doc.createElement = create;
  }
  // the veil's alpha along a row under the words, from the words' side
  const row = Array.from(
    { length: drawn.width },
    (_, x) => drawn.data[(200 * drawn.width + x) * 4 + 3]
  );
  const steps = row.slice(1).map((a, i) => Math.abs(a - row[i]));
  // (a dithered level each way, and the steepest of a ramp over 15 % of the frame)
  assert.ok(Math.max(...steps) <= 5, "the largest step: " + String(Math.max(...steps)));
  assert.ok(row[160] > 200 && row[row.length - 1] < 5, "dark under the words, clear at the end");
});

test("a hero's icon on a dark ground of its own stands without it, a bright one stays whole", async () => {
  // an icon: a white square in the middle of `ground`
  const litOf = async (id, ground) => {
    const create = doc.createElement;
    let drawn = null;
    doc.createElement = function (name) {
      const el = create.call(doc, name);
      if (name === "canvas") {
        const context = el.getContext;
        el.getContext = () => {
          const c = context();
          c.getImageData = (x, y, w, hh) => {
            const data = new Uint8ClampedArray(w * hh * 4).fill(255);
            const mid = (v) => v > w * 0.25 && v < w * 0.75;
            for (let i = 0; i < w * hh; i += 1)
              if (!mid(i % w) || !mid(Math.floor(i / w))) data.set(ground, i * 4);
            return { data };
          };
          c.putImageData = (d) => {
            drawn = d;
          };
          return c;
        };
      }
      return el;
    };
    setIconSources({ ...SOURCES, [id]: "http://x/" + id + ".png" });
    try {
      await asked(entry(id), "lit");
    } finally {
      doc.createElement = create;
      setIconSources(SOURCES);
    }
    return drawn && [drawn.data[3], drawn.data[(170 * 340 + 170) * 4 + 3]];
  };
  assert.deepEqual(
    await litOf("dark", [10, 12, 30]),
    [0, 255],
    "the corner gone, the drawing there"
  );
  assert.equal(await litOf("bright", [60, 200, 250]), null, "nothing cut out");
});

test("the veils of heroes that need the same one are drawn and encoded once", async () => {
  setIconSources({ ...SOURCES, v1: "http://x/v1.png", v2: "http://x/v2.png" });
  try {
    assert.equal(await asked(entry("v2"), "veil"), await asked(entry("v1"), "veil"));
  } finally {
    setIconSources(SOURCES);
  }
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
