// The store service's entry points as Tizen calls them. The controller, the data folder lookup
// and the fetch maker are replaced by recorders (their own tests cover them); these tests pin
// how the entry point starts the store once, stops it at any moment and passes it its world.
import assert from "node:assert/strict";
import fs, { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
// The service runs from <widget>/service/; build/ stands in for the widget.
const widgetDir = path.join(here, "..", "build");
const entry = path.join(widgetDir, "service", "index.js");

const controller = require("../build/service/controller.js");
const port = require("../build/service/port.js");
const privateData = require("../build/service/private-data.js");
const { packageCommand, sdbShell } = require("@tizenshelf/core/dist/sdb");

let starts;
let found;
controller.startStore = (deps) => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  starts.push({ deps, resolve, reject });
  return promise;
};
privateData.findDataDir = () => found();

const realVersion = process.version;
beforeEach(() => {
  starts = [];
  found = () => null;
});
after(() => {
  Object.defineProperty(process, "version", { value: realVersion });
  rmSync(path.join(widgetDir, "ca"), { recursive: true, force: true });
});

function load() {
  process.removeAllListeners("uncaughtExceptionMonitor");
  delete require.cache[entry];
  delete globalThis.tizen;
  return require(entry);
}

const turn = () => new Promise((resolve) => setImmediate(resolve));
const dataDir = () => tempDir("os-store-entry-");
const events = (dir) =>
  readFileSync(path.join(dir, "tizenshelf.log"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .map((line) => [line.e, line.x]);
const fakeStore = () => {
  const store = { stops: 0, handoffs: 0 };
  store.stop = () => (store.stops += 1);
  store.checkHandoff = () => (store.handoffs += 1);
  return store;
};

test("the store starts once in its private folder, with the TV's world, and stops on exit", async () => {
  const dir = dataDir();
  found = () => dir;
  const service = load();
  service.onStart();
  service.onStart();
  await turn();
  assert.equal(starts.length, 1, "a second start while starting is ignored");
  const { deps } = starts[0];
  assert.equal(deps.dataDir, dir);
  assert.equal(deps.widgetDir, widgetDir);
  assert.equal(deps.stageDir, "/home/owner/share/tmp/sdk_tools");
  assert.deepEqual(deps.sdb, { packageCommand, sdbShell });
  assert.equal(typeof deps.fetch, "function");
  assert.ok(deps.now() instanceof Date);
  assert.equal("mirrors" in deps, false, "a release build uses the real catalog");
  assert.throws(deps.runtime, (error) => error.path.startsWith(path.join(widgetDir, "runtime")));

  const store = fakeStore();
  starts[0].resolve(store);
  await turn();
  service.onStart();
  assert.equal(starts.length, 1, "a running store is not started again");
  service.onRequest();
  assert.equal(store.handoffs, 1, "a request looks for the installer's handoff again");
  service.onExit();
  assert.equal(store.stops, 1);
  service.onRequest();
  assert.equal(store.handoffs, 1);
  assert.deepEqual(
    events(dir).map(([event]) => event),
    ["service-start", "request", "service-exit", "request"]
  );
  assert.deepEqual(events(dir)[0][1], { node: process.version, owner: true });
});

test("a crash of the service stands in its log", async () => {
  const dir = dataDir();
  found = () => dir;
  load().onStart();
  await turn();
  process.emit("uncaughtExceptionMonitor", new Error("no such tv"));
  const [event, stack] = events(dir).at(-1);
  assert.equal(event, "service-crash");
  assert.match(stack, /no such tv[\s\S]*service-entry\.test/);
});

test("without a private folder nothing starts, and a later start tries again", async () => {
  const service = load();
  service.onStart();
  await turn();
  assert.equal(starts.length, 0);
  const dir = dataDir();
  found = () => dir;
  service.onStart();
  await turn();
  assert.equal(starts.length, 1);
});

test("a failed lookup of the folder, or a failed start, leaves the service ready to start again", async () => {
  const dir = dataDir();
  let calls = 0;
  found = () => {
    calls += 1;
    if (calls === 1) return null;
    throw new Error("lookup failed");
  };
  const service = load();
  service.onStart();
  await turn();
  assert.equal(starts.length, 0);
  found = () => dir;
  service.onStart();
  await turn();
  starts[0].reject(new Error("api down"));
  await turn();
  assert.ok(
    events(dir).some(
      ([event, detail]) => event === "service-start-failed" && /api down/.test(detail)
    )
  );
  service.onStart();
  await turn();
  assert.equal(starts.length, 2);
});

test("a request starts the store again after a failed start, and only then", async () => {
  const dir = dataDir();
  const service = load();
  service.onStart();
  await turn();
  assert.equal(starts.length, 0, "no private folder yet");
  found = () => dir;
  service.onRequest();
  service.onRequest();
  await turn();
  assert.equal(starts.length, 1);
  starts[0].reject(Object.assign(new Error("no space left"), { code: "ENOSPC" }));
  await turn();
  service.onRequest();
  await turn();
  assert.equal(starts.length, 2);
  starts[1].resolve(null);
  await turn();
  service.onRequest();
  await turn();
  assert.equal(starts.length, 2, "a twin has the port: nothing failed");
});

test("a start that throws before it returns leaves the service ready to start again", async () => {
  const dir = dataDir();
  found = () => dir;
  let throws = true;
  const recorded = controller.startStore;
  controller.startStore = (deps) => {
    if (throws) throw Object.assign(new Error("no icons folder"), { code: "ENOTDIR" });
    return recorded(deps);
  };
  try {
    const service = load();
    service.onStart();
    await turn();
    assert.ok(
      events(dir).some(
        ([event, detail]) => event === "service-start-failed" && /no icons folder/.test(detail)
      )
    );
    // Before, the service stayed "starting" for good and ignored every later start.
    throws = false;
    service.onStart();
    await turn();
    assert.equal(starts.length, 1);
  } finally {
    controller.startStore = recorded;
  }
});

test("a twin holding the port leaves this service idle; a store that frees the port later takes over", async () => {
  const dir = dataDir();
  found = () => dir;
  const service = load();
  service.onStart();
  await turn();
  starts[0].resolve(null);
  await turn();
  assert.deepEqual(events(dir).at(-1), ["service-start", { node: process.version, owner: false }]);
  service.onRequest();
  const late = fakeStore();
  starts[0].deps.onLate(late);
  service.onRequest();
  assert.equal(late.handoffs, 1);
  service.onStop();
  assert.equal(late.stops, 1);
  const tooLate = fakeStore();
  starts[0].deps.onLate(tooLate);
  assert.equal(tooLate.stops, 1, "a store that starts after the stop is stopped at once");
});

test("a service that waits for the port ends once its package was replaced, and when it is stopped", async (t) => {
  const config = path.join(widgetDir, "config.xml");
  const version = (number) =>
    writeFileSync(
      config,
      `<widget xmlns:tizen="http://tizen.org/ns/widgets" version="${number}"><name>TizenShelf</name><tizen:application id="TizenShelf.App" package="TizenShelf"/></widget>`
    );
  t.after(() => rmSync(config, { force: true }));
  const dir = dataDir();
  found = () => dir;
  version("1.0.1");
  const service = load();
  service.onStart();
  await turn();
  starts[0].resolve(null);
  await turn();
  assert.equal(starts[0].deps.wanted(), true);
  rmSync(config);
  assert.equal(starts[0].deps.wanted(), true, "the TV is putting the package in place");
  version("1.0.2");
  assert.equal(starts[0].deps.wanted(), false);
  assert.equal(events(dir).at(-1)[0], "service-end");
  version("1.0.1");
  service.onStart();
  await turn();
  assert.equal(starts[1].deps.wanted(), true);
  assert.equal(starts[0].deps.wanted(), false, "one start waits, the last");
  service.onStop();
  assert.equal(starts[1].deps.wanted(), false);
});

test("a stop while the store is starting stops it as soon as it is up", async () => {
  const dir = dataDir();
  found = () => dir;
  const service = load();
  service.onStart();
  await turn();
  service.onStop();
  const store = fakeStore();
  starts[0].resolve(store);
  await turn();
  assert.equal(store.stops, 1);
  service.onRequest();
  assert.equal(store.handoffs, 0);

  service.onStart();
  await turn();
  service.onStop();
  starts[1].resolve(null);
  await turn();
  assert.equal(starts.length, 2);
});

test("https gets each root of the widget on its own: on Node 4 at once, else when one is missing", async (t) => {
  const roots = require("@tizenshelf/core/dist/roots");
  const made = [];
  const createRoots = roots.createRoots;
  roots.createRoots = (read, atOnce) => (made.push([read(), atOnce]), createRoots(read, atOnce));
  t.after(() => {
    roots.createRoots = createRoots;
    Object.defineProperty(process, "version", { value: realVersion });
  });
  mkdirSync(path.join(widgetDir, "ca"), { recursive: true });
  // Node 4 reads only the first certificate of a `ca` string.
  const one = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----";
  const two = "-----BEGIN CERTIFICATE-----\nBBBB\n-----END CERTIFICATE-----";
  writeFileSync(path.join(widgetDir, "ca", "roots.pem"), one + "\n" + two + "\n");
  for (const version of ["v4.4.3", "v12.14.1"]) {
    Object.defineProperty(process, "version", { value: version });
    load();
  }
  rmSync(path.join(widgetDir, "ca"), { recursive: true });
  load();
  assert.deepEqual(made, [
    [[one, two], true],
    [[one, two], false],
    [[], false]
  ]);
});

test("a test build passes its catalog mirrors and trusted root to the store", async (t) => {
  globalThis.TIZENSHELF_TEST_BUILD = true;
  globalThis.TIZENSHELF_TEST_CONFIG = JSON.stringify({
    mirrors: ["http://a", "http://b"],
    root: { v: 1 }
  });
  t.after(() => {
    delete globalThis.TIZENSHELF_TEST_BUILD;
    delete globalThis.TIZENSHELF_TEST_CONFIG;
  });
  const dir = dataDir();
  found = () => dir;
  load().onStart();
  await turn();
  assert.deepEqual(starts[0].deps.mirrors, ["http://a", "http://b"]);
  assert.deepEqual(starts[0].deps.root, { v: 1 });
});

test("when no known folder is there, the one tizen names is used", async () => {
  const dir = dataDir();
  const service = load();
  globalThis.tizen = {
    filesystem: {
      resolve: (name, ok) => ok({ toURI: () => "file://" + dir })
    }
  };
  try {
    service.onStart();
    await turn();
  } finally {
    delete globalThis.tizen;
  }
  assert.equal(starts[0].deps.dataDir, dir);
});

test("a service an app's check started ends itself; a request that still comes starts it again", async (t) => {
  const realSetTimeout = globalThis.setTimeout;
  t.after(() => (globalThis.setTimeout = realSetTimeout));
  let timers = [];
  globalThis.setTimeout = (fn) => timers.push(fn);
  const wait = () => {
    const due = timers;
    timers = [];
    due.forEach((fn) => fn());
  };
  const dir = dataDir();
  found = () => dir;
  const service = load();
  let cmd = "check";
  let caller = "Abc123defg.App";
  let exits = 0;
  globalThis.tizen = {
    application: {
      getCurrentApplication: () => ({
        exit: () => {
          exits += 1;
          if (exits > 1) throw new Error("not now");
        },
        getRequestedAppControl: () => ({
          appControl: { data: [{ key: "cmd", value: [cmd] }] },
          callerAppId: caller
        })
      })
    }
  };
  t.after(() => delete globalThis.tizen);
  const begin = async () => {
    for (let i = 0; i < 3; i += 1) await turn();
    const store = { ...fakeStore(), looks: 0, look: () => (store.looks += 1), callers: [] };
    store.opened = (packageId) => store.callers.push(packageId);
    store.stop = () => (store.stops += 1);
    store.pageSeen = () => false;
    store.updatesItself = () => false;
    store.busy = () => false;
    starts.at(-1).resolve(store);
    await turn();
    return store;
  };
  service.onStart();
  service.onRequest();
  const first = await begin();
  assert.deepEqual(first.callers, ["Abc123defg"], "the app that started the service was opened");
  caller = undefined;
  service.onRequest();
  assert.equal(first.callers.length, 1, "a TV that does not name the app says nothing");
  assert.equal(first.looks, 1, "a check while it runs looks at the catalog");
  wait();
  assert.deepEqual([first.stops, exits], [1, 1]);
  // (the TV let it live)
  service.onRequest();
  const second = await begin();
  assert.equal(starts.length, 2);
  wait();
  assert.deepEqual([second.stops, exits], [1, 2]);
  assert.ok(events(dir).some(([event]) => event === "service-end-failed"));
  cmd = "start";
  service.onRequest();
  const page = await begin();
  assert.deepEqual(page.callers, []);
  cmd = "check";
  service.onRequest();
  wait();
  assert.equal(page.stops, 0, "one the store's page started stays");
});

test("a service without the port passes an app's look on to the one that has it", async (t) => {
  const told = [];
  t.mock.method(port, "tellTwin", async (...args) => void told.push(args));
  const dir = dataDir();
  found = () => dir;
  const service = load();
  let caller = "Abc123defg.App";
  globalThis.tizen = {
    application: {
      getCurrentApplication: () => ({
        exit: () => undefined,
        getRequestedAppControl: () => ({
          appControl: { data: [{ key: "cmd", value: ["check"] }] },
          callerAppId: caller
        })
      })
    }
  };
  t.after(() => {
    service.onExit();
    delete globalThis.tizen;
  });
  service.onStart();
  service.onRequest();
  await turn();
  assert.deepEqual(told, [], "not before it knows that the port is taken");
  starts[0].resolve(null);
  await turn();
  caller = undefined;
  service.onRequest();
  assert.deepEqual(told, [
    [dir, 2790, "Abc123defg"],
    [dir, 2790, ""]
  ]);
});

test("the service ends when the TV removes its package, or puts it there again", async (t) => {
  const config = path.join(widgetDir, "config.xml");
  const write = () => writeFileSync(config, '<widget version="0.9.0"/>');
  // (the watch alone does not keep a program running)
  const awake = setInterval(() => {}, 1000);
  t.after(() => {
    clearInterval(awake);
    rmSync(config, { force: true });
  });
  const look = fs.watchFile;
  t.mock.method(fs, "watchFile", (file, options, changed) =>
    look(file, { ...options, interval: 10 }, changed)
  );
  const ended = async (change) => {
    write();
    found = dataDir;
    const service = load();
    const store = fakeStore();
    const gone = new Promise((resolve) => (store.stop = resolve));
    service.onStart();
    await turn();
    starts.at(-1).resolve(store);
    // (the first look, which the next ones are compared with)
    await new Promise((resolve) => setTimeout(resolve, 100));
    change();
    await gone;
  };
  await ended(() => rmSync(config));
  await ended(() => {
    writeFileSync(config + ".new", readFileSync(config));
    renameSync(config + ".new", config);
  });
});
