import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";
import { parse } from "acorn";
import { buildPage } from "../scripts/build-page.mjs";
import { createStore } from "../build/page/state.js";
import { colX, hang, mirrorX, spanW } from "../build/page/tokens.js";
import { fakeDocument, fakeIo, until } from "./page-fake.mjs";

// One preact instance: the page build is CommonJS, so the test loads preact the same way.
const require = createRequire(import.meta.url);
const { h } = require("preact");
const { render } = require("preact-render-to-string");
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, a + " vs " + b);

test("the grid matches direction.md", () => {
  near(colX(0), 184);
  near(colX(1), 322.67);
  near(colX(4), 738.67);
  near(colX(11) + spanW(1), 1824);
  near(spanW(12), 1640);
  near(spanW(6), 808); // Home hero copy and the app page's left column
  near(spanW(5), 669.33); // app page right column
  assert.deepEqual(hang(184, 1640, 28), { x: 156, w: 1696 });
  assert.equal(mirrorX(184, 100), 1636);
});

test("the shell renders the start state, then the routed screen with the rail", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  const starting = render(h(Shell, { store }));
  assert.match(starting, /Starting TizenShelf/);
  assert.match(starting, /os-splash/);
  assert.doesNotMatch(starting, /os-rail/);
  store.start();
  await until(() => store.view().status === "ready", "the store is ready");
  const ready = render(h(Shell, { store }));
  assert.match(ready, /os-rail/);
  assert.match(
    ready,
    /<svg[^>]*viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"\/><path d="M19\.4 15/
  );
  assert.doesNotMatch(ready, /<use\b/);
  store.stop();
});

test("the shell keeps the splash until the first real data can render", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const fake = fakeIo();
  const store = createStore(fake.io);
  store.start();
  await new Promise((r) => setTimeout(r, 20));
  const shown = (state) => {
    const view = store.view();
    return render(h(Shell, { store: { ...store, view: () => ({ ...view, state }) } }));
  };
  // No snapshot yet, or the first catalog still downloading: the splash, never an empty screen.
  assert.match(shown(null), /os-splash/);
  const loading = shown({ ...store.view().state, catalog: null, catalogLoading: true });
  assert.match(loading, /os-splash/);
  assert.doesNotMatch(loading, /os-rail/);
  assert.match(shown({ ...store.view().state, catalogLoading: false }), /os-rail/);
  store.stop();
});

test("a start that cannot finish says why and offers one retry on OK", async () => {
  const { Shell } = await import("../build/page/shell.js");
  const { options } = require("preact");
  const store = createStore(fakeIo().io);
  let retried = 0;
  for (const [status, title] of [
    ["port", /Another app is using TizenShelf's connection/],
    ["silent", /TizenShelf is not answering/],
    ["impostor", /Another program is using TizenShelf's port/]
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
    assert.doesNotMatch(html, /os-splash|os-rail/);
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
  // Runtime APIs and markup Chromium 47 lacks (globalThis 71, <use href> 50).
  assert.doesNotMatch(js, /\bglobalThis\b/);
  assert.doesNotMatch(js, /<use\b/);
  assert.match(css, /#ffc72c/);
  // the shell's own rules ship too, not only the screens'
  assert.match(css, /\.os-notice\{/);
  assert.match(css, /@keyframes os-sp-stock\{/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)/);
  assert.doesNotMatch(css, /var\(|display:\s*grid|backdrop-filter/);
  assert.doesNotMatch(
    readFileSync(path.join(dir, "index.html"), "utf8"),
    /<script(?![^>]*\ssrc=)[^>]*>/i
  );
});

test("the screen kit renders on the grid, mirrors in right-to-left and translates", async () => {
  const kit = await import("../build/page/kit.js");
  const i18n = await import("../build/page/i18n.js");
  const { Rail } = await import("../build/page/rail.js");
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
      h(kit.LineRoundel, { category: "video" }),
      h(kit.MetaLine, { category: "tools", badge: "verified", items: ["by someone", "1.2.3"] }),
      h(kit.AppIcon, { id: "tizentube", name: "TizenTube", size: 180 }),
      h(kit.AppIcon, { id: "x", name: "X", size: 64, glyph: "gear" }),
      h(kit.Ambient, { color: "224,54,44" }),
      h(kit.Ambient, { color: "224,54,44", variant: "app" }),
      h(Rail, { selected: "home", updates: 3, phonePaired: true })
    ])
  );
  assert.match(html, /class="os-btn pri"/);
  assert.match(html, /<em>3<\/em>/);
  assert.match(html, />T</);
  assert.equal(focus.current(), null); // server rendering registers nothing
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
  assert.doesNotMatch(html, /os-rail/);
});

test("the kit's defaults: unknown line and badge, flowing meta, a small panel, sizes, a given icon", async () => {
  const kit = await import("../build/page/kit.js");
  const { Icon } = await import("../build/page/icons.js");
  const { Mark } = await import("../build/page/mark.js");
  assert.match(render(h(kit.LineRoundel, { category: "no-such-line" })), />\?</);
  const unknown = render(h(kit.Badge, { badge: "no-such-badge" }));
  assert.equal(unknown, render(h(kit.Badge, { badge: "community" })));
  assert.equal(render(h(kit.MetaLine, {})), '<div class="os-meta"></div>');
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
