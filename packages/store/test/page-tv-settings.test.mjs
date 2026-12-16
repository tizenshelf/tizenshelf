// SPDX-License-Identifier: GPL-3.0-only
// The TV's accessibility settings against a stub document and a stub webapis.tvinfo: Voice Guide
// gives the focused item DOM focus only while it is on.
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
let moving = 0;
const told = [];
globalThis.window.webapis = {
  tvinfo: {
    TvInfoMenuKey: {
      VOICE_GUIDE_KEY: "VOICE_GUIDE_KEY",
      MOVING_TEXT_AND_IMAGE: "MOVING_TEXT_AND_IMAGE"
    },
    getMenuValue: (key) => (key === "VOICE_GUIDE_KEY" ? voice : moving),
    addCaptionChangeListener: (key, listener) => told.push(listener)
  }
};

const { focus } = await import("../build/page/focus.js");
const { watchTvSettings } = await import("../build/page/tv-settings.js");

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
