import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createFocus } from "../build/page/focus.js";
import { handleKey, installKeys, keyAction } from "../build/page/keys.js";
import { backToBar, createRouter, registerScreen } from "../build/page/router.js";

const require = createRequire(import.meta.url);
const { h } = require("preact");

const rect = (x, y, w = 100, h = 100) => ({ x, y, w, h });

test("focus moves by overlap first, remembers rows, recovers from a lost item", () => {
  const f = createFocus();
  f.register("a1", rect(0, 0), { group: "a", initial: true });
  f.register("a2", rect(200, 0), { group: "a" });
  f.register("a3", rect(400, 0), { group: "a" });
  f.register("b1", rect(0, 200), { group: "b" });
  f.register("b2", rect(200, 200), { group: "b" });
  assert.equal(f.current(), "a1");
  assert.equal(f.move("right"), "a2");
  assert.equal(f.move("down"), "b2");
  assert.equal(f.move("up"), "a2");
  f.move("right"); // a3
  f.move("down"); // nothing under a3 overlaps: nearest by distance is b2
  assert.equal(f.current(), "b2");
  assert.equal(f.move("left"), "b1");
  assert.equal(f.move("left"), null);
  assert.equal(f.current(), "b1");
  // row memory: leave row b from b1, come back to row a lands on a3 (remembered)
  f.set("a1");
  f.move("down");
  assert.equal(f.current(), "b1");
  f.set("b2");
  f.set("a3");
  assert.equal(f.move("down"), "b2");
  // lost focus: b2 disappears, focus lands on its row neighbour
  f.unregister("b2");
  assert.equal(f.current(), "b1");
  f.unregister("b1");
  assert.ok(["a1", "a2", "a3"].includes(f.current()));
  f.clear();
  assert.equal(f.current(), null);
  assert.equal(f.move("down"), null);
});

test("a lost item gives the focus to the bar last, and then to the tab that is open", () => {
  const f = createFocus();
  f.register("rail-home", rect(700, 50), { group: "rail" });
  f.register("rail-my-apps", rect(900, 50), { group: "rail", remembered: true });
  f.register("card", rect(700, 200), { group: "row" });
  f.register("key", rect(700, 900), { group: "keys" });
  f.set("card");
  f.unregister("card");
  assert.equal(f.current(), "key");
  f.unregister("key");
  assert.equal(f.current(), "rail-my-apps");
});

test("Up and Down between card rows keep the column, not the row's remembered card", () => {
  const f = createFocus();
  for (let i = 0; i < 3; i += 1) {
    f.register("shelf" + i, rect(i * 200, 0), { group: "shelf", column: true });
    f.register("all" + i, rect(i * 200, 200), { group: "all", column: true });
  }
  f.set("shelf0");
  f.move("down");
  f.move("right");
  assert.equal(f.move("right"), "all2");
  assert.equal(f.move("up"), "shelf2");
  f.move("left");
  assert.equal(f.move("down"), "all1");
});

test("a rect update does not steal focus; initial wins on first registration", () => {
  const f = createFocus();
  f.register("rail", rect(0, 0));
  assert.equal(f.current(), "rail");
  f.register("main", rect(300, 0), { initial: true });
  assert.equal(f.current(), "main");
  f.set("rail");
  f.register("main", rect(310, 0), { initial: true });
  assert.equal(f.current(), "rail");
});

test("keys: arrows move, Enter selects, Back goes up and exits on Home", () => {
  const f = createFocus();
  let picked = 0;
  f.register("a", rect(0, 0), { onSelect: () => picked++ });
  f.register("b", rect(200, 0));
  registerScreen({ name: "home", render: () => h("div") });
  registerScreen({ name: "settings", parent: "home", render: () => h("div") });
  const router = createRouter("home");
  let exited = 0;
  const deps = { focus: f, router, exit: () => exited++ };
  assert.equal(handleKey(39, deps), true);
  assert.equal(f.current(), "b");
  handleKey(37, deps);
  handleKey(13, deps);
  assert.equal(picked, 1);
  router.go("settings");
  handleKey(10009, deps);
  assert.equal(router.current().name, "home");
  assert.equal(exited, 0);
  handleKey(27, deps);
  assert.equal(exited, 1);
  router.push("settings");
  let overlayOpen = true;
  router.pushBack(() => (overlayOpen ? ((overlayOpen = false), true) : false));
  handleKey(10009, deps);
  assert.equal(router.current().name, "settings");
  handleKey(10009, deps);
  assert.equal(router.current().name, "home");
  assert.equal(handleKey(65, deps), false);
  assert.equal(handleKey(415, deps), true); // media key swallowed
  // a scroll region that uses an arrow keeps focus where it is
  const asked = [];
  const scrolling = { ...deps, scroll: (dir) => (asked.push(dir), dir === "right") };
  assert.equal(f.current(), "a");
  handleKey(39, scrolling);
  assert.equal(f.current(), "a");
  handleKey(39, { ...scrolling, scroll: () => false });
  assert.equal(f.current(), "b");
  assert.deepEqual(asked, ["right"]);
});

test("an app's page lights the tab it was opened from", () => {
  for (const name of ["home", "my-apps", "search"])
    registerScreen({ name, parent: "home", rail: name, render: () => h("div") });
  registerScreen({ name: "app", parent: "home", render: () => h("div") });
  const router = createRouter("home");
  const lit = (...names) => {
    router.go(names[0]);
    names.slice(1).forEach((name) => router.push(name));
    return router.tab();
  };
  assert.equal(lit("home", "app"), "home");
  assert.equal(lit("my-apps", "app"), "my-apps");
  assert.equal(lit("search", "app"), "search");
  // Home's button to My apps keeps Home under it
  assert.equal(lit("home", "my-apps", "app"), "my-apps");
  assert.equal(lit("app"), "home", "opened by itself");
});

test("Back from a screen's content goes up to its tab in the bar, then on as before", () => {
  registerScreen({ name: "home", rail: "home", render: () => h("div") });
  registerScreen({ name: "my-apps", parent: "home", rail: "my-apps", render: () => h("div") });
  registerScreen({ name: "search", parent: "home", rail: "search", render: () => h("div") });
  registerScreen({ name: "app", parent: "home", render: () => h("div") });
  const f = createFocus();
  for (const tab of ["home", "my-apps", "search"]) f.register("rail-" + tab, rect(0, 0));
  f.register("home-all-a", rect(0, 600));
  const router = createRouter("home");
  backToBar(router, f);
  let exited = 0;
  const deps = { focus: f, router, exit: () => exited++ };
  const back = () => handleKey(10009, deps);
  // Home: a card in All apps, then the bar, then the app is left
  f.set("home-all-a");
  back();
  assert.equal(f.current(), "rail-home");
  assert.equal(exited, 0);
  back();
  assert.equal(exited, 1);
  // My apps: a row, then its tab, then Home
  router.go("my-apps");
  f.register("row-x", rect(0, 400));
  f.set("row-x");
  back();
  assert.equal(f.current(), "rail-my-apps");
  assert.equal(router.current().name, "my-apps");
  back();
  assert.equal(router.current().name, "home");
  // search results: the screen's own handler first (back to the keyboard), then the tab
  router.go("search");
  f.register("kb-a", rect(0, 300));
  f.register("hit-x", rect(600, 300));
  const off = router.pushBack(() => {
    if (f.current().startsWith("kb-") || f.current().startsWith("rail-")) return false;
    f.set("kb-a");
    return true;
  });
  f.set("hit-x");
  back();
  assert.equal(f.current(), "kb-a");
  back();
  assert.equal(f.current(), "rail-search");
  back();
  assert.equal(router.current().name, "home");
  off();
  // a screen opened from another one: Back goes back to it, not to the bar
  router.push("app", { id: "a" });
  f.set("home-all-a");
  back();
  assert.equal(router.current().name, "home");
  assert.equal(f.current(), "home-all-a");
  assert.equal(exited, 1);
});

test("peek tells where a move would land without moving", () => {
  const f = createFocus();
  assert.equal(f.peek("down"), null);
  f.register("a1", rect(0, 0), { group: "a", initial: true });
  f.register("b1", rect(0, 200), { group: "b" });
  f.register("b2", rect(200, 200), { group: "b" });
  f.set("b2");
  f.set("a1");
  assert.equal(f.peek("down"), "b2"); // the row's remembered item, as move() would
  assert.equal(f.current(), "a1");
  assert.equal(f.peek("up"), null);
  assert.equal(f.move("down"), "b2");
});

test("entering a group lands on its remembered item until another of it has had focus", () => {
  const f = createFocus();
  f.register("go", rect(200, 100), { group: "acts", initial: true });
  f.register("rail-home", rect(0, 0), { group: "rail" });
  f.register("rail-search", rect(0, 100), { group: "rail", remembered: true });
  f.register("rail-apps", rect(0, 200), { group: "rail" });
  f.set("go");
  // the nearest rail item would be "rail-search" anyway: move the button so it is not
  f.register("go", rect(200, 200), { group: "acts", initial: true });
  assert.equal(f.move("left"), "rail-search");
  f.set("rail-apps");
  f.set("go");
  assert.equal(f.move("left"), "rail-apps");
});

test("up from a screen lands on its own tab, even when another tab took focus first", () => {
  const f = createFocus();
  // a new screen: the bar's first tab registers first and takes focus, as nothing has it yet
  f.register("rail-home", rect(100, 0), { group: "rail" });
  f.register("rail-search", rect(300, 0), { group: "rail", remembered: true });
  f.register("kb-0", rect(100, 200), { group: "kb", initial: true });
  assert.equal(f.current(), "kb-0");
  // the key under Home goes up to Search, the open screen's tab
  assert.equal(f.move("up"), "rail-search");
  // a tab the person chose is remembered from then on
  f.set("rail-home");
  f.set("kb-0");
  f.register("rail-search", rect(300, 0), { group: "rail", remembered: true });
  assert.equal(f.move("up"), "rail-home");
});

test("with nothing lined up that way, focus stays in its own group", () => {
  const f = createFocus();
  // a list on the left, a pane on the right whose next button is far to the right of this one
  f.register("li-a", { x: 0, y: 0, w: 400, h: 50 }, { group: "list" });
  f.register("li-z", { x: 0, y: 300, w: 400, h: 50 }, { group: "list" });
  f.register("btn", { x: 500, y: 200, w: 200, h: 70 }, { group: "pane", initial: true });
  f.register("far", { x: 1100, y: 380, w: 200, h: 70 }, { group: "pane" });
  assert.equal(f.move("down"), "far");
});

test("focus lost with nothing left waits for a key, which lands on the first item drawn", () => {
  const f = createFocus();
  f.register("only", rect(0, 0));
  f.unregister("only");
  assert.equal(f.current(), null);
  f.unregister("never-registered"); // nothing happens
  // the next screen's items do not grab focus on their own...
  f.register("second", rect(0, 200));
  f.register("first", rect(0, 0));
  assert.equal(f.current(), null);
  // ...the first key does, on the first of them to register
  assert.equal(f.move("up"), "second");
  assert.equal(f.select(), false); // no action on it
  f.clear();
  assert.equal(f.select(), false); // nothing focused
});

test("restore focuses a group's remembered item, else its first, else nothing", () => {
  const f = createFocus();
  f.register("list", rect(0, 0), { group: "list", initial: true });
  f.register("p1", rect(200, 0), { group: "pane" });
  f.register("p2", rect(200, 100), { group: "pane" });
  assert.equal(f.restore("pane"), "p1");
  f.set("p2");
  f.set("list");
  assert.equal(f.restore("pane"), "p2");
  assert.equal(f.restore("empty"), null);
  assert.equal(f.current(), "p2");
});

test("keys: every remote key has its action; the colour keys are not the store's", () => {
  assert.deepEqual(keyAction(38), { type: "move", dir: "up" });
  assert.deepEqual(keyAction(40), { type: "move", dir: "down" });
  assert.deepEqual([403, 404, 405, 406].map(keyAction), [null, null, null, null]);
});

test("Back on a screen nobody registered has nowhere to go", () => {
  assert.equal(createRouter("nowhere-registered").back(), false);
});

test("installKeys outside Tizen: keys still work, Back on Home does not throw, the remover detaches", () => {
  const listeners = [];
  const saved = { window: globalThis.window, document: globalThis.document };
  globalThis.window = {};
  globalThis.document = {
    addEventListener: (type, fn) => listeners.push([type, fn]),
    removeEventListener: (type, fn) =>
      listeners.splice(
        listeners.findIndex((l) => l[1] === fn),
        1
      )
  };
  try {
    const f = createFocus();
    let picked = 0;
    f.register("a", rect(0, 0), { onSelect: () => picked++ });
    const remove = installKeys({ focus: f, router: createRouter("nowhere-registered") });
    let prevented = 0;
    const press = (keyCode) =>
      listeners.forEach(
        ([type, fn]) => type === "keydown" && fn({ keyCode, preventDefault: () => prevented++ })
      );
    press(13);
    press(10009); // no tizen.application to exit through: nothing happens
    press(65); // not the page's key
    assert.deepEqual([picked, prevented], [1, 2]);
    remove();
    assert.equal(listeners.length, 0);
  } finally {
    Object.assign(globalThis, saved);
    if (saved.window === undefined) delete globalThis.window;
    if (saved.document === undefined) delete globalThis.document;
  }
});

test("Left or Right past a row's end stays; a lone item still reaches a diagonal neighbour", () => {
  const f = createFocus();
  f.register("hero", rect(0, 0), { group: "hero" });
  f.register("card-a", rect(200, 300), { group: "cards", initial: true });
  f.register("card-b", rect(400, 300), { group: "cards" });
  assert.equal(f.move("left"), null);
  assert.equal(f.current(), "card-a");
  // an item with no row of its own (a list item beside a pane) may go on the diagonal
  f.register("pane", rect(600, 0), { group: "pane" });
  f.register("list", rect(400, 600), { group: "list" });
  f.set("list");
  assert.equal(f.move("right"), "pane");
});

test("Down from a wide row lands on the next row's first item, Up from any column returns", () => {
  const f = createFocus();
  f.register("wide", rect(0, 0, 900, 60));
  ["a", "b", "c"].forEach((id, i) => f.register(id, rect(i * 300, 100, 280, 60)));
  f.set("wide");
  assert.equal(f.move("down"), "a");
  f.set("c");
  assert.equal(f.move("up"), "wide");
});

test("Up from an item with `up` enters that group (remembered, else first), whatever lies above", () => {
  const f = createFocus();
  f.register("tab", rect(800, 0, 200, 60), { group: "rail" });
  f.register("b1", rect(0, 200), { group: "hero" });
  f.register("b2", rect(150, 200), { group: "hero" });
  f.register("card", rect(800, 500), { group: "cards", up: "hero" });
  f.set("card");
  assert.equal(f.move("up"), "b1");
  f.set("b2");
  f.set("card");
  assert.equal(f.move("up"), "b2");
});

test("in a scroll area Up and Down take every row in turn, also one off to the side", () => {
  const f = createFocus();
  const page = {};
  const add = (id, x, y, w, h, group, area = page) =>
    f.register(id, { x, y, w, h }, { group, area });
  add("rail-home", 700, 0, 160, 50, "rail", null);
  add("install", 96, 300, 440, 78, "acts");
  add("report", 568, 300, 340, 78, "acts");
  for (const i of [0, 1, 2, 3]) add("shot-" + i, 96 + i * 585, 560, 560, 315, "shots");
  add("about", 96, 950, 1100, 300, "about");
  add("reach", 96, 1300, 800, 400, "lists");
  add("checks", 1000, 1300, 800, 250, "lists");
  add("phone", 96, 1780, 300, 78, "end");
  for (const shot of ["shot-0", "shot-1", "shot-2", "shot-3"]) {
    f.set(shot);
    assert.match(f.peek("up"), /^(install|report)$/, "up from " + shot);
    assert.equal(f.peek("down"), "about", "down from " + shot);
  }
  f.set("checks");
  assert.equal(f.peek("up"), "about");
  f.set("reach");
  assert.equal(f.peek("down"), "phone", "not the shorter list beside it");
  f.set("phone");
  assert.match(f.peek("up"), /^(reach|checks)$/);
  f.set("install");
  assert.equal(f.peek("up"), "rail-home", "past the first row, what is above the area");
});

test("a list beside a pane: across goes into the pane, down never falls out of it", () => {
  const f = createFocus();
  const list = {};
  const pane = {};
  f.register("rail-set", { x: 1100, y: 48, w: 80, h: 48 }, { group: "rail" });
  // (rows that overlap by a rounded pixel are rows, not neighbours)
  for (const i of [0, 1, 2])
    f.register("li-" + i, { x: 72, y: 270 + i * 80, w: 460, h: 81 }, { group: "list", area: list });
  f.set("li-1");
  assert.equal(f.peek("right"), null, "nothing to focus in the pane: it stays");
  f.register("li-far", { x: 72, y: 900, w: 460, h: 80 }, { group: "list", area: list });
  f.register("copy", { x: 1500, y: 600, w: 320, h: 78 }, { group: "pane", area: pane });
  f.register("again", { x: 680, y: 720, w: 260, h: 78 }, { group: "pane", area: pane });
  f.set("again");
  f.set("li-1");
  assert.equal(f.peek("right"), "copy", "the pane's first item, whatever is nearest or was last");
  f.set("again");
  f.set("li-1");
  assert.equal(f.restore("pane", true), "copy", "OK on the row does the same");
  f.register(
    "li-1",
    { x: 72, y: 350, w: 460, h: 81 },
    { group: "list", area: list, remembered: true }
  );
  f.set("again");
  assert.equal(f.peek("left"), "li-1", "back on the pane's own row");
  assert.equal(f.peek("up"), "copy");
  assert.equal(f.peek("right"), null, "a button on another row is not beside it");
  assert.equal(f.peek("down"), null, "the list's last row is lower, but not below");
  f.set("copy");
  assert.equal(f.peek("down"), "again");
  assert.equal(f.peek("up"), "rail-set");
});

test("Left and Right never leave a row of its own, also with one item", () => {
  const f = createFocus();
  f.register("key", rect(600, 100));
  f.register("card", rect(0, 400), { group: "row", row: true });
  f.set("card");
  assert.equal(f.move("right"), null);
  assert.equal(f.move("up"), "key");
});
