// The store taking over the start of a site mod opened from the TV's app list (app-start.ts).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { FakeElement, startShown } from "../../runtime/test/fake-dom.mjs";

// A clock of the test's own (the TV's Node test runner has no mock timers): `tick` moves it on.
let now = 0;
let timers = [];
globalThis.setTimeout = (fn, ms) => {
  const timer = { fn, at: now + ms };
  timers.push(timer);
  return timer;
};
globalThis.clearTimeout = (timer) => (timers = timers.filter((other) => other !== timer));
const tick = (ms) => {
  now += ms;
  const due = timers.filter((timer) => timer.at <= now);
  timers = timers.filter((timer) => timer.at > now);
  due.forEach((timer) => timer.fn());
};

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
    "start.app.failed": "{name} could not start",
    "start.app.retry": "Press OK to try again."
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
const fonts = [];
globalThis.FontFace = function (family, data, descriptors) {
  this.family = family;
  this.size = data.length;
  this.weight = descriptors.weight;
};
globalThis.document = {
  hidden: false,
  fonts: { add: (face) => fonts.push(face) },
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
      launch: (appId) => launches.push(appId),
      launchAppControl: (...args) => {
        // as Tizen 3.0 checks them: a callback may be null or left out, not undefined
        if (args.includes(undefined)) throw new Error("TypeMismatchError");
        const [control, appId, ok, fail] = args;
        launches.push(appId + " " + control.data.map((d) => d.key + "=" + d.value[0]).join(","));
        (refuse ? fail : ok)?.();
      }
    }
  }
};
const { afterStart, startRequest, takeOverStart } = require("../build/page/app-start.js");

const data = (values) => Object.entries(values).map(([key, value]) => ({ key, value: [value] }));
const GOOD = {
  start: "TsAAAAAAAA",
  name: "Demo",
  entry: "demo",
  since: "1000",
  id: "a1",
  icon: "",
  colours: ""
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
    icon: "",
    colours: ""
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
    { icon: "data:image/png;base64," + "A".repeat(60000) },
    { colours: "red,blue" },
    { colours: "#000000,#000000);background:url(x" }
  ]) {
    assert.equal(startRequest(data({ ...GOOD, ...bad })), null, JSON.stringify(bad).slice(0, 60));
  }
});

test("the store draws the app's screen where the app left it, asks for the start, and goes when covered", () => {
  request = handover({ since: String(Date.now() - 700), colours: "#19424d,#2b1d27" });
  takeOverStart();
  const shown = startShown(screenOf());
  assert.equal(screenOf().id, "os-start");
  assert.equal(shown.background, "linear-gradient(135deg,#19424d,#2b1d27)");
  assert.deepEqual([shown.title, shown.className], ["Starting Demo…", "shown cont"]);
  assert.match(shown.tile, /^linear-gradient\(155deg,#[0-9a-f]{6},#[0-9a-f]{6}\) D$/);
  // 0.7 s in, the track is still drawing: the bar starts when it is drawn (0.84 s), not mid-sweep
  const delay = Number(/^(-?\d+)ms$/.exec(shown.delay)[1]);
  assert.ok(delay > 40 && delay <= 140, "the bar waits the rest of 0.84 s: " + delay);
  assert.deepEqual(launches, ["TsAAAAAAAA.Svc cmd=relaunch-debug"]);
  // The same request, seen again as the store becomes visible: drawn and asked once.
  listeners.visibilitychange();
  assert.equal(launches.length, 1);
  assert.equal(exits, 0);
  // Covered by the mod: it leaves although it ran before, because a hidden page draws nothing and
  // the TV would show this screen the next time the store is opened.
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  assert.equal(exits, 1);
  globalThis.document.hidden = false;
  exits = 0;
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
  assert.equal(exits, 2);
  exits = 0;
});

test("a store opened only for the start leaves when the app covers it, its page never started", () => {
  request = handover({ since: String(Date.now() - 100) });
  takeOverStart(true);
  let started = 0;
  afterStart(() => started++);
  assert.equal(exits, 0);
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  assert.deepEqual([exits, started], [1, 0]);
  globalThis.document.hidden = false;
});

test("a store opened for a start has the screen's font from the package before its first frame", () => {
  const opened = [];
  globalThis.window.tizen.filesystem = {
    openFile: (path, mode) => {
      opened.push(path + " " + mode);
      return { readData: () => new Uint8Array(39380), close: () => opened.push("closed") };
    }
  };
  request = handover({ since: String(Date.now()) });
  takeOverStart(true);
  assert.deepEqual(opened, ["wgt-package/overpass.woff2 r", "closed"]);
  assert.deepEqual({ ...fonts.at(-1) }, { family: "Overpass", size: 39380, weight: "400 900" });
  // a TV that cannot read it (before Tizen 5.0, or the read fails) draws the screen as before
  const added = fonts.length;
  for (const filesystem of [
    undefined,
    {
      openFile: () => {
        throw new Error("NotFoundError");
      }
    }
  ]) {
    globalThis.window.tizen.filesystem = filesystem;
    request = handover({ since: String(Date.now()) });
    takeOverStart(true);
    assert.equal(startShown(screenOf()).title, "Starting Demo…");
  }
  assert.equal(fonts.length, added);
  // a store that ran before has it
  globalThis.window.tizen.filesystem = { openFile: () => assert.fail("read again") };
  request = handover({ since: String(Date.now()) });
  takeOverStart();
  delete globalThis.window.tizen.filesystem;
});

test("a start of another app while one is on screen cancels that one", () => {
  request = handover({ since: String(Date.now()) });
  takeOverStart();
  const before = launches.length;
  request = handover({ start: "TsBBBBBBBB", name: "Other", since: String(Date.now()) });
  takeOverStart();
  assert.deepEqual(launches.slice(before), [
    "TsAAAAAAAA.Svc cmd=cancel",
    "TsBBBBBBBB.Svc cmd=relaunch-debug"
  ]);
  assert.equal(startShown(screenOf()).title, "Starting Other…");
  // the same app again: its start goes on
  request = handover({ start: "TsBBBBBBBB", name: "Other", since: String(Date.now()) });
  takeOverStart();
  assert.deepEqual(launches.slice(before + 2), ["TsBBBBBBBB.Svc cmd=relaunch-debug"]);
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  globalThis.document.hidden = false;
  exits = 0;
});

const key = (keyCode) => ({
  keyCode,
  stopped: false,
  stopPropagation() {
    this.stopped = true;
  },
  preventDefault() {}
});

test("Back on the start screen ends the start and the store leaves; no key reaches the store's page", () => {
  exits = 0;
  request = handover({ since: String(Date.now()) });
  takeOverStart();
  const before = launches.length;
  const down = key(40);
  listeners["window:keydown"](down);
  assert.deepEqual([down.stopped, exits, launches.length], [true, 0, before]);
  listeners["window:keydown"](key(10009));
  assert.deepEqual(launches.slice(before), ["TsAAAAAAAA.Svc cmd=cancel"]);
  assert.equal(exits, 1);
  exits = 0;
});

test("a TV that refuses the store's request is no failure: the mod's page asked, and the store goes", () => {
  refuse = true;
  request = handover({ since: String(Date.now()) });
  takeOverStart();
  refuse = false;
  assert.equal(startShown(screenOf()).title, "Starting Demo…");
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  globalThis.document.hidden = false;
  assert.equal(exits, 1);
  exits = 0;
  tick(40000);
  assert.equal(screenOf()?.id, "os-start", "nothing changes after it");
});

test("a mod that does not come says so; OK starts it again", () => {
  request = handover({ since: String(Date.now()) });
  takeOverStart();
  tick(39999);
  assert.equal(startShown(screenOf()).title, "Starting Demo…");
  tick(1);
  assert.deepEqual(
    [startShown(screenOf()).title, startShown(screenOf()).hint],
    ["Demo could not start", "Press OK to try again."]
  );
  const before = launches.length;
  listeners["window:keydown"](key(13));
  assert.deepEqual(launches.slice(before), ["TsAAAAAAAA.App"]);
  assert.deepEqual(
    [startShown(screenOf()).title, startShown(screenOf()).hint],
    ["Starting Demo…", ""]
  );
  // OK while it starts does nothing more
  listeners["window:keydown"](key(13));
  assert.equal(launches.length, before + 1);
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  globalThis.document.hidden = false;
  exits = 0;
});

test("a mod that does not come says so; Back goes back where the person came from", () => {
  exits = 0;
  request = handover({ since: String(Date.now()) });
  takeOverStart(true);
  tick(40000);
  let started = 0;
  afterStart(() => started++);
  assert.deepEqual(
    [startShown(screenOf()).title, startShown(screenOf()).className],
    ["Demo could not start", "shown cont still"]
  );
  const down = key(40);
  listeners["window:keydown"](down);
  assert.equal(down.stopped, true);
  assert.equal(startShown(screenOf()).title, "Demo could not start");
  listeners["window:keydown"](key(10009));
  assert.deepEqual([exits, started], [1, 0]);
  exits = 0;
  // the screen gone, the store's page starts at once
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  globalThis.document.hidden = false;
  afterStart(() => started++);
  assert.equal(started, 2);
});

test("a store opened in any other way draws nothing", () => {
  request = data({ update: "TsAAAAAAAA" });
  const before = launches.length;
  takeOverStart();
  assert.equal(screenOf(), null);
  assert.equal(launches.length, before);
});

test("a store opened for a start loads its page and asks for its service only once the screen goes", () => {
  // The TV shows an app only after its page's load event: page.js in that load kept the TV's own
  // loader up for seconds before the start screen.
  const probes = [];
  globalThis.XMLHttpRequest = function () {
    probes.push(this);
    this.open = () => {};
    this.send = () => {};
  };
  const body = new FakeElement("body");
  globalThis.document.body = body;
  request = handover({ since: String(Date.now()) });
  require("../build/page/boot.js");
  tick(40000);
  assert.equal(startShown(screenOf()).title, "Demo could not start");
  assert.deepEqual([body.find("script"), probes.length], [null, 0]);
  // the person leaves with Home: the store stays behind with its own page
  globalThis.document.hidden = true;
  listeners.visibilitychange();
  globalThis.document.hidden = false;
  assert.deepEqual([body.find("script").src, probes.length], ["page.js", 1]);
  delete globalThis.XMLHttpRequest;
  delete globalThis.document.body;
});
