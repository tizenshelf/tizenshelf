import assert from "node:assert/strict";
import test from "node:test";
import { until } from "./page-fake.mjs";
import { createFocus } from "../build/page/focus.js";
import { followFocus, scrollFirst } from "../build/page/scroll.js";

// A scroll area as the page builds it: a 400 px viewport over 1000 px of content, a hint row next
// to it, and items inside (at 20, 500, 700 and 900 px of the content). Only what scroll.js reads.
function area(page = false) {
  const attrs = { "data-scroll": "1", "data-off": "0", "data-page": page ? "1" : null };
  const hint = { style: {} };
  const content = {
    offsetHeight: 1000,
    style: {},
    getBoundingClientRect: () => ({ top: 100 - Number(attrs["data-off"]) })
  };
  const v = {
    clientHeight: 400,
    offsetHeight: 400,
    firstElementChild: content,
    nextSibling: hint,
    getAttribute: (name) => attrs[name] ?? null,
    matches: (selector) => selector === '[data-page="1"]' && attrs["data-page"] === "1",
    setAttribute: (name, value) => {
      attrs[name] = value;
    },
    getBoundingClientRect: () => ({ top: 100, height: 400 }),
    closest: (selector) => (selector === '[data-held="1"]' && !attrs["data-held"] ? null : v),
    querySelector: () => null,
    contains: (el) => el.inside === true
  };
  const item = (top) => ({
    inside: true,
    offsetHeight: 60,
    closest: () => v,
    querySelector: () => null,
    getBoundingClientRect: () => ({ top: 100 + top - Number(attrs["data-off"]) })
  });
  return {
    v,
    hint,
    content,
    attrs,
    items: {
      "f-a": item(20),
      "f-b": item(900),
      "f-b2": item(700),
      "f-c": item(560),
      "f-d": item(480)
    }
  };
}

test("Up and Down scroll an area before focus leaves it, and focus brings an item into view", () => {
  const a = area();
  globalThis.document = { getElementById: (id) => a.items[id] ?? null };
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  try {
    const f = createFocus();
    f.register("a", { x: 0, y: 20, w: 100, h: 60 }, { initial: true });
    f.register("out", { x: 300, y: 0, w: 100, h: 60 });
    // nothing inside lies below: Down scrolls by most of the viewport, the hint shows
    assert.equal(scrollFirst(f, "down"), true);
    assert.equal(a.attrs["data-off"], "280");
    assert.equal(a.content.style.transform, "translateY(-280px)");
    assert.equal(a.hint.style.visibility, "visible");
    // at the end (600 px of room) the hint hides and Down is left to the focus engine
    assert.equal(scrollFirst(f, "down"), true);
    assert.equal(a.attrs["data-off"], "560");
    assert.equal(scrollFirst(f, "down"), true);
    assert.equal(a.attrs["data-off"], "600");
    assert.equal(a.hint.style.visibility, "hidden");
    assert.equal(scrollFirst(f, "down"), false);
    // sideways keys never scroll
    assert.equal(scrollFirst(f, "right"), false);
    // back up to the top, then Up moves focus
    assert.equal(scrollFirst(f, "up"), true);
    assert.equal(scrollFirst(f, "up"), true);
    assert.equal(scrollFirst(f, "up"), true);
    assert.equal(a.attrs["data-off"], "0");
    assert.equal(scrollFirst(f, "up"), false);
    // an item inside lies below: the key moves focus there, and the area follows it into view
    f.register("b2", { x: 0, y: 700, w: 100, h: 60 });
    f.register("c", { x: 200, y: 560, w: 100, h: 60 });
    assert.equal(scrollFirst(f, "down"), false);
    const stop = followFocus(f);
    f.set("b2");
    // from below, an item stops 72 px above the edge: clear of the fold's 64 px fade
    assert.equal(a.attrs["data-off"], String(700 + 60 + 72 - 400));
    // an item already in view, clear of the fades, leaves the area where it is
    f.set("c");
    assert.equal(a.attrs["data-off"], String(700 + 60 + 72 - 400));
    // one in the top fade of a scrolled area comes down 72 px under its edge
    f.register("d", { x: 200, y: 480, w: 100, h: 60 });
    f.set("d");
    assert.equal(a.attrs["data-off"], String(480 - 72));
    f.set("a");
    assert.equal(a.attrs["data-off"], "0");
    stop();
    // with nothing focused there is nothing to scroll
    assert.equal(scrollFirst(createFocus(), "down"), false);
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("an item taller than its area is read to its end before the focus goes on", () => {
  const a = area();
  a.items["f-a"].offsetHeight = 700;
  globalThis.document = { getElementById: (id) => a.items[id] ?? null };
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  try {
    const f = createFocus();
    f.register("a", { x: 0, y: 20, w: 100, h: 700 }, { initial: true });
    f.register("b", { x: 0, y: 900, w: 100, h: 60 });
    assert.equal(scrollFirst(f, "down"), true);
    assert.equal(scrollFirst(f, "down"), true);
    assert.equal(a.attrs["data-off"], "560");
    assert.equal(scrollFirst(f, "down"), false, "its end was seen: on to the next");
    assert.equal(scrollFirst(f, "up"), true);
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("the last item of an area with room around its content ends it: no hint, no fade over it", () => {
  const a = area();
  const PAD = 40;
  a.attrs["data-bleed"] = String(PAD);
  globalThis.document = { getElementById: (id) => a.items[id] ?? null };
  globalThis.getComputedStyle = () => ({ paddingTop: PAD + "px", paddingBottom: PAD + "px" });
  a.content.getBoundingClientRect = () => ({ top: 100 + PAD - Number(a.attrs["data-off"]) });
  a.items["f-b"].getBoundingClientRect = () => ({
    top: 100 + PAD + 939 - Number(a.attrs["data-off"])
  });
  try {
    const f = createFocus();
    f.register("a", { x: 0, y: 20, w: 100, h: 60 }, { initial: true });
    f.register("b", { x: 0, y: 939, w: 100, h: 60 });
    const stop = followFocus(f);
    f.set("b");
    assert.equal(a.attrs["data-off"], String(1000 + 2 * PAD - 400));
    assert.equal(a.hint.style.visibility, "hidden");
    assert.equal(a.attrs["data-end"], "1", "the fade is off");
    f.set("a");
    assert.equal(a.attrs["data-end"], "0");
    stop();
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("a whole-page area takes the top bar with it, and an item in its first screenful brings it back to the top", () => {
  const a = area(true);
  const bar = { className: "os-bar" };
  globalThis.document = { getElementById: (id) => (id === "os-bar" ? bar : (a.items[id] ?? null)) };
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  try {
    const f = createFocus();
    f.register("a", { x: 0, y: 20, w: 100, h: 60 }, { initial: true });
    f.register("b", { x: 0, y: 900, w: 100, h: 60 });
    const stop = followFocus(f);
    f.set("b");
    assert.equal(bar.className, "os-bar hide");
    // "a" is in the first screenful: not just into view, the page goes back to its top
    a.items["f-a"].getBoundingClientRect = () => ({ top: 100 + 290 - Number(a.attrs["data-off"]) });
    f.set("a");
    assert.equal(a.attrs["data-off"], "0");
    assert.equal(bar.className, "os-bar");
    // it fades out under the next screen: the bar is that screen's
    a.attrs["data-held"] = "1";
    f.set("b");
    assert.equal(bar.className, "os-bar");
    stop();
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("a ScrollArea turns long when rows arrive later, and a focused box holding one scrolls it", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const preact = require("preact");
  const { fakeDocument } = await import("./page-fake.mjs");
  const { ScrollArea } = require("../build/page/scroll.js");
  let tall = 300; // the content's height, rows included
  const doc = fakeDocument((el) => {
    // className reflects the class attribute, as in a browser
    Object.defineProperty(el, "className", {
      get: () => el.attributes.class ?? "",
      set: (value) => {
        el.setAttribute("class", value);
      }
    });
    Object.defineProperty(el, "offsetHeight", {
      get: () => (el.attributes.class === "os-sa-c" ? tall : 0)
    });
    // the viewport is as tall as its max-height allows
    Object.defineProperty(el, "clientHeight", { get: () => parseFloat(el.style.maxHeight) || 0 });
  });
  const watched = [];
  globalThis.MutationObserver = class {
    constructor(fn) {
      this.fn = fn;
      watched.push(this);
    }
    observe(target) {
      this.target = target;
    }
    disconnect() {
      this.off = true;
    }
  };
  globalThis.document = doc;
  globalThis.getComputedStyle = () => ({ paddingTop: "0", paddingBottom: "0" });
  try {
    const box = doc.body.appendChild(doc.createElement("div"));
    box.setAttribute("id", "f-holder");
    preact.render(preact.h(ScrollArea, { max: 500, bleed: 10 }, preact.h("p", null, "rows")), box);
    await until(() => watched.length > 0, "the area measures itself"); // effects run a frame later
    const area = box.firstChild;
    const v = area.firstChild;
    assert.equal(area.className, "os-sa");
    assert.deepEqual(
      [v.style.margin, v.style.padding, v.style.maxHeight],
      ["-10px -10px -10px", "10px", "520px"]
    );
    tall = 900;
    let measured = 0;
    globalThis.requestAnimationFrame = (f) => setTimeout(() => ((measured += 1), f()), 1);
    globalThis.cancelAnimationFrame = clearTimeout;
    watched[0].fn(); // rows arrived: measured again, once for both
    watched[0].fn();
    await until(() => area.className === "os-sa long", "the area measures itself again");
    assert.equal(measured, 1);
    assert.deepEqual(
      [v.style.margin, v.style.padding, v.style.maxHeight],
      ["-10px -10px 0", "10px", "466px"]
    );
    assert.equal(
      area.childNodes[1].style.visibility,
      "visible",
      "the hint shows while there is more below"
    );
    // the focused box holds the area (the app page's access list): Down scrolls it
    const f = createFocus();
    f.register("holder", { x: 0, y: 0, w: 100, h: 100 });
    assert.equal(scrollFirst(f, "down"), true);
    assert.equal(v.getAttribute("data-off"), String(Math.round(466 * 0.7)));
    preact.render(null, box);
    assert.equal(watched[0].off, true, "an unmounted area stops watching");
  } finally {
    delete globalThis.MutationObserver;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("a page that goes away does not follow the focus: the bar and the picture stay", async (t) => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { h, render } = require("preact");
  const { fakeDocument } = await import("./page-fake.mjs");
  const { ScrollArea } = require("../build/page/scroll.js");
  const { Focusable, registerDrawn } = require("../build/page/focusable.js");
  const { focus } = require("../build/page/focus.js");
  const topOf = { "f-first": 100, "f-last": 900 };
  const doc = fakeDocument((el) => {
    const id = () => el.attributes.id ?? "";
    const height = () => (el.attributes.class === "os-sa-c" ? 1000 : 60);
    Object.defineProperty(el, "offsetHeight", { get: height });
    Object.defineProperty(el, "offsetTop", { get: () => topOf[id()] ?? 0 });
    Object.defineProperty(el, "clientHeight", { get: () => 400 });
    el.getBoundingClientRect = () => ({ top: topOf[id()] ?? 0, height: 60 });
  });
  const env = { document: doc, getComputedStyle: () => ({}) };
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, env);
  const bar = doc.body.appendChild(doc.createElement("div"));
  bar.setAttribute("id", "os-bar");
  const root = doc.body.appendChild(doc.createElement("div"));
  const stop = followFocus(focus);
  t.after(() => {
    stop();
    render(null, root);
    focus.clear();
    Object.assign(globalThis, before);
  });
  const item = (id) => h(Focusable, { id, class: "" });
  render(h(ScrollArea, { max: 400, page: true }, item("first"), item("last")), root);
  registerDrawn();
  focus.set("last");
  assert.equal(bar.className, "os-bar hide", "on the page it follows");
  focus.set("first");
  assert.equal(bar.className, "os-bar");
  // a question takes the page's place: its first item goes, and the focus is on the last for a moment
  render(null, root);
  assert.equal(bar.className, "os-bar");
});

test("a focused item's label that does not fit pans in a loop, and stops when focus leaves", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const preact = require("preact");
  const { fakeDocument } = await import("./page-fake.mjs");
  const { Focusable } = require("../build/page/focusable.js");
  const { focus } = require("../build/page/focus.js");
  const pans = [];
  let direction = "ltr";
  const doc = fakeDocument((el) => {
    // className reflects the class attribute, as in a browser
    Object.defineProperty(el, "className", {
      get: () => el.attributes.class ?? "",
      set: (value) => {
        el.setAttribute("class", value);
      }
    });
    Object.defineProperty(el, "scrollWidth", { value: 400 });
    Object.defineProperty(el, "clientWidth", { value: el.localName === "span" ? 100 : 400 });
    // The text is 300 px wide, drawn at the focus lift's scale of 1.1; the copy starts 25 px
    // (a quarter of the 100 px box) after it, or before it from right to left.
    el.offsetWidth = 625;
    el.getBoundingClientRect = () => {
      if (!el.copy) return { left: 0, right: 687.5, width: 687.5 };
      return direction === "rtl"
        ? { left: 0, right: 330, width: 330 }
        : { left: 357.5, right: 687.5, width: 330 };
    };
    el.cloneNode = () => Object.assign(doc.createElement("span"), { copy: true });
    el.animate = (frames, timing) => {
      const pan = { frames, timing, currentTime: null, cancelled: false };
      pan.cancel = () => (pan.cancelled = true);
      pans.push(pan);
      return pan;
    };
  });
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = [];
  globalThis.document = doc;
  globalThis.getComputedStyle = () => ({ direction });
  let reduced = false;
  globalThis.window = { matchMedia: () => ({ matches: reduced }) };
  try {
    const box = doc.body.appendChild(doc.createElement("div"));
    const label = (id, text) =>
      preact.h(
        Focusable,
        { id, class: "os-btn" },
        preact.h("span", { class: "os-mq" }, preact.h("span", null, text)),
        preact.h("span", { class: "os-mq" }) // empty: nothing to move
      );
    preact.render(
      preact.h("div", null, label("long", "A very long name"), label("other", "x")),
      box
    );
    await until(() => focus.set("long"), "the long label is on screen");
    // the marquee's own waits (a second and more) are taken over; preact's run for real
    globalThis.setTimeout = (fn, ms) =>
      ms >= 1000 ? timers.push({ fn, ms }) : real.setTimeout(fn, ms);
    globalThis.clearTimeout = (id) =>
      typeof id === "number" && timers[id - 1] ? (timers[id - 1].fn = null) : real.clearTimeout(id);
    const mq = box.querySelector(".os-mq");
    await until(() => mq.className === "os-mq run" && pans.length > 0, "the marquee starts");
    const track = mq.firstChild;
    const copy = track.childNodes.at(-1);
    assert.equal(copy.copy, true);
    assert.equal(copy.attributes["aria-hidden"], "true");
    assert.equal(copy.style["margin-left"], "25px");
    // 325 px to where the copy starts, at 100 px a second, plus the rest and the ramps
    const [pan] = pans;
    assert.deepEqual(pan.timing, { duration: 4650, iterations: Infinity });
    assert.deepEqual(
      pan.frames.map((f) => [f.transform, f.offset && +f.offset.toFixed(3), f.easing]),
      [
        ["translateX(0px)", undefined, undefined],
        ["translateX(0px)", 0.215, "cubic-bezier(.33,0,.67,.33)"],
        ["translateX(-20px)", 0.301, undefined],
        ["translateX(-305px)", 0.914, "cubic-bezier(.33,.67,.67,1)"],
        ["translateX(-325px)", undefined, undefined]
      ]
    );
    // at rest the end edge fades the letters; the start edge too while the text moves
    assert.equal(mq.style["-webkit-mask-image"], "linear-gradient(to left,transparent,#000 32%)");
    assert.equal(timers[0].ms, 1000);
    pan.currentTime = 4650 + 1200;
    timers[0].fn();
    assert.equal(
      mq.style["-webkit-mask-image"],
      "linear-gradient(to left,transparent,#000 32%,#000 68%,transparent)"
    );
    assert.equal(timers[1].ms, 4650 - 1200, "until the next rest");
    focus.set("other");
    await until(() => mq.className === "os-mq", "the marquee stops");
    assert.equal(timers[1].fn, null, "the pending fade is cancelled");
    assert.equal(pan.cancelled, true);
    assert.equal(track.childNodes.includes(copy), false, "the copy is gone");
    assert.equal(mq.style["-webkit-mask-image"], "");
    // right to left: the label moves the other way, the copy comes from the left
    direction = "rtl";
    focus.set("long");
    await until(() => mq.className === "os-mq run", "the marquee starts again");
    assert.equal(pans.at(-1).frames.at(-1).transform, "translateX(325px)");
    assert.equal(track.childNodes.at(-1).style["margin-right"], "25px");
    assert.equal(mq.style["-webkit-mask-image"], "linear-gradient(to right,transparent,#000 32%)");
    // reduced motion: the label stays cut short, with its ellipsis
    reduced = true;
    focus.set("other");
    await until(() => mq.className === "os-mq", "the marquee stops");
    const started = pans.length;
    focus.set("long");
    await new Promise((done) => real.setTimeout(done, 50));
    assert.equal(mq.className, "os-mq");
    assert.equal(pans.length, started);
    preact.render(null, box);
  } finally {
    Object.assign(globalThis, real);
    delete globalThis.document;
    delete globalThis.getComputedStyle;
    delete globalThis.window;
  }
});
