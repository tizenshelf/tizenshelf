import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parse } from "acorn";
import { buildPage, unusedClasses } from "../scripts/build-page.mjs";
import { createStore } from "../build/page/state.js";
import { colX, hang, mirrorX, spanW } from "../build/page/tokens.js";
import { fakeDocument, fakeIo, until } from "./page-fake.mjs";

// One preact instance: the page build is CommonJS, so the test loads preact the same way.
const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");
const srcPage = fileURLToPath(new URL("../src/page", import.meta.url));
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, a + " vs " + b);

test("the build finds css that no script names", () => {
  const css = ".a{color:red}.a-b>.c:before{x:1}html[dir=rtl] .d{y:url(x.png)}";
  assert.deepEqual(unusedClasses(css, 'h("div",{class:"a c"});var k="d"'), ["a-b"]);
  assert.deepEqual(unusedClasses(css, 'class:"a-b c d"'), ["a"]);
});

test("the grid matches direction.md", () => {
  near(colX(0), 96);
  near(colX(1), 242);
  near(colX(4), 680);
  near(colX(11) + spanW(1), 1824);
  near(spanW(12), 1728);
  near(spanW(6), 852);
  near(spanW(5), 706);
  assert.deepEqual(hang(96, 1728, 28), { x: 68, w: 1784 });
  assert.equal(mirrorX(96, 100), 1724);
});

test("the shell renders the start state, then the routed screen under the top bar", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  const starting = render(h(Shell, { store }));
  assert.match(starting, /os-start.*TizenShelf.*Starting/);
  assert.doesNotMatch(starting, /id="os-bar"/);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const ready = render(h(Shell, { store }));
  assert.match(ready, /id="os-bar"/);
  assert.match(
    ready,
    /<svg[^>]*viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"\/><path d="M19\.4 15/
  );
  assert.doesNotMatch(ready, /<use\b/);
  store.stop();
});

test("the shell keeps the start until the first real data can render", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await new Promise((r) => setTimeout(r, 20));
  const shown = (state) => {
    const view = store.view();
    return render(h(Shell, { store: { ...store, view: () => ({ ...view, state }) } }));
  };
  // No snapshot yet, or the first catalog still downloading: the start, never an empty screen.
  assert.match(shown(null), /os-start/);
  const loading = shown({ ...store.view().state, catalog: null, catalogLoading: true });
  assert.match(loading, /os-start/);
  assert.doesNotMatch(loading, /id="os-bar"/);
  assert.match(shown({ ...store.view().state, catalogLoading: false }), /id="os-bar"/);
  store.stop();
});

test("the number of a handoff shows over everything, also over the start while the list loads", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const view = store.view();
  const shown = (patch) => {
    const state = { ...view.state, ...patch };
    return render(h(Shell, { store: { ...store, view: () => ({ ...view, state }) } }));
  };
  assert.match(shown({ compare: "048213" }), /class="cmp ev".*<b dir="ltr">048213<\/b>/);
  const loading = shown({ compare: "048213", catalog: null, catalogLoading: true });
  assert.match(loading, /<b dir="ltr">048213<\/b>/);
  assert.doesNotMatch(shown({ compare: null }), /class="cmp/);
  store.stop();
});

test("a number to compare is told once it is on the screen, not behind another app", async () => {
  const { Compare } = await import("../build/page/compare.js");
  const { document, window } = globalThis;
  const doc = fakeDocument();
  Object.assign(globalThis, { document: doc, window: doc.createElement("div") });
  const listeners = {};
  doc.addEventListener = (name, listener) => (listeners[name] = listener);
  doc.removeEventListener = (name) => delete listeners[name];
  const drawn = [];
  const root = doc.createElement("div");
  const show = (number) =>
    require("preact").render(h(Compare, { number, drawn: (one) => drawn.push(one) }), root);
  doc.hidden = true;
  show("048213");
  await until(() => listeners.visibilitychange, "the number is drawn");
  assert.deepEqual(drawn, []);
  doc.hidden = false;
  listeners.visibilitychange();
  assert.deepEqual(drawn, ["048213"]);
  show(null);
  await until(() => !listeners.visibilitychange, "the number is gone");
  Object.assign(globalThis, { document, window });
});

test("a catalog the store could not update for a day says so in the top bar, with its date", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const view = store.view();
  const shown = (catalog) =>
    render(
      h(Shell, {
        store: { ...store, view: () => ({ ...view, state: { ...view.state, catalog } }) }
      })
    );
  const catalog = { ...view.state.catalog, fetchedAt: "2026-12-05T08:00:00Z" };
  assert.doesNotMatch(shown({ ...catalog, stale: false }), /os-stale/);
  const stale = shown({ ...catalog, stale: true });
  assert.match(stale, /class="os-stale[^"]*"/);
  assert.match(stale, /<span>Catalog not updated since Dec 5<\/span>/);
  // one refresh that failed an hour after the last good one: Health check says so, not every screen
  const hourOld = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  assert.doesNotMatch(shown({ ...catalog, fetchedAt: hourOld, stale: true }), /os-stale/);
  store.stop();
});

test("a start that cannot finish says why and offers one retry on OK", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const { options } = require("preact");
  const store = createStore(fakeIo().io);
  let retried = 0;
  for (const [status, title] of [
    ["port", /remove the app you installed last, then try again/],
    ["silent", /TizenShelf is not answering/],
    ["impostor", /remove the app you installed last\./]
  ]) {
    const shown = {
      ...store,
      view: () => ({ ...store.view(), status }),
      retry: () => (retried += 1)
    };
    const seen = [];
    const before = options.vnode;
    options.vnode = (v) => {
      if (v.props && v.props.id && v.props.onSelect) seen.push(v.props);
      if (before) before(v);
    };
    const html = render(h(Shell, { store: shown }));
    options.vnode = before;
    assert.match(html, title);
    assert.match(html, /Try again/);
    assert.doesNotMatch(html, /os-start|rail-home/);
    // The one focusable item (the Button and its Focusable carry the same id).
    assert.deepEqual([...new Set(seen.map((p) => p.id))], ["start-retry"]);
    seen.pop().onSelect();
  }
  assert.equal(retried, 3);
});

test("the page bundle is ES5 and its stylesheet has nothing Chromium 47 lacks", async () => {
  const dir = tempDir("os-page-");
  const files = await buildPage(dir);
  assert.ok(files.includes("page.js"));
  parse(readFileSync(path.join(dir, "page.js"), "utf8"), { ecmaVersion: 5 });
  const css = readFileSync(path.join(dir, "page.css"), "utf8");
  const js = readFileSync(path.join(dir, "page.js"), "utf8");
  // every screen registers itself on load (registerScreen): none may be left out of the bundle
  const screens = readdirSync(path.join(srcPage, "screens"), { recursive: true })
    .filter((f) => String(f).endsWith(".tsx"))
    .flatMap((f) => [
      ...readFileSync(path.join(srcPage, "screens", String(f)), "utf8").matchAll(
        /registerScreen\(\{\s*name:\s*"([^"]+)"/g
      )
    ])
    .map((m) => m[1]);
  assert.deepEqual(screens.sort(), [
    "app",
    "find",
    "first-run",
    "home",
    "invite",
    "my-apps",
    "search",
    "settings",
    "testing",
    "tv",
    "whats-new"
  ]);
  for (const name of screens)
    assert.ok(js.includes('name:"' + name + '"'), name + " not in page.js");
  // nothing above ES5 that acorn would let through: no module loading left over
  assert.doesNotMatch(js, /\bimport\(|\brequire\(/);
  // Runtime APIs and markup Chromium 47 lacks (globalThis 71, <use href> 50).
  assert.doesNotMatch(js, /\bglobalThis\b/);
  assert.doesNotMatch(js, /<use\b/);
  assert.match(css, /#ff8a4c/);
  // the shell's own rules ship too, not only the screens'
  assert.match(css, /\.os-notice\{/);
  assert.match(css, /@keyframes st-up\{/);
  // the search field's caret blinks, as a text field's does
  assert.match(css, /\.sr-q i\{[^}]*animation:sr-blink [^}]*infinite/);
  assert.match(css, /@keyframes sr-blink\{50%\{opacity:0\}/);
  assert.match(css, /@media ?\(prefers-reduced-motion:reduce\)/);
  // under All apps the hero and the shelf keep their drawing: moved away, never hidden
  assert.match(css, /\.hm\.down \.hm-hero,\.hm\.down \.hm-sh\{transform:translate\(-1920px\)\}/);
  // the stylesheet ships once, in page.css, not again inside page.js
  assert.doesNotMatch(js, /os-notice\{/);
  assert.doesNotMatch(css, /var\(|display:\s*grid|backdrop-filter/);
  assert.doesNotMatch(
    readFileSync(path.join(dir, "index.html"), "utf8"),
    /<script(?![^>]*\ssrc=)[^>]*>/i
  );
});

test("the screen kit renders on the grid, mirrors in right-to-left and translates", async () => {
  const kit = await import("../build/page/kit.js");
  const i18n = await import("../build/page/i18n.js");
  const { TopBar } = await import("../build/page/rail.js");
  const { focus } = await import("../build/page/focus.js");
  const tokens = await import("../build/page/tokens.js");
  const at = (props) => render(h(kit.At, props, "x"));
  assert.match(at({ x: 184, y: 10, w: 100 }), /left:184px/);
  i18n.setLanguage("ar");
  assert.match(at({ x: 184, y: 10, w: 100 }), /left:1636px/);
  assert.match(at({ x: 184, y: 10 }), /right:184px/);
  i18n.setLanguage("en");
  assert.equal(i18n.t("common.install"), "Install");
  assert.equal(i18n.t("nope.key"), "nope.key");
  i18n.addStrings({ "test.hi": "Hi {name}, {n}" });
  assert.equal(i18n.t("test.hi", { name: "Ann", n: 2 }), "Hi Ann, 2");
  const html = render(
    h("div", null, [
      h(kit.Button, { id: "b", label: "Install", icon: "down" }),
      h(kit.Button, { id: "c", label: "Details", kind: "secondary" }),
      h(kit.Panel, { x: tokens.colX(0), y: 0, w: 100, h: 50, step: 1, corner: "m" }, "p"),
      h(kit.Panel, { step: 3, corner: "strip" }, "q"),
      h(kit.AppIcon, { id: "tizentube", name: "TizenTube", size: 180 }),
      h(kit.AppIcon, { id: "x", name: "X", size: 64, glyph: "gear" }),
      h(TopBar, { selected: "home" })
    ])
  );
  assert.match(html, /class="os-btn pri"/);
  assert.match(html, />T</);
  assert.equal(focus.current(), null); // server rendering registers nothing
});

test("the top bar: tabs that go to their screens, steps away and back", async () => {
  const { TopBar, barDown, landing, setBarHidden, trackContent } =
    await import("../build/page/rail.js");
  const { createFocus } = await import("../build/page/focus.js");
  const { router } = await import("../build/page/router.js");
  const { options } = require("preact");
  const selects = {};
  const before = options.vnode;
  options.vnode = (v) => {
    if (v.props && typeof v.props.id === "string" && v.props.onSelect)
      selects[v.props.id] = v.props.onSelect;
    if (before) before(v);
  };
  const bar = render(h(TopBar, { selected: "my-apps", waits: "Update available" }));
  options.vnode = before;
  assert.match(bar, /id="os-bar"/);
  assert.match(bar, /id="f-rail-my-apps"[^>]*aria-label="My apps, Update available"/);
  // a scene of its own (first run): the mark only, nothing to navigate to
  const scene = render(h(TopBar, { brandOnly: true }));
  assert.match(scene, /TizenShelf/);
  assert.doesNotMatch(scene, /rail-home/);
  const went = [];
  const go = router.go;
  router.go = (name) => went.push(name);
  try {
    selects["rail-search"]();
    assert.deepEqual(went, ["search"]);
  } finally {
    router.go = go;
  }
  // Back to a screen left from the bar lands on that screen's own tab, not on the tab that opened
  // the next one (it would open it again); an item below the bar is kept
  const { registerScreen } = await import("../build/page/router.js");
  registerScreen({ name: "home", rail: "home", render: () => h("div") });
  assert.equal(landing("rail-my-apps", "home"), "rail-home");
  assert.equal(landing("home-card-x", "home"), "home-card-x");
  assert.equal(landing(undefined, "home"), undefined);
  assert.equal(landing("rail-home", "nowhere"), undefined);
  // no document (server rendering): nothing to hide, nothing to go back to
  setBarHidden(true);
  const f = createFocus();
  f.register("rail-home", { x: 0, y: 0, w: 10, h: 10 }, { initial: true });
  f.register("card", { x: 0, y: 500, w: 10, h: 10 });
  const stop = trackContent(f);
  f.set("card");
  f.set("rail-home");
  assert.equal(barDown(f, "down"), false);
  const el = { className: "os-bar" };
  globalThis.document = { getElementById: (id) => (id === "os-bar" ? el : null) };
  try {
    setBarHidden(true);
    assert.equal(el.className, "os-bar hide");
    assert.equal(barDown(f, "up"), false);
    assert.equal(barDown(f, "down"), true);
    assert.equal(f.current(), "card");
    assert.equal(barDown(f, "down"), false, "only from the bar");
    globalThis.document = { getElementById: () => null };
    f.set("rail-home");
    assert.equal(barDown(f, "down"), false, "a screen without the bar");
    f.clear(); // a screen change: nothing focused, nothing to remember
  } finally {
    delete globalThis.document;
    stop();
  }
});

test("the top bar shows while the focus is in it, also over a page left scrolled", async () => {
  const { setBarHidden } = await import("../build/page/rail.js");
  const { focus } = await import("../build/page/focus.js");
  const el = { className: "os-bar" };
  globalThis.document = { getElementById: (id) => (id === "os-bar" ? el : null) };
  try {
    focus.register("rail-my-apps", { x: 0, y: 0, w: 10, h: 10 });
    focus.set("rail-my-apps");
    setBarHidden(true);
    assert.equal(el.className, "os-bar now");
    focus.register("row", { x: 0, y: 500, w: 10, h: 10 });
    focus.set("row");
    setBarHidden(true);
    assert.equal(el.className, "os-bar hide");
  } finally {
    focus.clear();
    delete globalThis.document;
  }
});

test("a scrolled page's hidden top bar does not follow to the next screen", async () => {
  const { setBarHidden } = await import("../build/page/rail.js");
  const { focus } = await import("../build/page/focus.js");
  const { router } = await import("../build/page/router.js");
  const el = { className: "os-bar" };
  globalThis.document = { getElementById: (id) => (id === "os-bar" ? el : null) };
  try {
    focus.register("row", { x: 0, y: 500, w: 10, h: 10 });
    focus.set("row");
    setBarHidden(true);
    assert.equal(el.className, "os-bar hide");
    router.go("search");
    focus.register("key-q", { x: 0, y: 300, w: 10, h: 10 });
    focus.set("key-q");
    assert.equal(el.className, "os-bar");
  } finally {
    router.go("home");
    focus.clear();
    delete globalThis.document;
  }
});

test("FitText lands on the largest step that fits, then wraps what never fits", async () => {
  const { FitText } = await import("../build/page/kit.js");
  const preact = require("preact");
  // The stylesheet size is 60 px; a character is half its size wide; the box is 400 px wide.
  let reads = 0;
  const doc = fakeDocument((el) => {
    Object.defineProperty(el, "clientWidth", { value: 400 });
    Object.defineProperty(el, "scrollWidth", {
      get() {
        reads += 1;
        const size = parseFloat(el.style.fontSize) || 60;
        return el.style.whiteSpace === "normal" ? 400 : el.textContent.length * size * 0.5;
      }
    });
  });
  globalThis.document = doc;
  globalThis.getComputedStyle = () => ({ fontSize: "60px" });
  try {
    for (let length = 1; length <= 40; length += 1) {
      // what stepping down 4 px at a time from 60 px finds, down to 30 px
      let want = 60;
      while (length * want * 0.5 > 401 && want > 30) want = Math.max(30, want - 4);
      const box = doc.createElement("div");
      reads = 0;
      preact.render(h(FitText, { tag: "h1", text: "x".repeat(length), min: 0.5, lines: 2 }), box);
      const el = box.firstChild;
      assert.equal(parseFloat(el.style.fontSize) || 60, want, "length " + length);
      // Each look at the width is a layout; one step at a time would take up to 10 here.
      assert.ok(reads <= 5, "length " + length + " looked at the width " + reads + " times");
      const wraps = length * 30 * 0.5 > 401;
      assert.equal(el.style.whiteSpace === "normal", wraps, "length " + length);
      if (wraps) assert.equal(el.style.webkitLineClamp, "2");
    }
    // One line only: the text keeps the least size and is not wrapped.
    const box = doc.createElement("div");
    preact.render(h(FitText, { tag: "div", text: "x".repeat(40), min: 0.5, lines: 1 }), box);
    assert.equal(box.firstChild.style.fontSize, "30px");
    assert.equal(box.firstChild.style.whiteSpace, "");
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});

test("the shell says so when another program answers in the service's place", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const i18n = await import("../build/page/i18n.js");
  const store = {
    view: () => ({ status: "impostor", state: null, jobs: {}, api: null }),
    subscribe: () => () => undefined
  };
  const html = render(h(Shell, { store }));
  assert.ok(html.includes(i18n.t("start.impostor.title")));
  // the brand only: nothing to go to while the store cannot start
  assert.doesNotMatch(html, /rail-home/);
});

test("the kit's defaults: a small panel, sizes, a given icon", async () => {
  const kit = await import("../build/page/kit.js");
  const { Icon } = await import("../build/page/icons.js");
  const { Mark } = await import("../build/page/mark.js");
  const { radius } = await import("../build/page/tokens.js");
  assert.match(
    render(h(kit.Panel, { corner: "s" }, "x")),
    new RegExp("border-radius:" + radius.s + "px")
  );
  assert.match(render(h(Icon, { name: "check" })), /width="28"/);
  assert.match(render(h(Mark, {})), /width="64"/);
  assert.match(
    render(h(kit.AppIcon, { id: "x", name: "X", size: 64, src: "pic.png" })),
    /url\(pic\.png\)/
  );
});

test("FitText trusts a too-small first guess no further than the text fits", async () => {
  const { FitText } = await import("../build/page/kit.js");
  const preact = require("preact");
  // Fits at any size up to 56 px; at 60 px it is twice the box, so the first guess is far too small.
  const doc = fakeDocument((el) => {
    Object.defineProperty(el, "clientWidth", { value: 400 });
    Object.defineProperty(el, "scrollWidth", {
      get: () => ((parseFloat(el.style.fontSize) || 60) > 56 ? 800 : 400)
    });
  });
  globalThis.document = doc;
  globalThis.getComputedStyle = () => ({ fontSize: "60px" });
  try {
    const box = doc.createElement("div");
    preact.render(h(FitText, { tag: "h1", text: "x", min: 0.5, lines: 1 }), box);
    assert.equal(box.firstChild.style.fontSize, "56px");
  } finally {
    delete globalThis.document;
    delete globalThis.getComputedStyle;
  }
});
