import assert from "node:assert/strict";
import fs, {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import {
  fakeCatalog,
  installerDeps,
  moduleArtifact,
  NOW,
  runtime,
  tempDir,
  testIdentity
} from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { createAppsStore } = require("../build/service/apps.js");
const { createFetch } = require("../build/service/catalog-sync.js");
const { createInstaller, KEEP_DAYS, withVersion } = require("../build/service/installer.js");
const { createQueue } = require("../build/service/queue.js");
const { ensureRealDir, stageFile, sweepStaged, unstage } = require("../build/service/stage.js");

const PACKAGE_ID = core.packageIdFor("demo-app");

function setup(overrides = {}) {
  const fixture = installerDeps({
    ...overrides,
    deps: { sleep: async () => {}, settleTries: 3, ...overrides.deps }
  });
  const catalog = fakeCatalog(moduleArtifact("demo-app", "1.0.0"));
  const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
  const installer = createInstaller({ catalog, apps, ...fixture.deps });
  const events = [];
  const queue = createQueue({ run: installer.run });
  queue.onChange((event) => events.push(event));
  return { ...fixture, catalog, apps, installer, queue, events };
}

const job = (kind, reason = "user") => ({ kind, entryId: "demo-app", reason });
const widgetVersion = (signed) =>
  /<widget[^>]* version="([^"]+)"/.exec(
    core.zip
      .inflateEntry(core.zip.readZip(signed).find((entry) => entry.name === "config.xml"))
      .toString("utf8")
  )[1];

test("a staged package that changes while the old app is closed is not installed", async () => {
  const s = setup();
  assert.equal((await s.queue.enqueue(job("install"))).ok, true);
  s.catalog.byId.set("demo-app", moduleArtifact("demo-app", "1.1.0"));
  const sent = s.tv.commands.length;
  const { isRunning } = s.deps;
  s.deps.isRunning = (appId) => {
    for (const file of readdirSync(s.deps.stageDir))
      writeFileSync(path.join(s.deps.stageDir, file), "another package");
    return isRunning(appId);
  };
  const installer = createInstaller({ catalog: s.catalog, apps: s.apps, ...s.deps });
  const result = await installer.run(job("update", "auto"), () => {});
  assert.equal(result.code, "HASH_MISMATCH");
  assert.deepEqual(
    s.tv.commands.slice(sent).filter((command) => command.includes("vd_appinstall")),
    []
  );
  assert.deepEqual(readdirSync(s.deps.stageDir), []);
});

test("too little free space fails before the download; a TV that cannot say installs as before", async () => {
  const size = moduleArtifact("demo-app", "1.0.0").entry.artifact.size;
  const run = async (freeSpace) => {
    const s = setup({ deps: { freeSpace } });
    let fetched = 0;
    const artifact = s.catalog.artifact;
    s.catalog.artifact = (...args) => {
      fetched += 1;
      return artifact(...args);
    };
    const result = await s.queue.enqueue(job("install"));
    return { result, fetched };
  };
  const low = await run(async () => 3 * size - 1);
  assert.equal(low.result.code, "INSTALL_STAGING_FAILED");
  assert.equal(low.fetched, 0, "nothing downloaded");
  assert.equal((await run(async () => 3 * size)).result.ok, true);
  assert.equal((await run(async () => Promise.reject(new Error("no systeminfo")))).result.ok, true);
  // no storage unit listed reads as 0: unknown, not full
  assert.equal((await run(async () => 0)).result.ok, true);
});

test("the oldest copies kept for an undo make room for an install, and only when that is enough", async () => {
  const need = 3 * moduleArtifact("demo-app", "1.0.0").entry.artifact.size;
  const kept = Math.ceil(need / 4);
  const run = async (count) => {
    const numbers = [3, 1, 2].slice(0, count);
    // room for half of it, and what is deleted counts
    const freeSpace = async () => Math.floor(need / 2) + (count - left().length) * kept;
    const s = setup({ deps: { freeSpace } });
    const file = (n) => s.installer.keptFile("Kept00000" + n);
    const left = () => numbers.filter((n) => existsSync(file(n))).sort();
    mkdirSync(path.dirname(file(1)), { recursive: true });
    for (const n of numbers) {
      writeFileSync(file(n), Buffer.alloc(kept));
      s.apps.put({
        entryId: "kept-" + n,
        packageId: "Kept00000" + n,
        version: "2.0.0",
        counter: 2,
        status: "installed",
        policy: "ask",
        previous: { version: "1.0.0", counter: 1, sha256: "", expires: "2027-01-0" + n }
      });
    }
    const { code } = await s.queue.enqueue(job("install"));
    const undo = numbers.filter((n) => s.apps.get("kept-" + n).previous).sort();
    return { code, left: left(), undo };
  };
  assert.deepEqual(await run(3), { code: undefined, left: [3], undo: [3] });
  assert.deepEqual(await run(1), { code: "INSTALL_STAGING_FAILED", left: [3], undo: [3] });
});

test("a repack packs the installed version again with the store's new runtime", async () => {
  let shim = runtime.pageShim;
  const s = setup({ deps: { runtime: () => ({ ...runtime, pageShim: shim }) } });
  assert.equal((await s.queue.enqueue(job("install"))).ok, true);
  assert.equal(s.apps.get("demo-app").runtime, core.packer.runtimeHash(runtime));
  shim = Buffer.concat([runtime.pageShim, Buffer.from("\n// fixed")]);
  assert.equal((await s.queue.enqueue(job("update", "repack"))).ok, true);
  const record = s.apps.get("demo-app");
  assert.equal(record.version, "1.0.0");
  assert.equal(record.counter, 2);
  assert.equal(record.runtime, core.packer.runtimeHash({ ...runtime, pageShim: shim }));
  const packed = core.zip.readZip(s.tv.staged[1]).find((e) => e.name === "tizenshelf/shim.js");
  assert.deepEqual(core.zip.inflateEntry(packed), shim);
  // also when the catalog says now that the app needs a newer TV: it is on this one
  s.catalog.refuses = () => ({ tizen: "9.0" });
  assert.equal((await s.queue.enqueue(job("update", "repack"))).ok, true);
  // an app found on the TV: its version is known from then on
  s.catalog.refuses = () => null;
  s.apps.put({ ...s.apps.get("demo-app"), version: "" });
  assert.equal((await s.queue.enqueue(job("update", "repack"))).ok, true);
  assert.equal(s.apps.get("demo-app").version, "1.0.0");
  // the catalog's version is another one by now
  s.apps.put({ ...s.apps.get("demo-app"), version: "0.9.0" });
  assert.equal((await s.queue.enqueue(job("update", "repack"))).code, "REPACK_STALE");
});

test("an install runs download, verify, pack, sign and install in order, with the TV's percent", async () => {
  const s = setup();
  const result = await s.queue.enqueue(job("install"));
  assert.deepEqual(result, { entryId: "demo-app", kind: "install", ok: true });
  const steps = s.events.map((event) =>
    event.step === "install" ? "install:" + String(event.percent) : event.step
  );
  const downloads = steps.filter((step) => step === "download").length;
  assert.deepEqual(steps.slice(0, 2).concat(steps.slice(1 + downloads)), [
    "queued",
    "download",
    "verify",
    "pack",
    "sign",
    "install:0",
    "install:10",
    "install:55",
    "install:90",
    "install:100",
    "done"
  ]);
  // the bar moves with the download, in steps of 2 % at the least, from 0 to 100
  const percents = s.events
    .filter((event) => event.step === "download")
    .map((event) => event.percent);
  assert.equal(percents[0], 0);
  assert.equal(percents[percents.length - 1], 100);
  assert.ok(percents.length > 10 && percents.length <= 51, String(percents.length));
  percents.slice(1).forEach((p, i) => assert.ok(p >= percents[i] + 2, String(percents)));
  assert.equal(s.tv.commands.length, 1);
  assert.match(s.tv.commands[0], new RegExp("^0 vd_appinstall " + PACKAGE_ID + " "));
  const record = s.apps.get("demo-app");
  assert.equal(record.status, "installed");
  assert.equal(record.counter, 1);
  assert.equal(record.version, "1.0.0");
  assert.equal(record.packageId, PACKAGE_ID);
  assert.equal(record.policy, "auto");
  assert.equal(widgetVersion(s.tv.staged[0]), core.widgetVersionFor(1));
  assert.equal(
    core.hash.sha256Hex(readFileSync(s.installer.currentFile(PACKAGE_ID))),
    record.sha256
  );
  // The staged copy is gone once the TV has it.
  assert.equal(existsSync(s.tv.stagedPaths[0]), false);
  assert.match(path.basename(s.tv.stagedPaths[0]), /^[0-9a-f]{32}\.wgt$/);
  assert.deepEqual(readdirSync(s.deps.stageDir), []);
  // The package is signed.
  const names = core.zip.readZip(s.tv.staged[0]).map((entry) => entry.name);
  assert.ok(names.includes("author-signature.xml") && names.includes("signature1.xml"));
});

test("a community app is installed as ask, whatever the default, so it is never updated silently", async () => {
  const s = setup({ deps: { defaultPolicy: () => "auto" } });
  s.catalog.byId.get("demo-app").entry.badge = "community";
  await s.queue.enqueue(job("install"));
  assert.equal(s.apps.get("demo-app").policy, "ask");
});

test("a packed module carries the app's own icon when the store has one", async () => {
  const icon = Buffer.from("icon bytes");
  const asked = [];
  const s = setup({
    deps: {
      icon: async (entry) => {
        asked.push(entry.id);
        return icon;
      }
    }
  });
  await s.queue.enqueue(job("install"));
  assert.deepEqual(asked, ["demo-app"]);
  const files = core.zip.readZip(s.tv.staged[0]);
  const packed = files.find((entry) => entry.name === "tizenshelf/icon.png");
  assert.ok(core.zip.inflateEntry(packed).equals(icon));
});

test("a module without an icon carries the drawing of its letter tile", async () => {
  const tile = Buffer.from("letters");
  const s = setup({ deps: { icon: async () => null, tile: () => tile } });
  await s.queue.enqueue(job("install"));
  const files = core.zip.readZip(s.tv.staged[0]);
  const packed = files.find((entry) => entry.name === "tizenshelf/tile.png");
  assert.ok(core.zip.inflateEntry(packed).equals(tile));
});

test("two requests for one app run one install and both get its result", async () => {
  const s = setup();
  const first = s.queue.enqueue(job("install"));
  const second = s.queue.enqueue(job("install", "quiet-hours"));
  assert.equal(first, second);
  assert.equal(s.queue.list().length, 1);
  assert.equal(s.queue.list()[0].state, "queued");
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b);
  assert.equal(s.tv.commands.filter((command) => command.includes("vd_appinstall")).length, 1);
  assert.deepEqual(s.queue.list(), []);
  // Once it is over a new request is a new job.
  assert.equal((await s.queue.enqueue(job("update"))).ok, true);
  assert.equal(s.tv.commands.length, 2);
});

test("jobs for different apps run one after the other", async () => {
  const order = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const queue = createQueue({
    run: async (item) => {
      order.push("start " + item.entryId);
      if (item.entryId === "first-app") await gate;
      order.push("end " + item.entryId);
      return { entryId: item.entryId, kind: item.kind, ok: true };
    }
  });
  const a = queue.enqueue({ kind: "install", entryId: "first-app", reason: "user" });
  const b = queue.enqueue({ kind: "install", entryId: "second-app", reason: "user" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, ["start first-app"]);
  assert.deepEqual(
    queue.list().map((item) => item.state),
    ["running", "queued"]
  );
  release();
  await Promise.all([a, b]);
  assert.deepEqual(order, [
    "start first-app",
    "end first-app",
    "start second-app",
    "end second-app"
  ]);
});

test("a step without a percent does not keep the last one's", async () => {
  const seen = [];
  const queue = createQueue({
    run: async (_job, report) => {
      for (const event of [{ step: "download", percent: 100 }, { step: "sign" }]) {
        report(event);
        seen.push(queue.list()[0].percent);
      }
      return { ok: true };
    }
  });
  await queue.enqueue(job("install"));
  assert.deepEqual(seen, [100, undefined]);
});

test("a job that throws is a failed result, not a stuck queue", async () => {
  const queue = createQueue({
    run: (item) =>
      item.entryId === "broken-app"
        ? Promise.reject(Object.assign(new Error("boom"), { code: "ODD" }))
        : Promise.resolve({ entryId: item.entryId, kind: item.kind, ok: true })
  });
  const events = [];
  queue.onChange((event) => events.push(event.step));
  const broken = await queue.enqueue({ kind: "install", entryId: "broken-app", reason: "user" });
  assert.deepEqual(broken, {
    entryId: "broken-app",
    kind: "install",
    ok: false,
    code: "ODD",
    message: "boom"
  });
  assert.equal(
    (await queue.enqueue({ kind: "install", entryId: "fine-app", reason: "user" })).ok,
    true
  );
  assert.deepEqual(events, ["queued", "failed", "queued", "done"]);
});

test("a failed job stays known after its event, until the app is tried again", async () => {
  // The failure was only an event: a page that was closed or reconnecting never heard of it.
  let fail = true;
  const queue = createQueue({
    run: (item) =>
      Promise.resolve(
        fail
          ? { entryId: item.entryId, kind: item.kind, ok: false, code: "FETCH_TIMEOUT" }
          : { entryId: item.entryId, kind: item.kind, ok: true }
      )
  });
  await queue.enqueue({ kind: "update", entryId: "slow-app", reason: "quiet-hours" });
  await queue.enqueue({ kind: "install", entryId: "odd-app", reason: "phone" });
  assert.deepEqual(queue.failures(), {
    "slow-app": { kind: "update", reason: "quiet-hours", code: "FETCH_TIMEOUT" },
    "odd-app": { kind: "install", reason: "phone", code: "FETCH_TIMEOUT" }
  });
  // A copy: changing it changes nothing in the queue.
  queue.failures()["slow-app"].code = "X";
  assert.equal(queue.failures()["slow-app"].code, "FETCH_TIMEOUT");
  fail = false;
  await queue.enqueue({ kind: "update", entryId: "slow-app", reason: "user" });
  assert.deepEqual(Object.keys(queue.failures()), ["odd-app"]);
});

test("a job that throws something odd, or fails without saying why, gets the generic code", async () => {
  const queue = createQueue({
    run: (item) => {
      if (item.entryId === "odd-app") throw "not an error";
      return Promise.resolve({ entryId: item.entryId, kind: item.kind, ok: false });
    }
  });
  const events = [];
  queue.onChange((event) => events.push(event));
  const odd = await queue.enqueue({ kind: "install", entryId: "odd-app", reason: "user" });
  assert.deepEqual(odd, {
    entryId: "odd-app",
    kind: "install",
    ok: false,
    code: "INSTALL_FAILED",
    message: "The job failed"
  });
  const quiet = await queue.enqueue({ kind: "install", entryId: "quiet-app", reason: "user" });
  assert.equal(quiet.ok, false);
  assert.deepEqual(events.at(-1), {
    entryId: "quiet-app",
    kind: "install",
    reason: "user",
    step: "failed",
    code: "INSTALL_FAILED",
    message: "The job failed"
  });
});

test("an update signs a new package, keeps the old one for a week and raises the counter", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  const first = s.apps.get("demo-app");
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  const result = await s.queue.enqueue(job("update"));
  assert.equal(result.ok, true);
  const record = s.apps.get("demo-app");
  assert.equal(record.counter, 2);
  assert.equal(record.version, "1.1.0");
  assert.equal(widgetVersion(s.tv.staged[1]), core.widgetVersionFor(2));
  assert.deepEqual(record.previous, {
    version: "1.0.0",
    counter: 1,
    sha256: first.sha256,
    expires: new Date(NOW.getTime() + KEEP_DAYS * 86400000).toISOString()
  });
  assert.equal(core.hash.sha256Hex(readFileSync(s.installer.keptFile(PACKAGE_ID))), first.sha256);
  assert.equal(
    core.hash.sha256Hex(readFileSync(s.installer.currentFile(PACKAGE_ID))),
    record.sha256
  );
});

test("an update the TV took is done even when the store cannot save its copy", async () => {
  // A full disk failed the copy after the TV had installed: the job read as failed, the app stayed
  // "installing" until the next check, and that check threw away the copy to undo to.
  const s = setup();
  await s.queue.enqueue(job("install"));
  const first = s.apps.get("demo-app");
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  mkdirSync(s.installer.currentFile(PACKAGE_ID) + ".new");
  const result = await s.queue.enqueue(job("update"));
  assert.equal(result.ok, true);
  const record = s.apps.get("demo-app");
  assert.deepEqual([record.status, record.version, record.counter], ["installed", "1.1.0", 2]);
  assert.equal(record.sha256, undefined, "no copy, so nothing to repair from");
  assert.equal(existsSync(s.installer.currentFile(PACKAGE_ID)), false);
  // The version before is still there to undo to.
  assert.equal(record.previous.sha256, first.sha256);
  assert.equal(core.hash.sha256Hex(readFileSync(s.installer.keptFile(PACKAGE_ID))), first.sha256);
});

test("a failure while signing leaves the installed app as it was", async () => {
  const s = setup({ deps: { identity: () => null } });
  const fresh = await s.queue.enqueue(job("install"));
  assert.equal(fresh.code, "NO_IDENTITY");
  // Asked before anything is downloaded: a missing certificate costs no download every night.
  assert.deepEqual(
    s.events.map((event) => event.step),
    ["queued", "failed"]
  );
  assert.equal(s.apps.get("demo-app"), null);
  assert.deepEqual(s.tv.commands, []);

  const t = setup();
  await t.queue.enqueue(job("install"));
  const before = JSON.stringify(t.apps.get("demo-app"));
  const again = createInstaller({
    catalog: t.catalog,
    apps: t.apps,
    ...t.deps,
    identity: () => null
  });
  t.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  const failed = await again.run(job("update"), () => {});
  assert.equal(failed.code, "NO_IDENTITY");
  assert.equal(JSON.stringify(t.apps.get("demo-app")), before);
  assert.equal(t.tv.commands.length, 1);
});

test("a TV that refuses the install leaves no record of a first install and keeps an old one", async () => {
  const s = setup();
  s.tv.failNext = "INSTALL_REFUSED_AUTHOR";
  const refused = await s.queue.enqueue(job("install"));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "INSTALL_REFUSED_AUTHOR");
  assert.equal(s.apps.get("demo-app"), null);
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  s.tv.failNext = "INSTALL_REFUSED_CERT";
  const second = await s.queue.enqueue(job("update"));
  assert.equal(second.code, "INSTALL_REFUSED_CERT");
  const record = s.apps.get("demo-app");
  assert.equal(record.status, "installed");
  assert.equal(record.counter, 1);
  assert.equal(record.version, "1.0.0");
  assert.equal(record.next, undefined);
});

test("an unknown app, a running app and a tampered download are refused before anything installs", async () => {
  const s = setup();
  const unknown = await s.queue.enqueue({
    kind: "install",
    entryId: "nothing-app",
    reason: "user"
  });
  assert.equal(unknown.code, "UNKNOWN_ENTRY");
  assert.equal((await s.queue.enqueue(job("update"))).code, "NOT_INSTALLED");
  await s.queue.enqueue(job("install"));
  assert.equal((await s.queue.enqueue(job("install"))).code, "JOB_RUNNING");
  s.tv.running.add(PACKAGE_ID + ".App");
  assert.equal((await s.queue.enqueue(job("update"))).code, "BUSY_APP_RUNNING");
  assert.equal((await s.queue.enqueue(job("remove"))).code, "BUSY_APP_RUNNING");
  s.tv.running.clear();
  const item = s.catalog.byId.get("demo-app");
  const flipped = Buffer.from(item.data);
  flipped[flipped.length - 40] ^= 1;
  s.catalog.publish({ entry: item.entry, data: flipped });
  assert.equal((await s.queue.enqueue(job("update"))).code, "HASH_MISMATCH");
  assert.equal(s.tv.commands.length, 1);
});

test("start-up reconciliation settles installs the TV never confirmed, both ways", async () => {
  const s = setup();
  const base = {
    packageId: PACKAGE_ID,
    version: "1.0.0",
    counter: 1,
    status: "installing",
    policy: "ask",
    installedAt: NOW.toISOString(),
    sha256: "a".repeat(64),
    next: { version: "1.1.0", counter: 2 }
  };
  // The TV has the new widget: installed, with the counter it had.
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(2) });
  s.apps.put({
    ...base,
    entryId: "demo-app",
    previous: { version: "0", counter: 0, sha256: "b".repeat(64), expires: NOW.toISOString() }
  });
  await s.installer.reconcile();
  let record = s.apps.get("demo-app");
  assert.equal(record.status, "installed");
  assert.equal(record.counter, 2);
  assert.equal(record.version, "1.1.0");
  assert.equal(record.policy, "ask");
  assert.equal(record.next, undefined);
  assert.equal(record.previous, undefined);
  // The TV still has the old widget: the old counter stays.
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(1) });
  s.apps.put({ ...base, entryId: "demo-app" });
  await s.installer.reconcile();
  record = s.apps.get("demo-app");
  assert.equal(record.status, "installed");
  assert.equal(record.counter, 1);
  assert.equal(record.version, "1.0.0");
  // The TV has no such app: it was never installed.
  s.tv.installed.clear();
  s.apps.put({ ...base, entryId: "demo-app", counter: 0, version: "" });
  await s.installer.reconcile();
  assert.equal(s.apps.get("demo-app"), null);
});

/** The power goes during an update that the TV lists already; then a new store settles it. */
async function cutAfterListing(beforeTheStart = () => {}) {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  const { packageCommand } = s.tv.sdb;
  await new Promise((resolve) => {
    s.tv.sdb.packageCommand = (...args) => {
      void packageCommand(...args).then(resolve);
      return new Promise(() => {}); // nobody hears the end
    };
    void s.installer.run(job("update"), () => {});
  });
  s.tv.sdb.packageCommand = packageCommand;
  beforeTheStart(s.tv.stagedPaths[1]);
  // what the disk has, and no network
  const apps = createAppsStore(path.join(s.dir, "apps.json"));
  s.catalog.artifact = () => Promise.reject(new Error("offline"));
  const installer = createInstaller({ catalog: s.catalog, apps, ...s.deps });
  await installer.reconcile();
  return { ...s, apps, installer };
}

test("an update that was cut off is put in again from its own package, also when the TV lists it", async () => {
  const s = await cutAfterListing();
  assert.equal(s.apps.get("demo-app").version, "1.1.0");
  assert.equal((await s.installer.findTampered())[0].broken, true);
  assert.equal((await s.installer.run(job("repair", "repair"), () => {})).ok, true);
  assert.deepEqual(s.tv.staged.map(widgetVersion), ["1.0.1", "1.0.2", "1.0.3"]);
  const { version, counter, status, broken, staged } = s.apps.get("demo-app");
  assert.deepEqual(
    { version, counter, status, broken, staged },
    { version: "1.1.0", counter: 3, status: "installed", broken: undefined, staged: undefined }
  );
  assert.deepEqual(await s.installer.findTampered(), []);
  assert.deepEqual(readdirSync(s.deps.stageDir), []);
});

test("a package that another app changed after the cut is not put in", async () => {
  const s = await cutAfterListing((staged) => writeFileSync(staged, "another package"));
  assert.equal(s.apps.get("demo-app").sha256, undefined);
  assert.deepEqual(await s.installer.findTampered(), []);
});

test("remove uninstalls and forgets, and expired kept packages are deleted", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  await s.queue.enqueue(job("update"));
  const kept = s.installer.keptFile(PACKAGE_ID);
  assert.equal(existsSync(kept), true);
  const later = { ...s.deps, now: () => new Date(NOW.getTime() + 8 * 86400000) };
  createInstaller({ catalog: s.catalog, apps: s.apps, ...later }).purgeKept();
  assert.equal(existsSync(kept), false);
  assert.equal(s.apps.get("demo-app").previous, undefined);
  assert.equal(s.apps.get("demo-app").counter, 2);
  const removed = await s.queue.enqueue(job("remove"));
  assert.equal(removed.ok, true);
  assert.equal(s.tv.commands[s.tv.commands.length - 1], "0 vd_appuninstall " + PACKAGE_ID);
  assert.equal(s.apps.get("demo-app"), null);
  assert.equal(existsSync(s.installer.currentFile(PACKAGE_ID)), false);
  assert.equal((await s.queue.enqueue(job("remove"))).code, "NOT_INSTALLED");
});

test("a full disk never fails an install over apps.json, and the next save writes it", async () => {
  const s = setup();
  const file = path.join(s.dir, "apps.json");
  // apps.json cannot be written while a folder stands in its temporary file's place (any user).
  const block = () => mkdirSync(file + ".tmp", { recursive: true });
  const unblock = () => rmSync(file + ".tmp", { recursive: true, force: true });
  block();
  const installed = await s.queue.enqueue(job("install"));
  assert.equal(installed.ok, true);
  assert.equal(s.apps.get("demo-app").status, "installed");
  unblock();
  s.apps.put({ ...s.apps.get("demo-app"), policy: "manual" });
  const saved = createAppsStore(file).get("demo-app");
  assert.equal(saved.status, "installed");
  assert.equal(saved.policy, "manual");
});

test("apps.json survives a restart", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  const again = createAppsStore(path.join(s.dir, "apps.json"));
  assert.equal(again.list().length, 1);
  assert.equal(again.get("demo-app").counter, 1);
  assert.equal(again.get("other-app"), null);
});

test("staging uses a random exclusive file in a real folder and refuses links", () => {
  const dir = tempDir();
  const stage = path.join(dir, "sdk_tools");
  const a = stageFile(stage, Buffer.from("one"));
  const b = stageFile(stage, Buffer.from("two"));
  assert.notEqual(a, b);
  assert.equal(readFileSync(a, "utf8"), "one");
  assert.equal(lstatSync(a).mode & 0o777, 0o644);
  // A folder that is a link, or a file, is refused, and nothing is written through it.
  const victim = path.join(dir, "victim");
  mkdirSync(victim);
  symlinkSync(victim, path.join(dir, "linked"));
  assert.throws(() => stageFile(path.join(dir, "linked"), Buffer.from("x")), {
    code: "STAGE_FAILED"
  });
  assert.deepEqual(readdirSync(victim), []);
  writeFileSync(path.join(dir, "plain"), "x");
  assert.throws(() => ensureRealDir(path.join(dir, "plain")), { code: "STAGE_FAILED" });
});

test("staging fails cleanly where the folder cannot be made or written", () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "file"), "x");
  assert.throws(() => stageFile(path.join(dir, "file", "stage"), Buffer.from("x")), {
    code: "STAGE_FAILED",
    message: /cannot be used/
  });
  const locked = path.join(dir, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  assert.throws(() => stageFile(locked, Buffer.from("x")), {
    code: "STAGE_FAILED",
    message: /could not be staged/
  });
  assert.deepEqual(readdirSync(locked), []);
});

test("a staged file another app links to before it is written is refused and removed", () => {
  const dir = tempDir();
  const stage = path.join(dir, "stage");
  const planted = path.join(dir, "planted");
  const realFstat = fs.fstatSync;
  // The race: another app hard-links the fresh file between its creation and the check.
  fs.fstatSync = (fd) => {
    linkSync(path.join(stage, readdirSync(stage)[0]), planted);
    return realFstat(fd);
  };
  try {
    assert.throws(() => stageFile(stage, Buffer.from("package")), {
      code: "STAGE_FAILED",
      message: /not a plain file/
    });
  } finally {
    fs.fstatSync = realFstat;
  }
  assert.deepEqual(readdirSync(stage), []);
  assert.equal(readFileSync(planted, "utf8"), "", "nothing was written for the other app to read");
});

test("staged packages an install left behind are swept after an hour; nothing else is touched", () => {
  const dir = path.join(tempDir(), "sdk_tools");
  const now = Date.parse("2026-12-04T12:00:00Z");
  const old = stageFile(dir, Buffer.from("cut short"));
  const fresh = stageFile(dir, Buffer.from("under way"));
  const other = path.join(dir, "someone-elses.wgt");
  writeFileSync(other, "x");
  const linked = path.join(dir, "a".repeat(32) + ".wgt");
  symlinkSync(other, linked);
  const twoHoursAgo = new Date(now - 2 * 3600 * 1000);
  for (const file of [old, other]) utimesSync(file, twoHoursAgo, twoHoursAgo);
  utimesSync(fresh, new Date(now - 60 * 1000), new Date(now - 60 * 1000));
  sweepStaged(dir, now, 3600 * 1000);
  assert.deepEqual(
    [existsSync(old), existsSync(fresh), existsSync(other), lstatSync(linked).isSymbolicLink()],
    [false, true, true, true]
  );
  // A folder that cannot be read or written, or none at all: nothing happens, nothing throws.
  utimesSync(fresh, twoHoursAgo, twoHoursAgo);
  chmodSync(dir, 0o555);
  try {
    sweepStaged(dir, now, 3600 * 1000);
  } finally {
    chmodSync(dir, 0o755);
  }
  assert.equal(existsSync(fresh), true);
  sweepStaged(path.join(dir, "missing"), now, 3600 * 1000);
});

test("unstaging a file that is already gone is fine", () => {
  const file = stageFile(path.join(tempDir(), "stage"), Buffer.from("x"));
  unstage(file);
  assert.equal(existsSync(file), false);
  assert.doesNotThrow(() => unstage(file));
});

test("an install through a staging folder that is a link fails cleanly and changes nothing", async () => {
  const s = setup();
  const victim = path.join(s.dir, "victim");
  mkdirSync(victim);
  symlinkSync(victim, s.deps.stageDir);
  const result = await s.queue.enqueue(job("install"));
  assert.equal(result.code, "STAGE_FAILED");
  assert.deepEqual(readdirSync(victim), []);
  assert.equal(s.apps.get("demo-app"), null);
  assert.deepEqual(s.tv.commands, []);
});

test("a timeout after the TV took the package waits for it to land, keeps the file and sends nothing twice", async () => {
  const slept = [];
  const s = setup({ deps: { sleep: async () => slept.push("wait") } });
  s.tv.timeoutAfterInstall = true;
  const checks = [];
  const real = s.tv.appInfo;
  const result = await createInstaller({
    catalog: s.catalog,
    apps: s.apps,
    ...s.deps,
    appInfo: async (id) => {
      // (asked once before the install too: nothing is staged yet)
      if (s.tv.stagedPaths.length) checks.push(existsSync(s.tv.stagedPaths[0]));
      return real(id);
    }
  }).run(job("install"), () => {});
  assert.equal(result.ok, true);
  assert.equal(s.apps.get("demo-app").counter, 1);
  assert.equal(s.tv.commands.length, 1);
  assert.deepEqual(checks, [true], "the staged file was still there while it was polled");
  assert.equal(existsSync(s.tv.stagedPaths[0]), false);
});

test("a TV that closes the answer before its result line is waited for, not taken as a refusal", async () => {
  // The record went and the install read as failed, then the app showed up unmanaged by the store.
  const s = setup({ deps: { sleep: async () => undefined } });
  s.tv.closeBeforeResult = true;
  let asked = 0;
  const real = s.tv.appInfo;
  const result = await createInstaller({
    catalog: s.catalog,
    apps: s.apps,
    ...s.deps,
    appInfo: async (id) => {
      asked += 1;
      // Still installing at the first look.
      return asked === 1 ? null : real(id);
    }
  }).run(job("install"), () => {});
  assert.equal(result.ok, true);
  assert.deepEqual([s.apps.get("demo-app").status, s.tv.commands.length], ["installed", 1]);
});

test("a timeout where the TV never finishes ends as a failure, and the record goes back", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  s.tv.cutShort = true;
  const result = await s.queue.enqueue(job("update"));
  assert.equal(result.ok, false);
  assert.equal(s.apps.get("demo-app").counter, 1);
  assert.equal(s.apps.get("demo-app").status, "installed");
});

test("an expired catalog installs and updates nothing", async () => {
  const s = setup();
  s.catalog.expired = true;
  assert.equal((await s.queue.enqueue(job("install"))).code, "CATALOG_EXPIRED");
  assert.deepEqual(s.tv.commands, []);
});

test("a catalog that is late online is not told as a TV off the internet", async () => {
  const s = setup();
  s.catalog.expired = true;
  s.catalog.late = () => true;
  assert.equal((await s.queue.enqueue(job("install"))).code, "CATALOG_LATE");
  assert.deepEqual(s.tv.commands, []);
});

test("a request of another kind for a busy app is refused, not dropped", async () => {
  const s = setup();
  const events = [];
  s.queue.onChange((event) => events.push(event));
  const first = s.queue.enqueue(job("update", "quiet-hours"));
  const remove = await s.queue.enqueue(job("remove"));
  assert.equal(remove.code, "JOB_RUNNING");
  // The person is told (Update all skipped such an app without a word); a job the store started
  // on its own is not reported.
  assert.deepEqual(events.slice(1), [
    {
      entryId: "demo-app",
      kind: "remove",
      reason: "user",
      step: "failed",
      code: "JOB_RUNNING",
      message: "Another job for that app is already waiting or running"
    }
  ]);
  await s.queue.enqueue(job("remove", "repair"));
  assert.equal(events.length, 2);
  assert.equal(s.queue.active("demo-app").kind, "update");
  assert.equal(s.queue.active("other-app"), null);
  await first;
});

test("a run that throws at once is a failed job, and the next job still runs", async () => {
  const queue = createQueue({
    run: (item) => {
      if (item.entryId === "broken-app") throw new Error("thrown, not rejected");
      return Promise.resolve({ entryId: item.entryId, kind: item.kind, ok: true });
    }
  });
  const broken = await queue.enqueue({ kind: "install", entryId: "broken-app", reason: "user" });
  assert.equal(broken.ok, false);
  assert.equal(
    (await queue.enqueue({ kind: "install", entryId: "fine-app", reason: "user" })).ok,
    true
  );
});

test("a listener that throws does not stop the queue", async () => {
  const s = setup();
  s.queue.onChange(() => {
    throw new Error("closed stream");
  });
  assert.equal((await s.queue.enqueue(job("install"))).ok, true);
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  assert.equal((await s.queue.enqueue(job("update"))).ok, true);
  assert.deepEqual(s.queue.list(), []);
});

test("reconciliation does not write back a record that changed while the TV was asked", async () => {
  const s = setup();
  const base = {
    entryId: "demo-app",
    packageId: PACKAGE_ID,
    version: "1.0.0",
    counter: 1,
    status: "installing",
    policy: "auto",
    installedAt: NOW.toISOString(),
    next: { version: "1.1.0", counter: 2 }
  };
  s.apps.put(base);
  const installer = createInstaller({
    catalog: s.catalog,
    apps: s.apps,
    ...s.deps,
    appInfo: async () => {
      s.apps.remove("demo-app"); // a remove finishes while the TV is being asked
      return { version: core.widgetVersionFor(1) };
    }
  });
  await installer.reconcile();
  assert.equal(s.apps.get("demo-app"), null);
  // A job that finished meanwhile is not overwritten either.
  s.apps.put(base);
  const finished = {
    ...base,
    status: "installed",
    counter: 2,
    version: "1.1.0",
    sha256: "c".repeat(64)
  };
  delete finished.next;
  const second = createInstaller({
    catalog: s.catalog,
    apps: s.apps,
    ...s.deps,
    appInfo: async () => {
      s.apps.put(finished);
      return { version: core.widgetVersionFor(1) };
    }
  });
  await second.reconcile();
  assert.deepEqual(s.apps.get("demo-app"), finished);
});

test("a TV answer that is an error is not 'not installed': the record stays and is asked again", async () => {
  const s = setup();
  s.apps.put({
    entryId: "demo-app",
    packageId: PACKAGE_ID,
    version: "",
    counter: 0,
    status: "installing",
    policy: "auto",
    installedAt: NOW.toISOString(),
    next: { version: "1.0.0", counter: 1 }
  });
  s.tv.appInfoError = Object.assign(new Error("UnknownError"), { name: "UnknownError" });
  await assert.rejects(s.installer.reconcile());
  assert.equal(s.apps.get("demo-app").status, "installing");
  s.tv.appInfoError = null;
  await s.installer.reconcile();
  assert.equal(s.apps.get("demo-app"), null);
});

test("an app the TV has at a lower or unknown version than recorded is found and reinstalled", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  await s.queue.enqueue(job("update"));
  assert.deepEqual(await s.installer.findTampered(), []);
  // Someone reinstalled a copy of the first package over it.
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(1) });
  assert.deepEqual(await s.installer.findTampered(), [
    { entryId: "demo-app", expected: core.widgetVersionFor(2), found: core.widgetVersionFor(1) }
  ]);
  const before = s.apps.get("demo-app");
  const repaired = await s.queue.enqueue({ kind: "repair", entryId: "demo-app", reason: "repair" });
  assert.equal(repaired.ok, true);
  const after = s.apps.get("demo-app");
  assert.equal(after.counter, 3);
  assert.equal(after.version, "1.1.0", "the recorded version is the one that comes back");
  assert.deepEqual(after.previous, before.previous, "what undo goes back to stays");
  assert.equal(widgetVersion(s.tv.staged[2]), core.widgetVersionFor(3));
  assert.equal(
    core.zip
      .inflateEntry(core.zip.readZip(s.tv.staged[2]).find((e) => e.name === "index.html"))
      .toString()
      .includes("1.1.0"),
    true
  );
  assert.deepEqual(await s.installer.findTampered(), []);
  // An unknown version is tampering too; a higher one and an unanswered question are not claimed.
  s.tv.installed.set(PACKAGE_ID + ".App", { version: "weird" });
  assert.equal((await s.installer.findTampered()).length, 1);
  s.tv.installed.set(PACKAGE_ID + ".App", { version: "1.9.0" });
  assert.deepEqual(await s.installer.findTampered(), []);
  s.tv.appInfoError = new Error("later");
  assert.deepEqual(await s.installer.findTampered(), []);
});

test("a repair needs the store's own copy to be intact and the app to be closed", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.tv.running.add(PACKAGE_ID + ".App");
  const repair = { kind: "repair", entryId: "demo-app", reason: "repair" };
  assert.equal((await s.queue.enqueue(repair)).code, "BUSY_APP_RUNNING");
  s.tv.running.clear();
  const file = s.installer.currentFile(PACKAGE_ID);
  const bytes = readFileSync(file);
  bytes[bytes.length - 30] ^= 1;
  writeFileSync(file, bytes);
  assert.equal((await s.queue.enqueue(repair)).code, "HASH_MISMATCH");
  assert.equal(s.apps.get("demo-app").counter, 1);
});

test("an app removed outside the store is forgotten, and Remove of one succeeds", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.tv.installed.delete(PACKAGE_ID + ".App");
  assert.deepEqual(await s.installer.findTampered(), []);
  assert.equal(s.apps.get("demo-app"), null, "no update can bring it back");
  assert.equal(existsSync(s.installer.currentFile(PACKAGE_ID)), false);
  // One wrong answer, or an app that a job brings back meanwhile, costs nothing.
  for (const back of ["on the TV", "installed again"]) {
    const once = setup({ deps: { sleep: async () => meanwhile() } });
    await once.queue.enqueue(job("install"));
    const info = once.tv.installed.get(PACKAGE_ID + ".App");
    const meanwhile = () => {
      if (back === "on the TV") once.tv.installed.set(PACKAGE_ID + ".App", info);
      else once.apps.put({ ...once.apps.get("demo-app") });
    };
    once.tv.installed.delete(PACKAGE_ID + ".App");
    await once.installer.findTampered();
    assert.equal(once.apps.get("demo-app")?.status, "installed", back);
    assert.ok(existsSync(once.installer.currentFile(PACKAGE_ID)), back);
  }
  // The same through Remove, which has nothing to uninstall.
  const t = setup();
  await t.queue.enqueue(job("install"));
  t.tv.installed.delete(PACKAGE_ID + ".App");
  const before = t.tv.commands.length;
  assert.equal((await t.queue.enqueue(job("remove"))).ok, true);
  assert.equal(t.tv.commands.length, before, "no uninstall was sent");
  assert.equal(t.apps.get("demo-app"), null);
});

test("a copy the catalog has withdrawn is not repaired back", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.catalog.revokedVersions.add("demo-app@1.0.0");
  const repair = { kind: "repair", entryId: "demo-app", reason: "repair" };
  assert.equal((await s.queue.enqueue(repair)).code, "UNDO_REVOKED");
  s.catalog.byId.delete("demo-app");
  const gone = await s.queue.enqueue(repair);
  assert.equal(gone.code, "UNDO_REVOKED", "nor when the catalog lists the app no more");
});

// A catalog entry for an app its author packed as a .wgt, published as a GitHub release asset.
function wgtArtifact(id, version = "1.0.0", appName = "App") {
  const config = core.configXml.buildConfigXml({
    packageId: "AuthorPkg1",
    appName: "Packed",
    version,
    widgetId: "https://example.invalid/" + id,
    contentSrc: "index.html",
    icon: "icon.png",
    privileges: ["http://tizen.org/privilege/internet"],
    accessOrigins: ["*"],
    allowNavigation: []
  });
  const data = core.zip.writeZip([
    {
      name: "config.xml",
      data: Buffer.from(config.replace("AuthorPkg1.App", "AuthorPkg1." + appName))
    },
    { name: "index.html", data: Buffer.from("<html><body>packed</body></html>") },
    { name: "icon.png", data: Buffer.from([1, 2, 3]) }
  ]);
  const entry = core.validateEntry({
    id,
    name: "Packed",
    summary: "Packed by its author.",
    category: "tools",
    kind: "wgt",
    source: {
      type: "github-release",
      repo: "o/" + id,
      ownerId: 1,
      tag: "v" + version,
      asset: "a.wgt"
    },
    artifact: {
      url: "https://example.invalid/" + id + ".wgt",
      sha256: core.hash.sha256Hex(data),
      size: data.length
    },
    author: { name: "A", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "5.5",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
  });
  return { entry, data };
}

test("an app packed as a .wgt is installed under the store's package id with the shim, and without an icon fetch", async () => {
  const fixture = installerDeps({ deps: { sleep: async () => {} } });
  const catalog = fakeCatalog(wgtArtifact("packed-app"));
  const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
  const icons = [];
  const installer = createInstaller({
    catalog,
    apps,
    ...fixture.deps,
    icon: async (entry) => (icons.push(entry.id), null)
  });
  const result = await installer.run(
    { kind: "install", entryId: "packed-app", reason: "user" },
    () => {}
  );
  assert.equal(result.ok, true);
  const packageId = core.packageIdFor("packed-app");
  const files = core.zip.readZip(fixture.tv.staged[0]);
  const read = (name) => core.zip.inflateEntry(files.find((e) => e.name === name)).toString();
  assert.match(read("config.xml"), new RegExp('package="' + packageId + '"'));
  assert.equal(widgetVersion(fixture.tv.staged[0]), core.widgetVersionFor(1));
  assert.match(read("index.html"), /tizenshelf\/shim\.js/);
  assert.deepEqual(icons, []);
  assert.equal(apps.get("packed-app").version, "v1.0.0");
});

test("an app whose own id is not .App is recorded by the id the tv knows, and kept", async () => {
  const fixture = installerDeps({ deps: { sleep: async () => {} } });
  const catalog = fakeCatalog(wgtArtifact("tv-app", "1.0.0", "NuvioTV"));
  const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
  const installer = createInstaller({ catalog, apps, ...fixture.deps, icon: async () => null });
  const result = await installer.run(
    { kind: "install", entryId: "tv-app", reason: "user" },
    () => {}
  );
  assert.equal(result.ok, true);
  const appId = core.packageIdFor("tv-app") + ".NuvioTV";
  assert.equal(apps.get("tv-app").appId, appId);
  assert.ok(fixture.tv.installed.has(appId));
  // the check for apps removed outside the store asks the TV for that id: the record stays,
  // so the store still lists the app and can remove it (on the TV it asked for ".App" and dropped it)
  assert.deepEqual(await installer.findTampered(), []);
  assert.equal(apps.get("tv-app").status, "installed");
  await installer.run({ kind: "remove", entryId: "tv-app", reason: "user" }, () => {});
  assert.equal(apps.get("tv-app"), null);
  assert.ok(
    fixture.tv.commands.some((c) =>
      c.startsWith("0 vd_appuninstall " + core.packageIdFor("tv-app"))
    )
  );
});

test("a package without config.xml or a widget version, or with a second manifest, cannot be re-versioned", async () => {
  const zip = (files) =>
    core.zip.writeZip(files.map(([name, text]) => ({ name, data: Buffer.from(text) })));
  await assert.rejects(withVersion(zip([["index.html", "x"]]), "1.0.1"), {
    code: "HASH_MISMATCH",
    message: /no config.xml/
  });
  await assert.rejects(withVersion(zip([["config.xml", "<widget id='x'/>"]]), "1.0.1"), {
    code: "HASH_MISMATCH",
    message: /no widget version/
  });
  const second = [
    ["config.xml", '<widget version="1.0.0"/>'],
    ["tizen-manifest.xml", "<manifest/>"]
  ];
  await assert.rejects(withVersion(zip(second), "1.0.1"), {
    code: "PACK_INVALID",
    message: /second manifest/
  });
});

test("the widget version is replaced where the XML has it", async () => {
  const config = (version) =>
    `<!-- <widget version="1.0.0"> --><w:widget xmlns:w="http://www.w3.org/ns/widgets" id="a>b" version=${version}/>`;
  const archive = core.zip.writeZip([{ name: "config.xml", data: Buffer.from(config("'1.0.0'")) }]);
  const [entry] = core.zip.readZip(await withVersion(archive, "1.0.1"));
  assert.equal(core.zip.inflateEntry(entry).toString("utf8"), config('"1.0.1"'));
});

test("a refusal without a code or line, an odd failure, and undo sent to the installer are failed jobs", async () => {
  const s = setup();
  const sdb = s.tv.sdb.packageCommand;
  s.tv.sdb.packageCommand = async (command, options) =>
    command.includes("vd_appinstall") || command.includes("vd_appuninstall")
      ? { ok: false, code: null, line: "", output: "", accepted: false }
      : sdb(command, options);
  const refused = await s.installer.run(job("install"), () => {});
  assert.deepEqual(
    [refused.code, refused.message],
    ["INSTALL_FAILED", "The TV refused the install"]
  );
  assert.equal(s.apps.get("demo-app"), null);
  s.tv.sdb.packageCommand = sdb;
  await s.queue.enqueue(job("install"));
  s.tv.sdb.packageCommand = async () => ({
    ok: false,
    code: null,
    line: "",
    output: "",
    accepted: true
  });
  const kept = await s.installer.run(job("remove"), () => {});
  assert.deepEqual([kept.code, kept.message], ["UNINSTALL_FAILED", "The TV refused"]);
  s.tv.sdb.packageCommand = async () => ({
    ok: false,
    code: "UNINSTALL_REFUSED",
    line: "app is locked",
    output: "",
    accepted: true
  });
  const locked = await s.installer.run(job("remove"), () => {});
  assert.deepEqual([locked.code, locked.message], ["UNINSTALL_REFUSED", "app is locked"]);
  assert.notEqual(s.apps.get("demo-app"), null);
  assert.equal((await s.installer.run(job("undo"), () => {})).code, "UNSUPPORTED");
  const odd = createInstaller({
    ...s.deps,
    catalog: { ...s.catalog, artifact: () => Promise.reject("network gone") },
    apps: createAppsStore(path.join(tempDir(), "apps.json"))
  });
  assert.deepEqual(await odd.run(job("install"), () => {}), {
    entryId: "demo-app",
    kind: "install",
    ok: false,
    code: "INSTALL_FAILED",
    message: "The install failed"
  });
});

test("while the TV settles an install it is asked every five seconds, and a failed question is asked again", async () => {
  const fixture = installerDeps();
  fixture.tv.timeoutAfterInstall = true;
  const slept = [];
  let asked = 0;
  const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
  const installer = createInstaller({
    catalog: fakeCatalog(moduleArtifact("demo-app", "1.0.0")),
    apps,
    ...fixture.deps,
    sleep: async (ms) => slept.push(ms),
    appInfo: async (id) => {
      // (the question before the install is not one of them)
      if (!fixture.tv.commands.length) return null;
      asked += 1;
      if (asked === 1) throw new Error("busy");
      return asked < 3 ? null : fixture.tv.appInfo(id);
    }
  });
  assert.equal((await installer.run(job("install"), () => {})).ok, true);
  assert.deepEqual(slept, [5000, 5000]);
  assert.equal(apps.get("demo-app").counter, 1);
});

test("an install the TV never confirms, and that it cannot be asked about, stays to be reconciled", async () => {
  const fixture = installerDeps();
  fixture.tv.cutShort = true;
  const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
  const installer = createInstaller({
    catalog: fakeCatalog(moduleArtifact("demo-app", "1.0.0")),
    apps,
    ...fixture.deps,
    // The real wait, kept short.
    settleMs: 1,
    settleTries: 2,
    appInfo: () => Promise.reject(new Error("tizen is busy"))
  });
  const result = await installer.run(job("install"), () => {});
  // Its own code: an SDB_CLOSED here made the page tell the person to point Developer Mode back
  // at the TV, though the TV had taken the package.
  assert.deepEqual(
    [result.code, result.message],
    ["INSTALL_UNCONFIRMED", "The TV took the package but did not confirm the install"]
  );
  assert.equal(apps.get("demo-app").status, "installing", "the next reconcile asks again");
  assert.deepEqual(readdirSync(fixture.deps.stageDir), []);
  // The TV answers, but the install never shows up: the same failure, and the record goes.
  const quiet = createInstaller({
    catalog: fakeCatalog(moduleArtifact("demo-app", "1.0.0")),
    apps: createAppsStore(path.join(tempDir(), "apps.json")),
    ...fixture.deps,
    settleMs: 1,
    settleTries: 2,
    appInfo: async () => null
  });
  assert.equal((await quiet.run(job("install"), () => {})).code, "INSTALL_UNCONFIRMED");
});

test("a reconcile leaves a record alone that a job changed while the TV was asked", async () => {
  const s = setup();
  const pending = {
    entryId: "demo-app",
    packageId: PACKAGE_ID,
    version: "",
    counter: 0,
    status: "installing",
    policy: "auto",
    installedAt: NOW.toISOString(),
    next: { version: "1.0.0", counter: 1 }
  };
  const other = { ...pending, entryId: "other-app", packageId: core.packageIdFor("other-app") };
  s.apps.put(pending);
  s.apps.put(other);
  const installer = createInstaller({
    ...s.deps,
    catalog: s.catalog,
    apps: s.apps,
    appInfo: async (appId) => {
      // Meanwhile a job removed one app and started a newer install of the other.
      if (appId === PACKAGE_ID + ".App") s.apps.remove("demo-app");
      else s.apps.put({ ...other, next: { version: "1.0.1", counter: 2 } });
      return { version: core.widgetVersionFor(1) };
    }
  });
  await installer.reconcile();
  assert.equal(s.apps.get("demo-app"), null);
  assert.deepEqual(s.apps.get("other-app").next, { version: "1.0.1", counter: 2 });
  assert.equal(s.apps.get("other-app").status, "installing");
});

test("an installing record that does not say what it installs is settled as it is once the TV has the app", async () => {
  const s = setup();
  // Written by an older store: no "next".
  s.apps.put({
    entryId: "demo-app",
    packageId: PACKAGE_ID,
    version: "1.0.0",
    counter: 1,
    status: "installing",
    policy: "auto",
    installedAt: NOW.toISOString()
  });
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(1) });
  await s.installer.reconcile();
  const record = s.apps.get("demo-app");
  assert.deepEqual([record.status, record.version, record.counter], ["installed", "1.0.0", 1]);
});

test("a repair of an app the store has no record of installs it with nothing to undo to", async () => {
  const s = setup();
  const other = setup();
  await other.queue.enqueue(job("install"));
  const signed = readFileSync(other.installer.currentFile(PACKAGE_ID));
  await s.installer.installSigned(
    {
      entryId: "demo-app",
      packageId: PACKAGE_ID,
      version: "1.0.0",
      counter: 1,
      signed,
      mode: "repair"
    },
    () => {}
  );
  const record = s.apps.get("demo-app");
  assert.equal(record.status, "installed");
  assert.equal(record.previous, undefined);
});

test("a repair needs a recorded install, a certificate and the store's copy; one with nothing to undo to keeps none", async () => {
  const s = setup();
  const repair = { kind: "repair", entryId: "demo-app", reason: "repair" };
  assert.equal((await s.installer.run(repair, () => {})).code, "NOT_INSTALLED");
  await s.queue.enqueue(job("install"));
  const record = s.apps.get("demo-app");
  s.apps.put({ ...record, sha256: undefined });
  assert.equal((await s.installer.run(repair, () => {})).code, "NOT_INSTALLED");
  s.apps.put(record);
  const unsigned = createInstaller({
    ...s.deps,
    catalog: s.catalog,
    apps: s.apps,
    identity: () => null
  });
  assert.equal((await unsigned.run(repair, () => {})).code, "NO_IDENTITY");
  assert.equal((await s.installer.run(repair, () => {})).ok, true);
  assert.equal(s.apps.get("demo-app").previous, undefined);
  assert.equal(s.apps.get("demo-app").counter, 2);
  rmSync(s.installer.currentFile(PACKAGE_ID));
  const missing = await s.installer.run(repair, () => {});
  assert.deepEqual(
    [missing.code, missing.message],
    ["HASH_MISMATCH", "The store's copy of the package is missing"]
  );
});

test("an app the TV lists without a version is reported as changed outside the store", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.tv.installed.set(PACKAGE_ID + ".App", {});
  assert.deepEqual(await s.installer.findTampered(), [
    { entryId: "demo-app", expected: core.widgetVersionFor(1), found: "" }
  ]);
});

test("an install over an app the store has no record of counts on from it, never down", async () => {
  const s = setup();
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(7) });
  s.tv.running.add(PACKAGE_ID + ".App");
  assert.equal((await s.queue.enqueue(job("install"))).code, "BUSY_APP_RUNNING");
  s.tv.running.clear();
  assert.equal((await s.queue.enqueue(job("install"))).ok, true);
  assert.equal(widgetVersion(s.tv.staged[0]), core.widgetVersionFor(8));
  assert.deepEqual([s.apps.get("demo-app").version, s.apps.get("demo-app").counter], ["1.0.0", 8]);
});

test("an app the TV already has is downloaded, packed and signed once", async () => {
  for (const [id, app, artifact] of [
    ["demo-app", "App", moduleArtifact("demo-app", "1.0.0")],
    // a widget's application keeps its own name after the store's package id
    ["packed-app", "Player", wgtArtifact("packed-app", "1.0.0", "Player")]
  ]) {
    const fixture = installerDeps();
    const catalog = fakeCatalog(artifact);
    const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
    const appId = core.packageIdFor(id) + "." + app;
    let packed = 0;
    const installer = createInstaller({
      catalog,
      apps,
      ...fixture.deps,
      runtime: () => {
        packed += 1;
        return fixture.deps.runtime();
      }
    });
    const steps = [];
    const run = () =>
      installer.run({ kind: "install", entryId: id, reason: "user" }, (event) =>
        steps.push(event.step)
      );
    // one that cannot be installed over is not packed at all
    fixture.tv.installed.set(appId, { version: "2.0.0" });
    assert.equal((await run()).code, "INSTALL_REFUSED_AUTHOR");
    assert.equal(packed, 0);
    steps.length = 0;
    fixture.tv.installed.set(appId, { version: core.widgetVersionFor(7) });
    assert.equal((await run()).ok, true);
    assert.equal(packed, 1);
    // (a download reports its start and how far it is)
    assert.deepEqual(
      steps.filter((step, i) => step !== "install" && step !== steps[i - 1]),
      ["download", "verify", "pack", "sign"]
    );
    assert.equal(fixture.tv.installed.get(appId).version, core.widgetVersionFor(8));
    assert.equal(apps.get(id).counter, 8);
  }
});

test("an install the TV refuses over an app without a record does not claim that app's version", async () => {
  const s = setup();
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(1) });
  s.tv.failNext = "INSTALL_REFUSED_AUTHOR";
  assert.equal((await s.queue.enqueue(job("install"))).code, "INSTALL_REFUSED_AUTHOR");
  assert.equal(s.apps.get("demo-app"), null);
});

// An app under another key, and a yes to replace it.
function replacing() {
  const s = setup();
  s.tv.installed.set(PACKAGE_ID + ".App", { version: core.widgetVersionFor(3) });
  s.tv.certs.set(PACKAGE_ID + ".App", testIdentity().distributor.chain[0]);
  s.apps.put({
    entryId: "demo-app",
    packageId: PACKAGE_ID,
    version: "",
    counter: 3,
    status: "installed",
    policy: "ask",
    installedAt: NOW.toISOString(),
    otherKey: true
  });
  return { ...s, replace: () => s.queue.enqueue({ ...job("update"), replace: true }) };
}

test("a replaced app that does not install again is gone, and its record says so", async () => {
  const s = replacing();
  s.queue.onChange((event) => {
    if (event.step === "remove") s.tv.failNext = "INSTALL_FAILED";
  });
  assert.equal((await s.replace()).code, "INSTALL_FAILED");
  assert.equal(s.tv.installed.size, 0);
  const { cut, policy } = s.apps.get("demo-app");
  assert.deepEqual([cut, policy], ["update", "ask"]);
  assert.equal((await s.queue.enqueue(job("install"))).ok, true);
  assert.deepEqual(
    [s.apps.get("demo-app").status, s.apps.get("demo-app").cut],
    ["installed", undefined]
  );
});

test("a yes to replace an app removes it only when the TV refuses the new one for its key", async () => {
  const taken = replacing();
  taken.tv.certs.clear();
  assert.equal((await taken.replace()).ok, true);
  assert.equal(taken.apps.get("demo-app").otherKey, undefined);
  const failed = replacing();
  failed.tv.failNext = "INSTALL_FAILED";
  assert.equal((await failed.replace()).code, "INSTALL_FAILED");
  assert.equal(failed.apps.get("demo-app").status, "installed");
  for (const s of [taken, failed]) {
    assert.equal(s.tv.installed.has(PACKAGE_ID + ".App"), true);
    assert.deepEqual(
      s.tv.commands.map((command) => command.split(" ")[1]),
      ["vd_appinstall"]
    );
  }
});

test("a TV that does not say why it refused leaves the question of the key to its copy of the app", async () => {
  const answer = async (line, sameKey) => {
    const s = replacing();
    if (sameKey) {
      s.apps.put({ ...s.apps.get("demo-app"), otherKey: undefined });
      s.tv.certs.clear();
    }
    const send = s.deps.sdb.packageCommand;
    let refused = false;
    s.deps.sdb.packageCommand = async (command, options) => {
      if (refused || !command.includes("vd_appinstall")) return send(command, options);
      refused = true;
      return { ok: false, code: "INSTALL_FAILED", line, output: line, accepted: true };
    };
    return [(await s.replace()).ok, s.tv.commands.some((c) => c.includes("vd_appuninstall"))];
  };
  for (const line of ["install failed[118]", "install failed[118012]"]) {
    assert.deepEqual(await answer(line, false), [true, true], line);
    assert.deepEqual(await answer(line, true), [false, false], line);
  }
  assert.deepEqual(await answer("install failed[118, -4], reason: Load archive", false), [
    false,
    false
  ]);
});

test("an app that is open, or that the TV keeps, is not replaced", async () => {
  const opened = replacing();
  opened.queue.onChange((event) => {
    if (event.step === "sign") opened.tv.running.add(PACKAGE_ID + ".App");
  });
  assert.equal((await opened.replace()).code, "BUSY_APP_RUNNING");
  assert.deepEqual(opened.tv.commands, []);
  const kept = replacing();
  const send = kept.tv.sdb.packageCommand;
  kept.deps.sdb.packageCommand = async (command, options) =>
    command.includes("vd_appuninstall")
      ? { ok: false, code: null, line: "refused", output: "", accepted: true }
      : send(command, options);
  assert.equal((await kept.replace()).code, "UNINSTALL_FAILED");
  assert.equal(kept.tv.installed.has(PACKAGE_ID + ".App"), true);
  for (const s of [opened, kept]) {
    const { status, counter, otherKey } = s.apps.get("demo-app");
    assert.deepEqual([status, counter, otherKey], ["installed", 3, true]);
  }
});

test("an app with a version, or none, the store never gives is not installed over", async () => {
  const s = setup();
  for (const info of [{ version: "2.0.0" }, {}]) {
    s.tv.installed.set(PACKAGE_ID + ".App", info);
    assert.equal((await s.queue.enqueue(job("install"))).code, "INSTALL_REFUSED_AUTHOR");
  }
  assert.deepEqual(s.tv.commands, []);
});

test("what the person asks of the store in front of them ends the app they left in the background", async () => {
  const s = setup();
  const left = () => s.tv.running.add(PACKAGE_ID + ".App");
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "2.0.0"));
  s.tv.storeInFront = true;
  left();
  // nobody asked for this one
  assert.equal((await s.queue.enqueue(job("update", "quiet-hours"))).code, "BUSY_APP_RUNNING");
  assert.equal(s.tv.running.size, 1);
  assert.equal((await s.queue.enqueue(job("update"))).ok, true);
  assert.equal(s.tv.running.size, 0);
  assert.equal(s.apps.get("demo-app").version, "2.0.0");
  left();
  assert.equal((await s.queue.enqueue(job("remove"))).ok, true);
  assert.equal(s.tv.running.size, 0);
  assert.equal(s.apps.get("demo-app"), null);
});

test("an app that is opened while its update downloads is not installed over", async () => {
  const s = setup();
  await s.queue.enqueue(job("install"));
  s.catalog.publish(moduleArtifact("demo-app", "2.0.0"));
  const fake = s.catalog.artifact;
  s.catalog.artifact = async (...args) => {
    s.tv.running.add(PACKAGE_ID + ".App");
    return fake(...args);
  };
  const quiet = await s.queue.enqueue(job("update", "quiet-hours"));
  assert.equal(quiet.code, "BUSY_APP_RUNNING");
  // nobody asked for it, so nobody is told of a failure
  assert.deepEqual(s.queue.failures(), {});
  s.tv.running.clear();
  const asked = await s.queue.enqueue(job("update"));
  assert.equal(asked.code, "BUSY_APP_RUNNING");
  assert.equal(s.queue.failures()["demo-app"].code, "BUSY_APP_RUNNING");
  assert.equal(s.tv.commands.length, 1);
  assert.deepEqual(readdirSync(s.deps.stageDir), []);
  const record = s.apps.get("demo-app");
  assert.deepEqual([record.status, record.version, record.counter], ["installed", "1.0.0", 1]);
});

test("cancel stops the download, leaves no trace, the next job runs", async (t) => {
  const s = setup();
  s.catalog.publish(moduleArtifact("next-app"));
  const size = s.catalog.entry("demo-app").artifact.size;
  // a server that sends half of the package, then holds the request open
  let closed;
  const gone = new Promise((resolve) => (closed = resolve));
  const server = http.createServer((request, response) => {
    request.socket.on("close", closed);
    response.writeHead(200, { "content-length": String(size) });
    response.write(Buffer.alloc(Math.floor(size / 2)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + String(server.address().port) + "/demo";
  const fake = s.catalog.artifact;
  s.catalog.artifact = (entry, onBytes, cancel) =>
    entry.id === "demo-app" ? createFetch()(url, size + 1, onBytes, cancel) : fake(entry, onBytes);
  let halfway;
  const downloading = new Promise((resolve) => (halfway = resolve));
  s.queue.onChange((event) => {
    if (event.entryId === "demo-app" && event.percent >= 40) halfway();
  });
  const first = s.queue.enqueue(job("install"));
  const next = s.queue.enqueue({ kind: "install", entryId: "next-app", reason: "user" });
  await downloading;
  const at = Date.now();
  assert.equal(s.queue.cancel("demo-app"), true);
  assert.equal((await first).code, "CANCELLED");
  await gone;
  assert.ok(Date.now() - at < 1000, "stopped within a second");
  assert.equal((await next).ok, true);
  const ends = s.events.filter((event) => event.entryId === "demo-app").map((event) => event.step);
  assert.equal(ends[ends.length - 1], "cancelled");
  assert.equal(ends.includes("failed"), false);
  assert.deepEqual(Object.keys(s.queue.failures()), []);
  assert.equal(s.apps.get("demo-app"), null);
  assert.equal(s.apps.get("next-app").status, "installed");
  assert.deepEqual(readdirSync(s.deps.stageDir), []);
  // only one TV command, the next app's: the cancelled one never reached the TV
  assert.equal(s.tv.commands.length, 1);
});
