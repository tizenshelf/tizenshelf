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
    closest: () => v,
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
    // "a" is 20 px down: not just into view, the page goes back to its top
    a.items["f-a"].getBoundingClientRect = () => ({ top: 100 + 300 - Number(a.attrs["data-off"]) });
    f.set("a");
    assert.equal(a.attrs["data-off"], "0");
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
    watched[0].fn(); // rows arrived: measured again
    assert.equal(area.className, "os-sa long");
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
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("a focused item's label that does not fit scrolls to its end and back, and stops when focus leaves", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const preact = require("preact");
  const { fakeDocument } = await import("./page-fake.mjs");
  const { Focusable } = require("../build/page/focusable.js");
  const { focus } = require("../build/page/focus.js");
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
  });
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = [];
  let direction = "ltr";
  globalThis.document = doc;
  globalThis.getComputedStyle = () => ({ direction });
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
    // the marquee's own waits (900 ms and more) are taken over; preact's run for real
    globalThis.setTimeout = (fn, ms) =>
      ms >= 900 ? timers.push({ fn, ms }) : real.setTimeout(fn, ms);
    globalThis.clearTimeout = (id) =>
      typeof id === "number" && timers[id - 1] ? (timers[id - 1].fn = null) : real.clearTimeout(id);
    const mq = box.querySelector(".os-mq");
    await until(() => mq.className === "os-mq run" && timers.length > 0, "the marquee starts");
    assert.equal(timers[0].ms, 900);
    timers[0].fn();
    // 300 px of overflow at 60 px a second, to the left
    assert.equal(mq.firstChild.style.transform, "translateX(-300px)");
    assert.equal(mq.firstChild.style.transition, "transform 5000ms linear");
    timers[1].fn();
    assert.equal(mq.firstChild.style.transform, "", "back at the start, then again");
    assert.equal(timers[2].ms, 1500);
    focus.set("other");
    await until(() => mq.className === "os-mq", "the marquee stops");
    assert.equal(timers[2].fn, null, "the pending move is cancelled");
    // right to left: the label moves the other way
    direction = "rtl";
    const waits = timers.length;
    focus.set("long");
    await until(() => timers.length > waits, "the marquee starts again");
    timers.at(-1).fn();
    assert.equal(mq.firstChild.style.transform, "translateX(300px)");
    preact.render(null, box);
  } finally {
    Object.assign(globalThis, real);
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});
