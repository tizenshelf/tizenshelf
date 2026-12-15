import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// The shipped shim.js run against a small fake of the page and of the Tizen API.
const here = path.dirname(fileURLToPath(import.meta.url));
const bundle = readFileSync(path.join(here, "..", "dist", "shim.js"), "utf8");

function run({
  mode = "mods",
  debugStart = true,
  storage = {},
  launch = {},
  controlFails = false,
  answer = "exit",
  answerAfterMs = 0,
  onLine = true,
  frozen = false,
  extra = {}
} = {}) {
  const calls = [];
  const timers = [];
  const listeners = {};
  const elements = {};
  const root = [];
  const window = {
    addEventListener: (name, fn) => (listeners["window:" + name] ??= []).push(fn),
    removeEventListener: (name, fn) => {
      listeners["window:" + name] = listeners["window:" + name].filter((own) => own !== fn);
    }
  };
  class HTMLScriptElement {
    constructor(attrs) {
      this.attrs = attrs;
      this.src = attrs.src;
    }
    getAttribute(name) {
      return this.attrs[name] ?? null;
    }
  }
  const attrs = {
    src: "tizenshelf/shim.js",
    "data-mode": mode,
    "data-package": "TsAAAAAAAA",
    "data-name": "Demo",
    "data-version": "1.0.0",
    "data-website": "https://site.invalid/",
    "data-app-path": "module/app/index.html",
    "data-keys": "MediaPlay,MediaPause",
    ...(debugStart ? { "data-debug-start": "1" } : {}),
    ...extra
  };
  const status = { textContent: "" };
  const body = { className: "" };
  const localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => (storage[key] = String(value)),
    removeItem: (key) => delete storage[key]
  };
  const sandbox = {
    HTMLScriptElement,
    document: {
      currentScript: new HTMLScriptElement(attrs),
      body,
      getElementById: (id) => (id === "os-status" ? status : (elements[id] ?? null)),
      getElementsByTagName: () => [],
      createElement: () => ({ style: {}, appendChild() {}, parentNode: null }),
      documentElement: { appendChild: (child) => root.push(child) },
      addEventListener: (name, fn) => (listeners[name] ??= []).push(fn),
      removeEventListener: () => undefined
    },
    window,
    navigator: { onLine },
    localStorage,
    location: { replace: (url) => calls.push(["replace", url]) },
    setTimeout: (fn, ms) => timers.push([fn, ms]),
    String,
    Number,
    Date,
    tizen: {
      ApplicationControl: function (operation, a, b, c, data) {
        this.operation = operation;
        this.data = data;
      },
      ApplicationControlData: function (key, value) {
        this.key = key;
        this.value = value;
      },
      application: {
        launchAppControl: (control, appId, ok, fail, reply) => {
          calls.push([
            "launchAppControl",
            appId,
            control.data.map((item) => item.key + "=" + item.value[0])
          ]);
          (controlFails ? fail : ok)?.(new Error("x"));
          // The service's answer: a value, no answer item (null), a failed reply, or none at all.
          if (controlFails || !reply || answer === "none") return;
          const send = () => {
            if (answer === "reply-fails") reply.onfailure();
            else
              reply.onsuccess(answer === null ? [] : [{ key: "answer", value: [].concat(answer) }]);
          };
          // The TV hands the reply over a while after the launch: 1.0 s warm, 1.9 s cold.
          if (answerAfterMs) timers.push([send, answerAfterMs]);
          else send();
        },
        launch: (appId) => calls.push(["launch", appId]),
        getCurrentApplication: () => ({
          exit: () => calls.push(["exit"]),
          getRequestedAppControl: () => ({
            appControl: {
              data: Object.entries(launch).map(([key, value]) => ({ key, value: [value] }))
            }
          })
        })
      },
      tvinputdevice: { registerKeyBatch: (keys) => calls.push(["keys", keys.join(",")]) }
    }
  };
  if (frozen) Object.freeze(sandbox.tizen.application);
  vm.runInNewContext(bundle, sandbox, { filename: "shim.js" });
  return { calls, timers, listeners, status, body, storage, root, window, tizen: sandbox.tizen };
}

const serviceCalls = (result) =>
  JSON.parse(JSON.stringify(result.calls)).filter(([name]) => name === "launchAppControl");

test("a normal launch of a site mod asks its service for the DevTools relaunch at once and steps aside", () => {
  const result = run();
  assert.deepEqual(result.calls[0], ["keys", "MediaPlay,MediaPause"]);
  assert.deepEqual(
    serviceCalls(result).map((call) => call.slice(1)),
    [["TsAAAAAAAA.Svc", ["cmd=relaunch-debug"]]]
  );
  assert.deepEqual(result.calls.at(-1), ["exit"]);
  assert.match(result.storage["os.relaunch.TsAAAAAAAA"], /^\d+$/);
});

test("a site mod opened from the TV's app list shows its start screen once: on the relaunch", () => {
  // The start screen stays hidden until the page shows it (start.css).
  const css = readFileSync(path.join(here, "..", "src", "page", "start.css"), "utf8");
  assert.match(css, /\.stage \{\s*visibility: hidden;/);
  const first = run();
  assert.deepEqual(first.calls.at(-1), ["exit"]);
  assert.equal(first.body.className, "", "the page that steps aside shows nothing");
  const relaunched = run({ storage: { ...first.storage } });
  assert.equal(relaunched.body.className, "shown");
  // Every other start shows it at once.
  for (const options of [{ mode: "app" }, { debugStart: false }, { mode: "service" }])
    assert.equal(run(options).body.className, "shown", JSON.stringify(options));
});

test("the debug-launched page sends nothing to the service and waits for DevTools to open the site", () => {
  const result = run({ storage: { "os.relaunch.TsAAAAAAAA": String(Date.now() - 5000) } });
  assert.deepEqual(serviceCalls(result), []);
  assert.equal(
    result.calls.some(([name]) => name === "exit" || name === "replace"),
    false
  );
  assert.equal(result.status.textContent, "Starting Demo…");
  assert.equal(result.storage["os.relaunch.TsAAAAAAAA"], undefined);
  // The keys of the app still work on this page; and if nothing comes, it offers a retry.
  assert.deepEqual(result.calls[0], ["keys", "MediaPlay,MediaPause"]);
  assert.equal(result.timers.length, 1);
  assert.equal(result.timers[0][1], 45000);
  result.timers[0][0]();
  assert.equal(result.status.textContent, "Could not start. Press OK to try again.");
});

test("a page the store started with DevTools stays when its service says it is attaching", () => {
  const result = run({ answer: "attach" });
  assert.deepEqual(
    serviceCalls(result).map((call) => call[2][0]),
    ["cmd=relaunch-debug"]
  );
  assert.equal(
    result.calls.some(([name]) => name === "exit"),
    false
  );
  assert.equal(result.status.textContent, "Starting Demo…");
  assert.equal(result.storage["os.relaunch.TsAAAAAAAA"], undefined);
  // The answer wait (5 s) is moot once answered; the 45 s one offers a retry.
  const retry = result.timers.find(([, ms]) => ms === 45000);
  retry[0]();
  assert.equal(result.status.textContent, "Could not start. Press OK to try again.");
});

test("a page steps aside when the service answers nothing usable, or not in time", () => {
  for (const answer of [null, "reply-fails"]) {
    assert.deepEqual(run({ answer }).calls.at(-1), ["exit"], String(answer));
  }
  const silent = run({ answer: "none" });
  assert.equal(
    silent.calls.some(([name]) => name === "exit"),
    false
  );
  const wait = silent.timers.find(([, ms]) => ms === 5000);
  wait[0]();
  assert.deepEqual(silent.calls.at(-1), ["exit"]);
  // A late answer after that changes nothing.
  silent.timers.forEach(([fn]) => fn());
  assert.equal(silent.calls.filter(([name]) => name === "exit").length, 1);
});

test("a site mod waits for its service's answer as long as a cold start takes, at most 5 s", () => {
  const result = run({ answer: ["exit", "fresh", "1.9.0", "de"], answerAfterMs: 1900 });
  // Time passes: each wait in the order it ends. The page is gone once it exits.
  let keptAtExit;
  for (const [fn] of [...result.timers].sort((a, b) => a[1] - b[1])) {
    fn();
    if (result.calls.some(([name]) => name === "exit")) {
      keptAtExit = result.storage["os.offer.TsAAAAAAAA"];
      break;
    }
  }
  assert.equal(keptAtExit, "1.9.0 de", "the answer came before the page left");
  assert.equal(result.calls.filter(([name]) => name === "exit").length, 1);
});

test("a stale relaunch flag is an ordinary launch", () => {
  const result = run({ storage: { "os.relaunch.TsAAAAAAAA": String(Date.now() - 60000) } });
  assert.deepEqual(
    serviceCalls(result).map((call) => call[2][0]),
    ["cmd=relaunch-debug"]
  );
  assert.deepEqual(result.calls.at(-1), ["exit"]);
});

test("an app launched with an error from the service says so, and OK tries again", () => {
  const result = run({
    launch: { error: "SDB_UNREACHABLE" },
    storage: { "os.relaunch.TsAAAAAAAA": "1" }
  });
  assert.equal(result.status.textContent, "Could not start. Press OK to try again.");
  assert.deepEqual(serviceCalls(result), []);
  result.listeners.keydown[0]({ keyCode: 13 });
  assert.equal(serviceCalls(result)[0][2][0], "cmd=relaunch-debug");
});

test("a service that does not answer shows the failure instead of leaving the app", () => {
  const result = run({ controlFails: true });
  result.timers.forEach(([fn]) => fn());
  assert.equal(result.status.textContent, "Could not start. Press OK to try again.");
  assert.equal(
    result.calls.some(([name]) => name === "exit"),
    false
  );
});

test("an app module forwards to its page after the service started, and a plain site goes to the site", () => {
  assert.deepEqual(run({ mode: "app", debugStart: false }).calls.at(-1), [
    "replace",
    "module/app/index.html"
  ]);
  assert.deepEqual(run({ mode: "mods", debugStart: false }).calls.at(-1), [
    "replace",
    "https://site.invalid/"
  ]);
  const service = run({ mode: "service", debugStart: false });
  assert.equal(service.status.textContent, "Running. You can leave this screen.");
});

const commands = (result) => serviceCalls(result).map(([, id, data]) => id + " " + data[0]);
const CHECK = "TizenShelf.Svc cmd=check";

test("a catalog widget asks its service once when the store has just looked", () => {
  const result = run({
    mode: "notice",
    debugStart: false,
    answer: ["fresh"],
    extra: { "data-service": "TsAAAAAAAA.TsNotice" }
  });
  assert.deepEqual(commands(result), ["TsAAAAAAAA.TsNotice cmd=start"]);
  assert.deepEqual(result.timers, []);
  assert.deepEqual(result.root, [], "nothing of ours is on the page");
  assert.equal(result.listeners["window:keydown"].length, 0);
});

test("an old look starts the store's service, once, and the page asks again for 20 s", () => {
  const result = run({ mode: "notice", debugStart: false, answer: ["stale"] });
  for (let i = 0; i < result.timers.length; i += 1) result.timers[i][0]();
  const own = "TsAAAAAAAA.Svc cmd=";
  assert.deepEqual(commands(result), [
    own + "start",
    CHECK,
    own + "notice",
    own + "notice",
    own + "notice",
    own + "notice"
  ]);
  assert.equal(
    result.timers.reduce((sum, [, ms]) => sum + ms, 0),
    20000
  );
  assert.equal(result.listeners["window:keydown"].length, 0, "then it listens to nothing more");
});

test("an update loads the offer, which takes keys only if none was pressed before", () => {
  const options = { mode: "notice", debugStart: false, answer: ["ask", "1.9.0", "de"] };
  const result = run({ ...options, extra: { "data-icon": "icon.png" } });
  assert.equal(result.root[0].src, "tizenshelf/offer.js");
  const offer = result.window.__tizenshelfOffer;
  assert.deepEqual(
    [offer.name, offer.packageId, offer.version, offer.language, offer.icon, offer.base],
    ["Demo", "TsAAAAAAAA", "1.9.0", "de", "icon.png", "tizenshelf/"]
  );
  assert.equal(offer.keys.pressed(), false);
  result.listeners["window:keydown"][0]();
  assert.equal(offer.keys.pressed(), true);
  const held = [];
  offer.keys.hold((event) => held.push(event));
  result.listeners["window:keyup"][0]("x");
  assert.deepEqual(held, ["x"]);
  offer.later();
  offer.keys.free();
  assert.equal(result.listeners["window:keydown"].length, 0);
  // A page with nothing of the sort looks no further when the service does not answer.
  assert.deepEqual(run({ ...options, answer: "reply-fails" }).root, []);
});

test("a site mod keeps the update it hears of as it leaves, and offers it when it opens next", () => {
  const storage = {};
  const first = run({ storage, answer: ["exit", "stale", "1.9.0", "de"] });
  assert.deepEqual(commands(first), ["TsAAAAAAAA.Svc cmd=relaunch-debug", CHECK]);
  assert.deepEqual(first.calls.at(-1), ["exit"]);
  delete storage["os.relaunch.TsAAAAAAAA"];
  const next = run({ storage, answer: ["exit", "fresh", "1.9.0", "de"] });
  assert.deepEqual(commands(next), [], "the start waits for the answer");
  assert.equal(next.window.__tizenshelfOffer.version, "1.9.0");
  next.window.__tizenshelfOffer.later();
  assert.deepEqual(commands(next), ["TsAAAAAAAA.Svc cmd=relaunch-debug"]);
  delete storage["os.relaunch.TsAAAAAAAA"];
  const third = run({ storage, answer: ["exit", "fresh", "1.9.0", "de"] });
  assert.equal(third.window.__tizenshelfOffer, undefined, "once for each version");
  // Offline, or already in place: not offered.
  for (const world of [{ onLine: false }, { extra: { "data-version": "2.0.0" } }]) {
    const kept = { "os.offer.TsAAAAAAAA": "2.0.0 de" };
    assert.equal(run({ storage: kept, ...world }).window.__tizenshelfOffer, undefined);
  }
});

test("a catalog widget's scripts reach their own services by the package id they were written with", () => {
  for (const frozen of [false, true]) {
    const { calls, tizen } = run({
      mode: "notice",
      debugStart: false,
      frozen,
      extra: { "data-old-package": "OldPkg1234" }
    });
    tizen.application.launch("OldPkg1234.Service");
    tizen.application.launch("OldPkg1234Other.App");
    tizen.application.launch("Another.App");
    tizen.application.launchAppControl({ data: [] }, "OldPkg1234.Helper");
    const ids = calls
      .filter(([, id]) => /\.(Service|App|Helper)$/.test(id))
      .map(([name, id]) => name + " " + id);
    // A TV whose API cannot be changed keeps the app as it was.
    const own = frozen ? "OldPkg1234" : "TsAAAAAAAA";
    assert.deepEqual(ids, [
      `launch ${own}.Service`,
      "launch OldPkg1234Other.App",
      "launch Another.App",
      `launchAppControl ${own}.Helper`
    ]);
  }
});
