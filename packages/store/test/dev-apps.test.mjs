import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createDevApps, DEVTOOLS_MS, readDevBody } = require("../build/service/dev-apps.js");

const body = {
  id: "my-mod",
  name: "My",
  version: "1.0.0",
  appPath: "index.html",
  devUrl: "http://192.0.2.9:4567"
};

test("a request is checked, a refused queue forgets it, and an id of another app is refused", async () => {
  assert.throws(() => readDevBody({ ...body, keys: ["bad key"] }), /keys/);
  assert.throws(() => readDevBody({ ...body, name: "<b>" }), /name/);
  const records = new Map([["dev-taken", { entryId: "dev-taken", dev: false }]]);
  const apps = {
    get: (id) => records.get(id) ?? null,
    list: () => [...records.values()],
    put: () => {},
    remove: () => {}
  };
  let refuse = true;
  const dev = createDevApps({
    apps,
    installer: {},
    identity: () => null,
    runtime: () => ({}),
    isRunning: async () => false,
    sdbShell: async () => "",
    platformVersion: () => "9.0",
    submit: async () => {
      if (refuse) throw Object.assign(new Error("busy"), { code: "JOB_RUNNING" });
    },
    now: () => new Date(0),
    log: () => {}
  });
  await assert.rejects(dev.request(body), /busy/);
  assert.equal(dev.owns("dev-my-mod"), false);
  await assert.rejects(dev.request({ ...body, id: "taken" }), /another app/);
  await assert.rejects(dev.request({ ...body, id: "X" }), /id/);
  refuse = false;
  await dev.request(body);
  assert.equal(dev.owns("dev-my-mod"), true);
  // Without a certificate the job fails with its code instead of throwing.
  const result = await dev.run(
    { kind: "install", entryId: "dev-my-mod", reason: "user" },
    () => {}
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_IDENTITY");
  const none = await dev.run({ kind: "install", entryId: "dev-my-mod", reason: "user" }, () => {});
  assert.equal(none.code, "BAD_REQUEST");
  await dev.removeAll();
  dev.stop();
});

test("DevTools stops on stop() and a failing debug command leaves it off", async () => {
  const records = new Map([["a", { entryId: "a", packageId: "TsDevAAAAA", dev: true }]]);
  const apps = {
    get: (id) => records.get(id) ?? null,
    list: () => [...records.values()],
    put: () => {},
    remove: () => {}
  };
  let fail = false;
  const submitted = [];
  const commands = [];
  const dev = createDevApps({
    apps,
    installer: {},
    identity: () => null,
    runtime: () => ({}),
    isRunning: async () => false,
    sdbShell: async (command) => {
      commands.push(command);
      if (fail) throw new Error("sdb");
      return "";
    },
    platformVersion: () => "3.0",
    submit: async (job) => submitted.push(job.entryId),
    now: () => new Date(0),
    log: () => {}
  });
  await dev.setDevtools("a", true);
  assert.deepEqual(Object.keys(dev.devtools()), ["a"]);
  assert.deepEqual(commands, ["0 debug TsDevAAAAA.App 0"], "Tizen 3.0 wants a last argument");
  fail = true;
  await assert.rejects(dev.setDevtools("a", true), /sdb/);
  dev.stop();
  assert.deepEqual(dev.devtools(), {});
  await dev.removeAll();
  assert.deepEqual(submitted, ["a"]);
});

test("DevTools turns itself off after an hour, and says so in the log", async () => {
  const records = new Map([["a", { entryId: "a", packageId: "TsDevAAAAA", dev: true }]]);
  const logs = [];
  const dev = createDevApps({
    apps: { get: (id) => records.get(id) ?? null, list: () => [...records.values()] },
    installer: {},
    identity: () => null,
    runtime: () => ({}),
    isRunning: async () => false,
    sdbShell: async () => "",
    platformVersion: () => "9.0",
    submit: async () => {},
    now: () => new Date(0),
    log: (event, detail) => logs.push([event, detail])
  });
  const realSetTimeout = globalThis.setTimeout;
  let expire = null;
  globalThis.setTimeout = (fn, ms, ...rest) =>
    ms === DEVTOOLS_MS
      ? ((expire = fn), realSetTimeout(() => {}, 0))
      : realSetTimeout(fn, ms, ...rest);
  try {
    await dev.setDevtools("a", true);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.deepEqual(dev.devtools(), { a: new Date(DEVTOOLS_MS).toISOString() });
  expire();
  assert.deepEqual(dev.devtools(), {});
  assert.deepEqual(logs, [["devtools-expired", { entry: "a" }]]);
  // Turning it off, or asking for an app that is not there, needs no debug command.
  await dev.setDevtools("a", false);
  await assert.rejects(dev.setDevtools("b", true), { code: "NOT_INSTALLED" });
});

test("a development app that is running is not replaced, a failure of any kind is a failed job, and remove all skips a busy app", async () => {
  const records = new Map([
    ["dev-a", { entryId: "dev-a", packageId: "TsDevAAAAA", dev: true }],
    ["dev-b", { entryId: "dev-b", packageId: "TsDevBBBBB", dev: true }]
  ]);
  let running = true;
  const removed = [];
  const dev = createDevApps({
    apps: { get: (id) => records.get(id) ?? null, list: () => [...records.values()] },
    installer: {},
    identity: () => null,
    runtime: () => ({}),
    isRunning: async () => {
      if (running === "odd") throw "tizen stumbled";
      return running;
    },
    sdbShell: async () => "",
    platformVersion: () => "9.0",
    submit: async (job) => {
      if (job.kind === "remove" && job.entryId === "dev-a") throw new Error("busy");
      if (job.kind === "remove") removed.push(job.entryId);
    },
    now: () => new Date(0),
    log: () => {}
  });
  const job = { kind: "install", entryId: "dev-my-mod", reason: "user" };
  await dev.request(body);
  assert.equal((await dev.run(job, () => {})).code, "BUSY_APP_RUNNING");
  await assert.rejects(dev.setDevtools("dev-a", true), { code: "BUSY_APP_RUNNING" });
  assert.deepEqual(dev.devtools(), {});
  running = "odd";
  await dev.request(body);
  assert.deepEqual(await dev.run(job, () => {}), {
    entryId: "dev-my-mod",
    kind: "install",
    ok: false,
    code: "INSTALL_FAILED",
    message: "The install failed"
  });
  await dev.removeAll();
  assert.deepEqual(removed, ["dev-b"]);
});
