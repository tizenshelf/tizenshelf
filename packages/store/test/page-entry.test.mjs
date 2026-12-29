// The page's entry (index.js) as the TV runs it: a language's strings load on their own (the
// page build sets TIZENSHELF_PAGE), so this file has its own process and module copies.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument, fakeIo, until } from "./page-fake.mjs";

const require = createRequire(import.meta.url);

test("the page waits for the TV language's strings, then draws in it, scaled to the window", async () => {
  const doc = fakeDocument();
  const root = doc.body.appendChild(doc.createElement("div"));
  root.setAttribute("id", "root");
  const listeners = {};
  const onLoad = [];
  globalThis.TIZENSHELF_PAGE = true;
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
  globalThis.cancelAnimationFrame = clearTimeout;
  globalThis.document = doc;
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener: (type, fn) => (type === "load" ? onLoad.push(fn) : (listeners[type] = fn)),
    removeEventListener: (type, fn) => {
      if (listeners[type] === fn) delete listeners[type];
    },
    tizen: { systeminfo: { getPropertyValue: (p, ok) => ok({ language: "it_IT" }) } }
  };
  const { io, log } = fakeIo();
  const store = require("../build/page/state.js").sharedStore(io);
  try {
    require("../build/page/index.js");
    assert.equal(root.style.transform, "scale(0.6666666666666666)");
    globalThis.window.innerWidth = 1920;
    globalThis.window.innerHeight = 1080;
    listeners.resize();
    assert.equal(root.style.transform, "");
    // (the TV's keyboard takes a part of the height, and gives it back in steps)
    globalThis.window.innerHeight = 620;
    listeners.resize();
    assert.equal(root.style.transform, "");

    // The TV shows the page after its load event: what a person does not wait for comes later.
    const scripts = () => doc.head.childNodes.map((s) => s.src);
    const films = () => doc.body.childNodes.map((el) => el.src).filter(Boolean);
    assert.deepEqual([scripts(), films()], [["lang-it.js"], []]);
    onLoad.forEach((then) => then());
    assert.deepEqual(scripts(), ["lang-it.js", "$WEBAPIS/webapis/webapis.js"]);
    assert.deepEqual(films(), ["black.mp4"]);
    await until(() => store.view().status === "ready", "the store is ready");
    // Ready, but the strings are not: the start stays, rather than a screen in English.
    assert.match(root.textContent, /^TizenShelf/);
    assert.doesNotMatch(root.textContent, /Search|Cerca/);

    // lang-it.js arrives and hands its strings over.
    globalThis.window.__osStrings("it", require("../build/page/lang/dicts.js").DICTS.it);
    await until(() => /Le mie app/.test(root.textContent), "the Italian screen");
    assert.doesNotMatch(root.textContent, /My apps/);
    // the remote's arrows reach the page (a scroll area gets the first look at them)
    let used = 0;
    doc.dispatch("keydown", { keyCode: 40, preventDefault: () => (used += 1) });
    assert.equal(used, 1);
    // the service hears what the page shows, a second after the last key
    await new Promise((done) => setTimeout(done, 1100));
    const shown = log.requests.filter((r) => r[1] === "/showing").map((r) => r[3]);
    assert.deepEqual(shown, [{ page: "home", app: "", letters: "" }]);
  } finally {
    // the page's pending effects end with it, before the document goes
    require("preact").render(null, root);
    store.stop();
    // (and what it was about to tell the service: phone-link.ts)
    await new Promise((done) => setTimeout(done, 1100));
    delete globalThis.TIZENSHELF_PAGE;
    delete globalThis.document;
    delete globalThis.window;
  }
});

test("a screen that opens before the first one is on the TV is drawn", async () => {
  const doc = fakeDocument();
  const root = doc.body.appendChild(doc.createElement("div"));
  globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
  globalThis.cancelAnimationFrame = clearTimeout;
  globalThis.getComputedStyle = () => ({});
  globalThis.document = doc;
  globalThis.window = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener() {},
    removeEventListener() {}
  };
  const { h, render } = require("preact");
  const { Shell } = require("../build/page/shell.js");
  const { router } = require("../build/page/router.js");
  const store = require("../build/page/state.js").createStore(fakeIo().io);
  try {
    store.start();
    await until(() => store.view().status === "ready", "the store is ready");
    router.go("home");
    render(h(Shell, { store }), root);
    // (the first state can open the first run in that same frame)
    router.go("first-run");
    await until(() => /Quando possono aggiornarsi/.test(root.textContent), "the first run");
  } finally {
    render(null, root);
    store.stop();
    router.go("home");
    await new Promise((done) => setTimeout(done, 1100));
    delete globalThis.getComputedStyle;
    delete globalThis.document;
    delete globalThis.window;
  }
});
