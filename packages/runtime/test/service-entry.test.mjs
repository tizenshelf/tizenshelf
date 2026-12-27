// The service entry points Tizen calls, with a fake tizen global. The TV's shared folder is
// redirected to a temp folder, and the sandbox and relauncher are replaced by recorders: their
// own tests cover them, these tests cover what the entry point asks of them.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs, { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.join(here, "..", "build");
const entry = path.join(build, "service", "index.js");
// Where a packed app keeps app.json, relative to its service (build/ stands in for the app).
const configDir = path.join(build, "tizenshelf");

const files = require("../build/service/files.js");
const sandbox = require("../build/service/sandbox.js");
const relaunch = require("../build/service/relaunch.js");

const shared = tempDir("os-entry-shared-");
const toShared = (file) =>
  file.startsWith(files.SHARED_DIR) ? shared + file.slice(files.SHARED_DIR.length) : file;
for (const name of ["makeFolders", "writeSafely", "readSmallFile", "appendSafely"]) {
  const real = files[name];
  files[name] = (file, ...rest) => real(toShared(file), ...rest);
}

// The test-status check looks at the folder itself.
const realLstat = fs.lstatSync;
fs.lstatSync = (file, ...rest) => realLstat(toShared(String(file)), ...rest);

// Each load listens for what nobody catches; on the TV each service has a process of its own.
process.setMaxListeners(0);

let services;
let relaunchers;
let serviceFails = false;
sandbox.runModuleService = (code, options) => {
  if (serviceFails) throw new Error("bad module");
  const record = { code, options, stops: 0 };
  services.push(record);
  return { stop: () => (record.stops += 1) };
};
relaunch.createRelauncher = (deps) => {
  const record = { deps, requests: 0 };
  relaunchers.push(record);
  return {
    request: async () => (record.requests += 1),
    isBusy: () => record.busy === true,
    isAttached: () => record.attached === true,
    pageAsks: () => record.asks ?? null,
    cancel: () => (record.cancels = (record.cancels ?? 0) + 1)
  };
};

beforeEach(() => {
  services = [];
  relaunchers = [];
  serviceFails = false;
  rmSync(path.join(shared, "status"), { recursive: true, force: true });
  rmSync(path.join(shared, "updates.json"), { force: true });
});
after(() => {
  rmSync(configDir, { recursive: true, force: true });
  delete globalThis.tizen;
});

const APP = {
  entryId: "mod",
  packageId: "TsAAAAAAAA",
  kind: "module",
  appName: "Mod",
  appPath: "app/index.html",
  websiteURL: null,
  main: null,
  serviceFile: "tizenshelf/mod-service.js",
  evaluateScriptOnDocumentStart: false,
  keys: [],
  hosts: ["api.example"],
  debugStart: false,
  moduleVersion: "1.0.0"
};

// A fresh copy of the entry point (its state is per process on the TV), with app.json and tizen set.
function load(app, tizen) {
  rmSync(configDir, { recursive: true, force: true });
  if (app) {
    mkdirSync(configDir, { recursive: true });
    writeFileSync(path.join(configDir, "app.json"), JSON.stringify(app));
    writeFileSync(path.join(configDir, "mod-service.js"), "/* the module's service */");
    writeFileSync(path.join(configDir, "main.js"), "window.mod = 1;");
  }
  if (tizen) globalThis.tizen = tizen;
  else delete globalThis.tizen;
  delete require.cache[entry];
  return require(entry);
}

// What a TV gives the service; `resolve` is how wgt-private answers.
function fakeTizen(dir, { resolve = "ok", launchFails = false, version = "9.0" } = {}) {
  const fake = {
    command: undefined,
    launched: [],
    answers: [],
    fronts: [],
    frontFails: false,
    exits: 0,
    ApplicationControl: function (operation, uri, mime, category, data) {
      this.operation = operation;
      this.data = data;
    },
    ApplicationControlData: function (key, value) {
      this.key = key;
      this.value = value;
    },
    systeminfo: { getCapability: () => version },
    application: {
      launchAppControl(control, appId) {
        if (launchFails) throw new Error("launch refused");
        fake.launched.push([appId, control.data.map((item) => [item.key, item.value])]);
      },
      launch(appId) {
        if (fake.frontFails) throw new Error("not now");
        fake.fronts.push(appId);
      },
      getAppsContext(done) {
        done([{ appId: "TsAAAAAAAA.App" }, { appId: "Other.App" }]);
      },
      getCurrentApplication() {
        return {
          exit() {
            fake.exits += 1;
          },
          getRequestedAppControl() {
            if (fake.command === "unreadable") throw new Error("no request");
            const data = [{ key: "other", value: ["x"] }];
            if (fake.command) data.push({ key: "cmd", value: [fake.command] });
            return {
              appControl: { data },
              replyResult: (reply) => {
                if (fake.answerFails) throw new Error("no reply wanted");
                fake.answers.push(reply.map((item) => item.value));
              }
            };
          }
        };
      }
    },
    filesystem: {
      resolve(name, ok, fail, mode) {
        assert.equal(name, "wgt-private");
        assert.equal(mode, "rw");
        if (resolve === "ok") ok({ toURI: () => "file://" + encodeURI(dir) });
        else if (resolve === "relative") ok({ toURI: () => "wgt-private" });
        else if (resolve === "error") fail(new Error("denied"));
        else throw new Error("no filesystem");
      }
    }
  };
  return fake;
}

const privateDir = () => tempDir("os-entry-data- x");
const events = (dir) =>
  readFileSync(path.join(dir, "tizenshelf.log"), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse)
    .map((line) => [line.e, line.x]);
const status = () =>
  JSON.parse(readFileSync(path.join(shared, "status", "TsAAAAAAAA.json"), "utf8")).state;

test("with its private folder the module service starts there, with the declared hosts, and stops", () => {
  const dir = privateDir();
  const tizen = fakeTizen(dir);
  const service = load(APP, tizen);
  service.onStart();
  assert.equal(services.length, 1);
  const { code, options } = services[0];
  assert.equal(code, "/* the module's service */");
  assert.equal(options.dataDir, dir, "the folder name is decoded from the file URI");
  assert.equal(options.moduleDir, path.join(build, "module"));
  assert.equal(options.entryFile, path.join(configDir, "mod-service.js"));
  assert.deepEqual(options.hosts, ["api.example"]);
  assert.equal(options.tizen, tizen);
  options.log("guard: fs.open refused");
  assert.deepEqual(
    events(dir).map(([event]) => event),
    ["service-start", "module-service-start", "guard"]
  );
  assert.deepEqual(events(dir)[0][1], { node: process.version, entry: "mod" });
  service.onStop();
  service.onExit();
  assert.equal(services[0].stops, 2);
  assert.equal(existsSync(path.join(shared, "status")), false, "nothing about it is shared");
});

test("without a private folder no module service starts, and a bare state is shared", () => {
  for (const mode of ["error", "throw", "relative"]) {
    const service = load(APP, fakeTizen(privateDir(), { resolve: mode }));
    service.onStart();
    assert.equal(services.length, 0, mode);
    assert.equal(status(), "data-dir-unavailable", mode);
  }
  const service = load(APP, undefined);
  service.onStart();
  service.onRequest();
  service.onStop();
  service.onExit();
  assert.equal(services.length, 0);
  assert.equal(status(), "data-dir-unavailable");
});

test("a module without a service, or one that fails to load, leaves the app running", () => {
  const dir = privateDir();
  load({ ...APP, serviceFile: null, hosts: undefined }, fakeTizen(dir)).onStart();
  assert.equal(services.length, 0);
  serviceFails = true;
  const failing = load({ ...APP, hosts: undefined }, fakeTizen(dir));
  failing.onStart();
  failing.onStop();
  assert.ok(
    events(dir).some(
      ([event, detail]) => event === "module-service-failed" && /bad module/.test(detail)
    )
  );
});

test("a throw in a module's server callback costs that request, not the service", async () => {
  // In a process of its own: what nobody catches ends it, as on the TV.
  const dir = privateDir();
  load(APP, null);
  writeFileSync(
    path.join(configDir, "mod-service.js"),
    `require("http").createServer(function (request, response) {
       if (request.url === "/up") return response.end("up");
       tizen.asked();
       throw new Error("boom");
     }).listen(0, "127.0.0.1", function () { tizen.port(this.address().port); });`
  );
  const child = `
    const http = require("http");
    let port;
    const get = (path) => http.get({ host: "127.0.0.1", port, path }, () => {
      console.log("answered " + path);
      process.exit();
    }).on("error", () => {});
    globalThis.tizen = {
      filesystem: { resolve: (name, ok) => ok({ toURI: () => "file://" + encodeURI(process.argv[2]) }) },
      port: (value) => { port = value; get("/boom"); },
      asked: () => setImmediate(get, "/up")
    };
    require(process.argv[1]).onStart();`;
  const output = await new Promise((resolve) => {
    execFile(process.execPath, ["-e", child, entry, dir], { timeout: 10000 }, (error, out, err) =>
      resolve(out || err)
    );
  });
  assert.equal(output, "answered /up\n");
  assert.deepEqual(events(dir).at(-1), ["module-callback-failed", "Error: boom"]);
});

test("a module service without declared hosts reaches none", () => {
  load({ ...APP, hosts: undefined }, fakeTizen(privateDir())).onStart();
  assert.deepEqual(services[0].options.hosts, []);
});

function writeUpdates(apps) {
  writeFileSync(
    path.join(shared, "updates.json"),
    JSON.stringify({ apps, checkedAt: Date.now(), language: "de" })
  );
}

test("the page's question is answered with the update to offer, once, and launches nothing", () => {
  writeUpdates({ TsAAAAAAAA: { version: "1.9.0", notified: false } });
  // a TV gives an app without a file privilege no private folder
  const tizen = fakeTizen(privateDir(), { resolve: "fails" });
  const service = load(APP, tizen);
  service.onStart();
  tizen.command = "notice";
  service.onRequest();
  assert.deepEqual(tizen.answers.pop(), [["ask", "1.9.0", "de"]]);
  service.onRequest();
  assert.deepEqual(tizen.answers.pop(), [["fresh"]]);
  const again = load(APP, tizen);
  again.onStart();
  again.onRequest();
  assert.deepEqual(tizen.answers.pop(), [["fresh"]], "the next start remembers it");
  rmSync(path.join(shared, "updates.json"));
  tizen.command = "notice";
  service.onRequest();
  assert.deepEqual(tizen.answers.pop(), [["stale"]]);
  assert.deepEqual(tizen.launched, []);
});

test("a page that is relaunched hears of the update with its answer", () => {
  const tizen = fakeTizen(privateDir());
  const service = load(
    { ...APP, debugStart: true, websiteURL: "https://site.example/tv", main: "tizenshelf/main.js" },
    tizen
  );
  service.onStart();
  tizen.command = "relaunch-debug";
  service.onRequest();
  writeUpdates({ TsAAAAAAAA: { version: "1.9.0" } });
  service.onRequest();
  assert.deepEqual(tizen.answers, [[["exit", "stale"]], [["exit", "fresh", "1.9.0", "de"]]]);
});

// A clock of the test's own (the TV's Node test runner has no mock timers): `tick` moves it on.
function fakeClock(t) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  let now = 0;
  let timers = [];
  globalThis.setTimeout = (fn, ms) => {
    const timer = { fn, at: now + ms, unref() {} };
    timers.push(timer);
    return timer;
  };
  globalThis.clearTimeout = (timer) => (timers = timers.filter((other) => other !== timer));
  t.after(() => Object.assign(globalThis, real));
  return {
    tick(ms) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      due.forEach((timer) => timer.fn());
    }
  };
}

test("a widget's notice service ends 30 s after it was last asked; a module's service runs on", (t) => {
  const clock = fakeClock(t);
  const tizen = fakeTizen(privateDir(), { resolve: "fails" });
  const service = load({ ...APP, kind: "wgt", serviceFile: null }, tizen);
  service.onStart();
  clock.tick(20000);
  tizen.command = "notice";
  service.onRequest();
  clock.tick(29999);
  assert.equal(tizen.exits, 0, "asked 30 s ago, not yet");
  clock.tick(1);
  assert.equal(tizen.exits, 1);
  // One that cannot end itself says so and stays.
  const stuck = fakeTizen(privateDir(), { resolve: "fails" });
  stuck.application.getCurrentApplication = () => {
    throw new Error("not now");
  };
  load({ ...APP, kind: "wgt", serviceFile: null }, stuck).onStart();
  clock.tick(30000);
  const module = fakeTizen(privateDir());
  load(APP, module).onStart();
  clock.tick(120000);
  assert.equal(module.exits, 0);
});

test("a request that cannot be read, or an unknown command, changes nothing", () => {
  const dir = privateDir();
  const tizen = fakeTizen(dir);
  const service = load(APP, tizen);
  service.onStart();
  tizen.command = "unreadable";
  service.onRequest();
  tizen.command = "something-else";
  service.onRequest();
  assert.deepEqual(tizen.launched, []);
  const logged = events(dir);
  assert.ok(logged.some(([event]) => event === "request-read-error"));
  assert.ok(
    logged.some(([event, detail]) => event === "request" && detail.cmd === "something-else")
  );
  assert.ok(logged.some(([event, detail]) => event === "request" && detail.cmd === null));
});

test("relaunch-debug goes to the relauncher only for an app packed for debug starts", () => {
  const dir = privateDir();
  const debugApp = {
    ...APP,
    debugStart: true,
    websiteURL: "https://site.example/tv",
    main: "tizenshelf/main.js"
  };
  const tizen = fakeTizen(dir);
  const service = load(debugApp, tizen);
  service.onStart();
  tizen.command = "relaunch-debug";
  service.onRequest();
  assert.equal(relaunchers.length, 1);
  assert.equal(relaunchers[0].requests, 1);
  assert.equal(relaunchers[0].deps.appId, "TsAAAAAAAA.App");
  assert.deepEqual(relaunchers[0].deps.config, {
    websiteURL: "https://site.example/tv",
    evaluateScriptOnDocumentStart: false
  });
  assert.equal(relaunchers[0].deps.readScript(), "window.mod = 1;");

  for (const app of [APP, { ...debugApp, websiteURL: null }, { ...debugApp, main: null }]) {
    const other = fakeTizen(privateDir());
    const plain = load(app, other);
    plain.onStart();
    other.command = "relaunch-debug";
    plain.onRequest();
  }
  assert.equal(relaunchers.length, 1, "no relauncher without debug start, a website and a script");
  const plainDir = privateDir();
  const plainTizen = fakeTizen(plainDir);
  const plain = load(APP, plainTizen);
  plain.onStart();
  plainTizen.command = "relaunch-debug";
  plain.onRequest();
  assert.ok(
    events(plainDir).some(
      ([event, detail]) => event === "relaunch-unavailable" && detail.debugStart === false
    )
  );
});

test("relaunch-debug from the store is answered: exit while it starts the app, attach while it runs", () => {
  const dir = privateDir();
  const tizen = fakeTizen(dir);
  const service = load(
    { ...APP, debugStart: true, websiteURL: "https://site.example/tv", main: "tizenshelf/main.js" },
    tizen
  );
  // Asked before the service started: nothing to relaunch with yet.
  tizen.command = "relaunch-debug";
  service.onRequest();
  assert.deepEqual(tizen.answers, [[["exit"]]]);
  tizen.answers.length = 0;
  service.onStart();
  // What was logged before the start is written once the private folder is known.
  assert.ok(
    events(dir).some(
      ([event, detail]) => event === "relaunch-unavailable" && detail.debugStart === null
    )
  );
  service.onRequest();
  assert.deepEqual(tizen.answers, [[["exit", "stale"]]]);
  assert.equal(relaunchers[0].requests, 1);
  // A relaunch under way: no second relaunch. The app is not brought to the front before
  // DevTools drives it (the TV would start it without them), and is after.
  relaunchers[0].busy = true;
  service.onRequest();
  assert.deepEqual(tizen.answers, [[["exit", "stale"]], [["attach"]]]);
  assert.equal(relaunchers[0].requests, 1);
  assert.deepEqual(tizen.fronts, []);
  relaunchers[0].attached = true;
  service.onRequest();
  assert.equal(relaunchers[0].requests, 1);
  assert.deepEqual(tizen.fronts, ["TsAAAAAAAA.App"]);
  tizen.frontFails = true;
  service.onRequest();
  assert.ok(events(dir).some(([event]) => event === "front-failed"));
  // A request without a command is only logged.
  const answered = tizen.answers.length;
  tizen.command = undefined;
  service.onRequest();
  assert.equal(tizen.answers.length, answered);
  tizen.command = "relaunch-debug";
  // A request that wants no answer: the relaunch still runs.
  relaunchers[0].busy = false;
  tizen.answerFails = true;
  service.onRequest();
  assert.equal(relaunchers[0].requests, 2);
  assert.ok(events(dir).some(([event]) => event === "answer-failed"));
});

test("a site mod's page asks how it starts: attach or leave while its relaunch runs, else the store takes over", () => {
  const dir = privateDir();
  const tizen = fakeTizen(dir);
  const service = load(
    { ...APP, debugStart: true, websiteURL: "https://site.example/tv", main: "tizenshelf/main.js" },
    tizen
  );
  tizen.command = "begin";
  // Asked before the service started: it cannot start the app with DevTools.
  service.onRequest();
  assert.deepEqual(tizen.answers, [[["fail"]]]);
  tizen.answers.length = 0;
  service.onStart();
  service.onRequest();
  // The page hands its start to the store, with the update to offer; nothing is started yet.
  assert.deepEqual(tizen.answers, [[["store", "stale"]]]);
  assert.equal(relaunchers[0].requests, 0);
  relaunchers[0].asks = "attach";
  service.onRequest();
  assert.deepEqual(tizen.answers.at(-1), [["attach"]]);
  // A page started while the relaunch waits for the app to leave must go as well.
  relaunchers[0].asks = "leave";
  service.onRequest();
  assert.deepEqual(tizen.answers.at(-1), [["leave"]]);
  // The store cancels the start (Back on its screen, or another app's start).
  tizen.command = "cancel";
  service.onRequest();
  assert.equal(relaunchers[0].cancels, 1);
  assert.equal(relaunchers[0].requests, 0);
  assert.deepEqual(tizen.fronts, [], "the page asking is the one in front");
  // An app without debug start has nothing to begin.
  const plainTizen = fakeTizen(privateDir());
  const plain = load(APP, plainTizen);
  plain.onStart();
  plainTizen.command = "begin";
  plain.onRequest();
  assert.deepEqual(plainTizen.answers, [[["fail"]]]);
});

test("Tizen 6.0 delivers one request: the page's question starts the relaunch, and the service ends after it", () => {
  for (const [version, requests] of [
    ["6.0", 1],
    ["6.5", 0]
  ]) {
    const tizen = fakeTizen(privateDir(), { version });
    const service = load(
      {
        ...APP,
        debugStart: true,
        websiteURL: "https://site.example/tv",
        main: "tizenshelf/main.js"
      },
      tizen
    );
    service.onStart();
    tizen.command = "begin";
    service.onRequest();
    const relauncher = relaunchers.at(-1);
    assert.deepEqual(tizen.answers, [[["store", "stale"]]]);
    assert.equal(relauncher.requests, requests, version);
    assert.equal(tizen.exits, 0);
    relauncher.deps.onIdle();
    assert.equal(tizen.exits, requests, version);
  }
});

test("the relauncher's helpers: running apps, DevTools JSON, a pause, and a failure shown in the app", async (t) => {
  const dir = privateDir();
  const tizen = fakeTizen(dir);
  load(
    { ...APP, debugStart: true, websiteURL: "https://site.example/tv", main: "tizenshelf/main.js" },
    tizen
  ).onStart();
  const deps = relaunchers[0].deps;
  assert.deepEqual(await deps.listRunningApps(), ["TsAAAAAAAA.App", "Other.App"]);

  const server = http.createServer((request, response) =>
    response.end(request.url === "/json" ? '[{"type":"page"}]' : "not json")
  );
  t.after(() => server.close());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  assert.deepEqual(await deps.getJson(base + "/json"), [{ type: "page" }]);
  await assert.rejects(deps.getJson(base + "/other"), SyntaxError);
  // A port nothing listens on (not the one above: Node's agent may keep its socket).
  const closed = http.createServer();
  await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const gone = "http://127.0.0.1:" + closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(deps.getJson(gone + "/json"), { code: "ECONNREFUSED" });

  const started = Date.now();
  await deps.sleep(20);
  assert.ok(Date.now() - started >= 15);

  deps.onPort(33001);
  assert.equal(
    existsSync(path.join(shared, "test-status")),
    false,
    "a release bundle shares no port"
  );
  globalThis.TIZENSHELF_TEST_BUILD = true;
  try {
    deps.onPort(33002);
  } finally {
    delete globalThis.TIZENSHELF_TEST_BUILD;
  }
  const line = JSON.parse(
    readFileSync(path.join(shared, "test-status", "TsAAAAAAAA.jsonl"), "utf8")
  );
  assert.equal(line.port, 33002, "a test build shares the DevTools port");
  assert.ok(Math.abs(line.t - Date.now()) < 60000);

  deps.onFailure("SDB_NO_PORT");
  assert.deepEqual(tizen.launched, [["TsAAAAAAAA.App", [["error", ["SDB_NO_PORT"]]]]]);
  deps.log("relaunch-failed", "x");
  assert.ok(events(dir).some(([event]) => event === "relaunch-failed"));
});

test("without tizen the relauncher has no app list and a failure cannot be shown; a refusal is logged", async () => {
  const debugApp = {
    ...APP,
    debugStart: true,
    websiteURL: "https://site.example/tv",
    main: "tizenshelf/main.js"
  };
  load(debugApp, undefined).onStart();
  await assert.rejects(relaunchers[0].deps.listRunningApps(), /no tizen/);
  assert.doesNotThrow(() => relaunchers[0].deps.onFailure("SDB_NO_PORT"));

  const dir = privateDir();
  load(debugApp, fakeTizen(dir, { launchFails: true })).onStart();
  relaunchers[1].deps.onFailure("SDB_NO_PORT");
  assert.ok(
    events(dir).some(
      ([event, detail]) => event === "failure-note-failed" && /launch refused/.test(detail)
    )
  );
});

test("a missing app.json stops nothing: no service, no relauncher, requests are ignored", () => {
  const tizen = fakeTizen(privateDir());
  const service = load(null, tizen);
  service.onStart();
  tizen.command = "notice";
  service.onRequest();
  tizen.command = "relaunch-debug";
  service.onRequest();
  assert.equal(services.length, 0);
  assert.equal(relaunchers.length, 0);
  assert.deepEqual(tizen.launched, []);
});
