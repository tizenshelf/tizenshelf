import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { offeredUpdate, undoneUpdate } from "../build/service/scheduler.js";
import { fakeCatalog, installerDeps, moduleArtifact, NOW } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { startApi } = require("../build/service/api.js");
const { createAppsStore } = require("../build/service/apps.js");
const { createInstaller } = require("../build/service/installer.js");
const { createQueue } = require("../build/service/queue.js");
const { createUndo } = require("../build/service/undo.js");

const PACKAGE_ID = core.packageIdFor("demo-app");

// A store with demo-app installed at 1.0.0 and updated to 1.1.0.
async function updatedApp(overrides = {}) {
  const fixture = installerDeps(overrides);
  const catalog = fakeCatalog(moduleArtifact("demo-app", "1.0.0"));
  const apps = createAppsStore(path.join(fixture.dir, "apps.json"));
  let clock = NOW;
  const deps = { ...fixture.deps, now: () => clock };
  const installer = createInstaller({ catalog, apps, ...deps });
  let undo;
  const queue = createQueue({
    run: (job, report) => (job.kind === "undo" ? undo.run(job, report) : installer.run(job, report))
  });
  undo = createUndo({
    apps,
    catalog,
    installer,
    identity: deps.identity,
    isRunning: deps.isRunning,
    endApp: deps.endApp,
    storeInFront: deps.storeInFront,
    now: () => clock
  });
  const job = (kind) => ({ kind, entryId: "demo-app", reason: "user" });
  await queue.enqueue(job("install"));
  catalog.publish(moduleArtifact("demo-app", "1.1.0"));
  await queue.enqueue(job("update"));
  return {
    ...fixture,
    catalog,
    apps,
    installer,
    queue,
    undo,
    job,
    setClock: (date) => (clock = date)
  };
}

// What POST /undo does: the checks, then the undo queued as a job.
const undoNow = async (s, entryId) => {
  s.undo.check(entryId);
  return s.queue.enqueue({ kind: "undo", entryId, reason: "user" });
};

const widgetVersion = (signed) =>
  /<widget[^>]* version="([^"]+)"/.exec(
    core.zip
      .inflateEntry(core.zip.readZip(signed).find((entry) => entry.name === "config.xml"))
      .toString("utf8")
  )[1];

test("undo puts the earlier version back with the next counter and forgets what it undid", async () => {
  const s = await updatedApp();
  assert.equal(s.apps.get("demo-app").counter, 2);
  const result = await undoNow(s, "demo-app");
  assert.deepEqual(result, { entryId: "demo-app", kind: "undo", ok: true });
  const record = s.apps.get("demo-app");
  assert.equal(record.counter, 3);
  assert.equal(record.version, "1.0.0");
  assert.equal(record.status, "installed");
  assert.equal(record.previous, undefined);
  assert.equal(widgetVersion(s.tv.staged[2]), core.widgetVersionFor(3));
  const names = core.zip.readZip(s.tv.staged[2]).map((entry) => entry.name);
  assert.ok(names.includes("signature1.xml") && names.includes("author-signature.xml"));
  const app = core.zip
    .inflateEntry(core.zip.readZip(s.tv.staged[2]).find((entry) => entry.name === "index.html"))
    .toString("utf8");
  assert.match(app, /Demo/);
  assert.equal(existsSync(s.installer.keptFile(PACKAGE_ID)), false);
  assert.equal(
    core.hash.sha256Hex(readFileSync(s.installer.currentFile(PACKAGE_ID))),
    record.sha256
  );
  // One version back only: a second undo has nothing to go to.
  await assert.rejects(undoNow(s, "demo-app"), { code: "UNDO_EXPIRED" });
});

test("undo is refused after seven days, and when there was no update", async () => {
  const s = await updatedApp();
  s.setClock(new Date(NOW.getTime() + 7 * 86400000 + 1000));
  await assert.rejects(undoNow(s, "demo-app"), { code: "UNDO_EXPIRED" });
  const fresh = installerDeps();
  const apps = createAppsStore(path.join(fresh.dir, "apps.json"));
  apps.put({
    entryId: "demo-app",
    packageId: PACKAGE_ID,
    version: "1.0.0",
    counter: 1,
    status: "installed",
    policy: "auto",
    installedAt: NOW.toISOString()
  });
  const catalog = fakeCatalog(moduleArtifact("demo-app"));
  const installer = createInstaller({ catalog, apps, ...fresh.deps });
  const undo = createUndo({
    apps,
    catalog,
    installer,
    ...fresh.deps
  });
  assert.throws(() => undo.check("demo-app"), { code: "UNDO_EXPIRED" });
  assert.throws(() => undo.check("other-app"), { code: "NOT_INSTALLED" });
});

test("undo is refused when the kept package is gone or the catalog no longer lists the app", async () => {
  const s = await updatedApp();
  const knownEntry = s.catalog.knownEntry;
  s.catalog.knownEntry = () => null;
  assert.throws(() => s.undo.check("demo-app"), { code: "UNKNOWN_ENTRY" });
  s.catalog.knownEntry = knownEntry;
  rmSync(s.installer.keptFile(PACKAGE_ID));
  assert.throws(() => s.undo.check("demo-app"), {
    code: "UNDO_EXPIRED",
    message: /no longer kept/
  });
});

test("an undo without a certificate, or one that fails oddly, is a failed job that changes nothing", async () => {
  const s = await updatedApp();
  const deps = {
    apps: s.apps,
    catalog: s.catalog,
    installer: s.installer,
    endApp: s.deps.endApp,
    storeInFront: s.deps.storeInFront,
    now: () => NOW
  };
  const noIdentity = createUndo({ ...deps, identity: () => null, isRunning: async () => false });
  const job = s.job("undo");
  assert.deepEqual(await noIdentity.run(job, () => {}), {
    entryId: "demo-app",
    kind: "undo",
    ok: false,
    code: "NO_IDENTITY",
    message: "The TV has no certificate to sign apps with yet"
  });
  const odd = createUndo({
    ...deps,
    identity: s.deps.identity,
    isRunning: () => Promise.reject("tizen stumbled")
  });
  assert.deepEqual(await odd.run(job, () => {}), {
    entryId: "demo-app",
    kind: "undo",
    ok: false,
    code: "INSTALL_FAILED",
    message: "The undo failed"
  });
  assert.equal(s.apps.get("demo-app").counter, 2);
});

test("undo is refused for a revoked version, and the kept file is not used", async () => {
  const s = await updatedApp();
  s.catalog.revokedVersions.add("demo-app@1.0.0");
  await assert.rejects(undoNow(s, "demo-app"), { code: "UNDO_REVOKED" });
  assert.equal(s.tv.commands.filter((command) => command.includes("vd_appinstall")).length, 2);
  assert.equal(s.apps.get("demo-app").counter, 2);
});

test("undo is refused when the kept package no longer matches apps.json", async () => {
  const s = await updatedApp();
  const kept = s.installer.keptFile(PACKAGE_ID);
  const bytes = readFileSync(kept);
  bytes[bytes.length - 30] ^= 1;
  writeFileSync(kept, bytes);
  await assert.rejects(undoNow(s, "demo-app"), (error) => {
    assert.equal(error.code, "HASH_MISMATCH");
    assert.match(error.message, /changed on disk/);
    return true;
  });
  assert.equal(s.apps.get("demo-app").counter, 2);
});

test("undo needs a catalog that is not expired and was refreshed within a day", async () => {
  const s = await updatedApp();
  s.catalog.stale = true;
  await assert.rejects(undoNow(s, "demo-app"), { code: "CATALOG_EXPIRED" });
  s.catalog.stale = false;
  s.catalog.expired = true;
  await assert.rejects(undoNow(s, "demo-app"), { code: "CATALOG_EXPIRED" });
  s.catalog.expired = false;
  assert.equal((await undoNow(s, "demo-app")).ok, true);
});

test("undo waits for a running app to be closed, and the checks come in order", async () => {
  const s = await updatedApp();
  s.tv.running.add(PACKAGE_ID + ".App");
  const result = await undoNow(s, "demo-app");
  assert.equal(result.ok, false);
  assert.equal(result.code, "BUSY_APP_RUNNING");
  assert.equal(s.apps.get("demo-app").counter, 2);
  assert.ok(s.apps.get("demo-app").previous);
  // Expired wins over revoked, and revoked over a damaged file.
  s.catalog.revokedVersions.add("demo-app@1.0.0");
  const kept = s.installer.keptFile(PACKAGE_ID);
  writeFileSync(kept, "damaged");
  await assert.rejects(undoNow(s, "demo-app"), { code: "UNDO_REVOKED" });
  s.setClock(new Date(NOW.getTime() + 9 * 86400000));
  await assert.rejects(undoNow(s, "demo-app"), { code: "UNDO_EXPIRED" });
});

test("no other api route runs undo (the controller makes undo jobs only for POST /undo)", async () => {
  const calls = [];
  const token = "f".repeat(64);
  const actions = new Proxy(
    {},
    {
      get: (_target, name) => () => {
        calls.push(name);
        return Promise.resolve(name === "health" ? [] : undefined);
      }
    }
  );
  const api = startApi({
    port: 0,
    token: () => token,
    state: () => ({}),
    subscribe: () => () => {},
    actions
  });
  await api.ready;
  const send = (method, route, headers, body) =>
    new Promise((resolve) => {
      const request = http.request(
        { host: "127.0.0.1", port: api.port, path: route, method, headers },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode));
        }
      );
      request.end(body);
    });
  try {
    const withToken = { "X-TizenShelf-Token": token };
    const body = JSON.stringify({ entryId: "demo-app", policy: "ask" });
    assert.equal(await send("POST", "/undo", {}, body), 403);
    assert.equal(
      await send("POST", "/undo", { ...withToken, Origin: "https://evil.example" }, body),
      403
    );
    for (const route of [
      "/install",
      "/update",
      "/remove",
      "/policy",
      "/settings",
      "/catalog/refresh"
    ]) {
      assert.equal(await send("POST", route, withToken, body), 200, route);
    }
    for (const route of ["/state", "/health", "/undo"]) await send("GET", route, withToken);
    assert.ok(!calls.includes("undo"), "no other route runs undo");
    assert.equal(await send("POST", "/undo", withToken, body), 200);
    assert.deepEqual(
      calls.filter((name) => name === "undo"),
      ["undo"]
    );
  } finally {
    api.close();
  }
});

test("an undone version is not offered again, until the catalog offers another", async () => {
  const s = await updatedApp();
  await undoNow(s, "demo-app");
  const record = s.apps.get("demo-app");
  assert.equal(record.skip, "1.1.0");
  assert.equal(offeredUpdate(record, s.catalog), null, "quiet hours do not put it back");
  assert.equal(undoneUpdate(record, s.catalog), "1.1.0", "the person can");
  s.catalog.publish(moduleArtifact("demo-app", "1.2.0"));
  assert.equal(offeredUpdate(record, s.catalog)?.id, "demo-app");
  assert.equal(undoneUpdate(record, s.catalog), undefined);
});
