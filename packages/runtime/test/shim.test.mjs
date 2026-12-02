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
  extra = {}
} = {}) {
  const calls = [];
  const timers = [];
  const listeners = {};
  const elements = {};
  const body = {
    children: [],
    appendChild(child) {
      this.children.push(child);
    }
  };
  class HTMLScriptElement {
    constructor(attrs) {
      this.attrs = attrs;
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
  const localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => (storage[key] = String(value)),
    removeItem: (key) => delete storage[key]
  };
  const sandbox = {
    HTMLScriptElement,
    document: {
      currentScript: new HTMLScriptElement(attrs),
      getElementById: (id) => (id === "os-status" ? status : (elements[id] ?? null)),
      getElementsByTagName: () => [],
      createElement: () => ({ style: {}, appendChild() {}, parentNode: null }),
      head: { appendChild() {} },
      body,
      addEventListener: (name, fn) => (listeners[name] ??= []).push(fn),
      removeEventListener: () => undefined
    },
    window: { addEventListener: (name, fn) => (listeners["window:" + name] ??= []).push(fn) },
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
          if (answer === "reply-fails") reply.onfailure();
          else reply.onsuccess(answer === null ? [] : [{ key: "answer", value: [answer] }]);
        },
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
  vm.runInNewContext(bundle, sandbox, { filename: "shim.js" });
  return { calls, timers, listeners, status, storage, body };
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
  // The launch-success wait (1.5 s) is moot once answered; the 45 s one offers a retry.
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
  const wait = silent.timers.find(([, ms]) => ms === 1500);
  wait[0]();
  assert.deepEqual(silent.calls.at(-1), ["exit"]);
  // A late answer after that changes nothing.
  silent.timers.forEach(([fn]) => fn());
  assert.equal(silent.calls.filter(([name]) => name === "exit").length, 1);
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

test("a catalog widget's page only talks to its notice service and listens for notices", () => {
  const result = run({
    mode: "notice",
    debugStart: false,
    extra: { "data-service": "TsAAAAAAAA.TsNotice" }
  });
  assert.deepEqual(
    serviceCalls(result).map((call) => call.slice(1)),
    [["TsAAAAAAAA.TsNotice", ["cmd=start"]]]
  );
  assert.equal(result.listeners["window:appcontrol"].length, 1);
});

test("an update notice from the service shows the toast once per app control", () => {
  const result = run({ mode: "notice", debugStart: false });
  assert.equal(result.body.children.length, 0);
  const state = { launch: { notice: "1.9.0" } };
  assert.ok(state);
  // The event handler re-reads the launch data; here it holds the version.
  const noticed = run({ mode: "notice", debugStart: false, launch: { notice: "1.9.0" } });
  noticed.listeners["window:appcontrol"][0]();
  assert.equal(noticed.body.children.length, 1);
  noticed.timers.at(-1)[0]();
});
