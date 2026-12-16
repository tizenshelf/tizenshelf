// SPDX-License-Identifier: GPL-3.0-only
// The TV's accessibility settings against a stub document and a stub webapis.tvinfo: Voice Guide
// gives the focused item DOM focus only while it is on, and high contrast switches the page's
// colours to their high-contrast twins.
import assert from "node:assert/strict";
import test from "node:test";

const html = { className: "" };
const items = {};
const item = (id, parent) => {
  const el = {
    id: id,
    parentElement: parent,
    focused: 0,
    focus() {
      this.focused += 1;
      globalThis.document.activeElement = this;
      // the browser brings a focused element into view in the parents that clip it
      parent.scrollLeft = 300;
    }
  };
  items["f-" + id] = el;
  return el;
};
const clip = { parentElement: null, scrollLeft: 0, scrollTop: 0 };
globalThis.document = {
  documentElement: html,
  getElementById: (id) => items[id] ?? null,
  head: { appendChild: () => undefined }
};
globalThis.window = { matchMedia: () => ({ matches: false }) };
let voice = 0;
let contrast = 0;
const told = [];
globalThis.window.webapis = {
  tvinfo: {
    TvInfoMenuKey: {
      VOICE_GUIDE_KEY: "VOICE_GUIDE_KEY",
      ACCESSIBILITY_HIGH_CONTRAST: "ACCESSIBILITY_HIGH_CONTRAST"
    },
    getMenuValue: (key) => (key === "VOICE_GUIDE_KEY" ? voice : contrast),
    addCaptionChangeListener: (key, listener) => told.push(listener)
  }
};

const { focus } = await import("../build/page/focus.js");
const { watchTvSettings } = await import("../build/page/tv-settings.js");
const { addCss, pageCss } = await import("../build/page/css.js");
const { ev } = await import("../build/page/tokens.js");
// a screen's rule, and one written by hand for high contrast
addCss(".t-hint{color:" + ev.muted + "}html.os-hc .t-hint{color:#ffbd6b}");

const rect = { x: 0, y: 0, w: 10, h: 10 };
const a = item("a", clip);
const b = item("b", clip);
focus.register("a", rect, { initial: true });
focus.register("b", { ...rect, x: 20 }, {});
watchTvSettings();
const changed = () => told.forEach((listener) => listener());

test("Voice Guide off: the focus stays a class, no element takes DOM focus", () => {
  focus.set("b");
  focus.set("a");
  assert.deepEqual([a.focused, b.focused], [0, 0]);
});

test("Voice Guide on: the focused item takes DOM focus at once and at each move", () => {
  voice = 1;
  changed();
  assert.equal(a.focused, 1);
  assert.equal(a.tabIndex, -1);
  focus.set("b");
  assert.equal(b.focused, 1);
  // its parent scrolled by focus() is put back: the page places items by transforms
  assert.equal(clip.scrollLeft, 0);
  voice = 0;
  changed();
  focus.set("a");
  assert.equal(a.focused, 1);
});

test("high contrast on: html takes os-hc; off again: it drops it", () => {
  assert.equal(html.className, "");
  contrast = 1;
  changed();
  assert.equal(html.className, " os-hc");
  contrast = 0;
  changed();
  assert.equal(html.className, "");
});

test("each colour rule has its high-contrast twin, in the same cascade", () => {
  const css = pageCss();
  // muted words turn white; a button's fill turns opaque, and focused, it stays the white plate
  assert.match(css, /html\.os-hc \.os-label\{color:#fff\}/);
  assert.match(css, /html\.os-hc \.os-btn:after\{background:#3a3937\}/);
  assert.match(css, /html\.os-hc \.os-btn\.f:after\{background:#f5f5f7\}/);
  // the ring is one solid white edge, with no gap of the ground in it
  assert.match(
    css,
    /html\.os-hc \.os-row\.f \.os-appicon[^{]*\{[^}]*box-shadow:0 0 0 8px #fff!important/
  );
  assert.doesNotMatch(css, /html\.os-hc[^{]*\{[^}]*#0d0c0b,0 0 0 8px #fff/);
  // a rule written by hand for high contrast wins over the twin of its rule
  const hint = css
    .split("}")
    .filter((rule) =>
      rule.slice(0, rule.indexOf("{")).trim().split(",").includes("html.os-hc .t-hint")
    );
  assert.deepEqual(
    hint.map((rule) => rule.slice(rule.indexOf("{") + 1)),
    ["color:#fff", "color:#ffbd6b"]
  );
  // a right-to-left rule keeps its attribute on html
  assert.doesNotMatch(css, /html\.os-hc \[dir=rtl\]/);
});
