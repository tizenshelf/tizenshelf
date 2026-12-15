// The store taking over the start of a site mod opened from the TV's app list (app-start.ts).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { FakeElement, startShown } from "../../runtime/test/fake-dom.mjs";

const require = createRequire(import.meta.url);
const listeners = {};
const html = new FakeElement("html");
const storage = {};
let request = [];
let refuse = false;
const launches = [];
let exits = 0;
globalThis.TIZENSHELF_WORDS = {
  en: JSON.stringify({
    "start.app": "Starting {name}…",
    "start.app.failed": "{name} could not start"
  })
};
Object.defineProperty(globalThis, "navigator", {
  value: { language: "en-GB" },
  configurable: true
});
globalThis.localStorage = {
  getItem: (key) => storage[key] ?? null,
  setItem: (key, value) => (storage[key] = String(value))
};
globalThis.document = {
  hidden: false,
  documentElement: html,
  createElement: (tagName) => new FakeElement(tagName),
  addEventListener: (name, fn) => (listeners[name] = fn)
};
globalThis.window = {
  addEventListener: (name, fn) => (listeners["window:" + name] = fn),
  removeEventListener: (name) => delete listeners["window:" + name],
  tizen: {
    ApplicationControl: function (operation, a, b, c, data) {
      this.data = data;
    },
    ApplicationControlData: function (key, value) {
      this.key = key;
      this.value = value;
    },
    application: {
      getCurrentApplication: () => ({
        getRequestedAppControl: () => ({ appControl: { data: request } }),
        exit: () => exits++
      }),
      launchAppControl: (control, appId, ok, fail) => {
        launches.push(appId + " " + control.data.map((d) => d.key + "=" + d.value[0]).join(","));
        (refuse ? fail : ok)();
      }
    }
  }
};
const { startRequest, takeOverStart } = require("../build/page/app-start.js");

const data = (values) => Object.entries(values).map(([key, value]) => ({ key, value: [value] }));
const GOOD = {
  start: "TsAAAAAAAA",
  name: "Demo",
  entry: "demo",
  since: "1000",
  id: "a1",
  icon: ""
};
let handovers = 0;
// a handover as page 1 sends it: its own id each time
const handover = (values) => data({ ...GOOD, id: "h" + String((handovers += 1)), ...values });
const screenOf = () => html.find("div");

test("any app can ask: every value is checked and bounded", () => {
  assert.deepEqual(startRequest(data(GOOD)), {
    packageId: "TsAAAAAAAA",
    name: "Demo",
    entry: "demo",
    since: 1000,
    id: "a1",
    icon: ""
  });
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(startRequest(data({ ...GOOD, icon: png })).icon, png);
  for (const bad of [
    { start: "" },
    { start: "../x" },
    { name: "" },
    { name: "x".repeat(81) },
    { since: "soon" },
    { id: "" },
    { id: "A1" },
    { id: "x".repeat(21) },
    { entry: "e".repeat(101) },
    { icon: "javascript:alert(1)" },
    { icon: 'data:image/png;base64,AAAA");background:url(x' },
    { icon: "data:image/svg+xml;base64,AAAA" },
    { icon: "data:image/png;base64," + "A".repeat(60000) }
  ]) {
    assert.equal(startRequest(data({ ...GOOD, ...bad })), null, JSON.stringify(bad).slice(0, 60));
  }
});

test("the store draws the app's screen where the app left it, asks for the start, and goes when covered", () => {
  request = handover({ since: String(Date.now() - 700) });
  takeOverStart();
  const shown = startShown(screenOf());
  assert.equal(screenOf().id, "os-start");
  assert.deepEqual([shown.title, shown.className], ["Starting Demo…", "shown cont"]);
  assert.match(shown.tile, /^linear-gradient\(155deg,#[0-9a-f]{6},#[0-9a-f]{6}\) D$/);
  assert.match(shown.delay, /^-7\d\dms$/);
  assert.deepEqual(launches, ["TsAAAAAAAA.Svc cmd=relaunch-debug"]);
  // The same request, seen again as the store becomes visible: drawn and asked once.
  listeners.visibilitychange();
  assert.equal(launches.length, 1);
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(screenOf(), null);
  // Coming back to the store later shows the store.
  globalThis.document.hidden = false;
  listeners.visibilitychange();
  assert.equal(screenOf(), null);
  // It ran before the request, so it stays where it was.
  assert.equal(exits, 0);
});

test("a second handover with the same since is still taken (page 2 ended before it cleared it)", () => {
  const since = String(Date.now() - 300);
  const before = launches.length;
  for (const id of ["s1", "s2"]) {
    request = data({ ...GOOD, since, id });
    takeOverStart();
    assert.equal(startShown(screenOf()).title, "Starting Demo…");
    globalThis.document.hidden = true;
    listeners.visibilitychange();
    globalThis.document.hidden = false;
  }
  assert.equal(launches.length, before + 2);
});

test("a store opened only for the start leaves when the app covers it", () => {
  request = handover({ since: String(Date.now() - 100) });
  takeOverStart(true);
  assert.equal(exits, 0);
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(exits, 1);
  globalThis.document.hidden = false;
});

test("a start the TV refuses says so; the next key shows the store and does nothing else", () => {
  refuse = true;
  request = handover({ since: String(Date.now()) });
  takeOverStart();
  assert.deepEqual(
    [startShown(screenOf()).title, startShown(screenOf()).className],
    ["Demo could not start", "shown cont still"]
  );
  const key = {
    stopped: false,
    stopPropagation() {
      this.stopped = true;
    },
    preventDefault() {}
  };
  listeners["window:keydown"](key);
  assert.equal(screenOf(), null);
  assert.equal(key.stopped, true);
  refuse = false;
});

test("a store opened in any other way draws nothing", () => {
  request = data({ update: "TsAAAAAAAA" });
  const before = launches.length;
  takeOverStart();
  assert.equal(screenOf(), null);
  assert.equal(launches.length, before);
});
