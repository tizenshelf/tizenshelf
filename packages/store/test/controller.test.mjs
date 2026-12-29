import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { buildWidget } from "../scripts/build-widget.mjs";
import {
  catalogSite,
  appList,
  fakeTv,
  MIRRORS,
  moduleArtifact,
  NOW,
  runtime,
  tempDir,
  testIdentity
} from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { startStore } = require("../build/service/controller.js");
const { createIdentityStore } = require("../build/service/identity-store.js");
const { tellTwin } = require("../build/service/port.js");
const { runtimeFiles } = require("@tizenshelf/runtime/build/files");

const { stage: widgetDir } = await buildWidget({ outDir: tempDir("os-ctl-build-"), env: {} });
// The store only keeps a certificate that signed it: the stage gets the signature the installer would have made.
writeFileSync(
  path.join(widgetDir, "author-signature.xml"),
  "<Signature><KeyInfo><X509Data>\n<X509Certificate>\n" +
    testIdentity().author.chain[0].toString("base64") +
    "\n</X509Certificate>\n</X509Data></KeyInfo></Signature>"
);
const fixtures = path.join(here, "..", "..", "core", "test", "fixtures");

function tizenbrewFile(dir) {
  const { password } = JSON.parse(readFileSync(path.join(fixtures, "identities.json"), "utf8"));
  const file = path.join(dir, "tizenbrewInstallerConfig.json");
  writeFileSync(
    file,
    JSON.stringify({
      authorCert: readFileSync(path.join(fixtures, "author-forge.p12")).toString("base64"),
      distributorCert: readFileSync(path.join(fixtures, "distributor-forge.p12")).toString(
        "base64"
      ),
      password
    })
  );
  return file;
}

// A whole store on a loopback port: a signed catalog, a fake TV, the real runtime and the built widget.
async function running({
  prepare,
  badge,
  community,
  entries = {},
  serve = {},
  listing = {},
  identity = true,
  tizenVersion = "9.0",
  ...extra
} = {}) {
  const dir = tempDir("os-ctl-");
  const dataDir = path.join(dir, "data");
  mkdirSync(dataDir);
  const tv = fakeTv();
  // The store's certificate, as the installer's handoff leaves it; `identity: false` starts without one.
  if (identity) {
    createIdentityStore({ dir: dataDir }).importFromHandoff(sealedIdentity(), HANDOFF_KEY);
  }
  if (prepare) prepare(dataDir, dir, tv);
  const demo = moduleArtifact("demo-app", "1.0.0");
  const { entry: listed } = demo;
  const site = await catalogSite(
    {
      "demo-app": {
        kind: listed.kind,
        source: listed.source,
        artifact: listed.artifact,
        ...(badge ? { badge } : {}),
        ...listing
      },
      ...entries
    },
    { community: community ? community.list : undefined }
  );
  const fetch = async (url, max) =>
    serve[url] ??
    (url === listed.artifact.url
      ? demo.data
      : community && url === community.artifact.entry.artifact.url
        ? community.artifact.data
        : site.fetch(url, max));
  const logs = [];
  const launched = [];
  const deps = {
    dataDir,
    widgetDir,
    fetch,
    tizen: {
      runningApps: async () => [...tv.running],
      platformVersion: () => tizenVersion,
      appInfo: tv.appInfo,
      authorCert: tv.authorCert,
      freeSpace: async () => 500 * 1024 * 1024,
      localNow: () => new Date(NOW),
      launch: async (id) => {
        launched.push(id);
      }
    },
    sdb: {
      packageCommand: tv.sdb.packageCommand,
      sdbShell: tv.sdbShell
    },
    hasOwnAddress: async () => false,
    runtime: () => runtimeFiles(path.join(widgetDir, "runtime")),
    stageDir: path.join(dir, "sdk_tools"),
    now: () => NOW,
    log: (event, detail) => logs.push([event, detail]),
    port: 0,
    phone: { address: "127.0.0.1", port: 0 },
    mirrors: MIRRORS,
    root: site.root,
    sharedIdentityFile: tizenbrewFile(dir),
    noticeFile: path.join(dir, "share", "updates.json"),
    resultFile: path.join(dir, "result.json"),
    tickMs: 0,
    refreshMs: 0,
    startDelayMs: 0,
    checkMs: 0,
    portRetryMs: 0,
    ...extra
  };
  const store = await startStore(deps);
  const token = () => readFileSync(path.join(dataDir, "token"), "utf8");
  const call = (method, route, body) =>
    new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: "127.0.0.1",
          port: store.api.port,
          path: route,
          method,
          headers: { "X-TizenShelf-Token": token() }
        },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () =>
            resolve({
              status: response.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString() || "null")
            })
          );
        }
      );
      request.on("error", reject);
      request.end(body === undefined ? undefined : JSON.stringify(body));
    });
  const until = async (condition) => {
    for (let i = 0; i < 300; i += 1) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("the condition never became true");
  };
  const idle = async () => {
    for (let i = 0; i < 200; i += 1) {
      if (store.queue.list().length === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail("the queue did not empty");
  };
  return { dir, dataDir, store, tv, logs, launched, call, idle, until, token, site, deps };
}

/** Every write below the folder fails, as on a TV with no free space. */
const fullDisk = (t, dir) => {
  const fs = require("node:fs");
  const write = fs.writeFileSync;
  return t.mock.method(fs, "writeFileSync", (file, ...rest) => {
    if (!String(file).startsWith(dir)) return write(file, ...rest);
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
};

test("a rule or a setting that a full disk did not save is refused, and the one before stays", async (t) => {
  const s = await running();
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    const rules = async () => {
      const { apps, settings } = (await s.call("GET", "/state")).body;
      return [apps.find((app) => app.entryId === "demo-app").policy, settings.defaultPolicy];
    };
    const before = await rules();
    const full = fullDisk(t, s.dataDir);
    for (const [route, body] of [
      ["/policy", { entryId: "demo-app", policy: "manual" }],
      ["/settings", { defaultPolicy: "manual" }]
    ]) {
      const answer = await s.call("POST", route, body);
      assert.deepEqual([route, answer.status, answer.body.code], [route, 500, "ENOSPC"]);
    }
    assert.deepEqual(await rules(), before);
    full.mock.restore();
    await s.call("POST", "/policy", { entryId: "demo-app", policy: "manual" });
    await s.call("POST", "/settings", { defaultPolicy: "manual" });
    assert.deepEqual(await rules(), ["manual", "manual"]);
  } finally {
    s.store.stop();
  }
});

test("the store starts on a full disk, with the token of the start before", async (t) => {
  const token = "ab".repeat(32);
  const s = await running({
    prepare: (dataDir) => {
      writeFileSync(path.join(dataDir, "token"), token);
      // an earlier version ran here, and nobody changed a setting
      const own = { entryId: "tizenshelf", packageId: "TizenShelf", version: "0.0.0", counter: 0 };
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { tizenshelf: { ...own, widget: "0.0.0", status: "installed" } } })
      );
      fullDisk(t, dataDir);
    }
  });
  try {
    assert.equal(s.token(), token);
    const state = await s.call("GET", "/state");
    assert.equal(state.status, 200);
    assert.equal(state.body.settings.firstRunDone, true);
  } finally {
    s.store.stop();
  }
});

test("a store starts, syncs the catalog, installs, changes policy, undoes nothing and removes", async () => {
  const s = await running();
  try {
    const first = (await s.call("GET", "/state")).body;
    // The store knows itself.
    assert.deepEqual(
      first.apps.map((app) => [app.entryId, app.version]),
      [["tizenshelf", "0.0.1"]]
    );

    assert.equal(first.catalog, null);
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 400);

    assert.equal((await s.call("POST", "/catalog/refresh")).status, 200);
    const synced = (await s.call("GET", "/state")).body;
    assert.deepEqual(
      synced.catalog.entries.map((entry) => entry.id),
      ["demo-app"]
    );

    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    const installed = (await s.call("GET", "/state")).body.apps.find(
      (app) => app.entryId === "demo-app"
    );
    assert.equal(installed.status, "installed");
    assert.equal(installed.counter, 1);
    assert.equal(installed.policy, "ask");
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 409);

    assert.equal(
      (await s.call("POST", "/policy", { entryId: "demo-app", policy: "ask" })).status,
      200
    );
    assert.equal(
      (await s.call("POST", "/policy", { entryId: "other-app", policy: "ask" })).status,
      409
    );
    assert.equal((await s.call("POST", "/settings", { quietStart: "22:00" })).status, 200);
    assert.equal((await s.call("GET", "/state")).body.settings.quietStart, "22:00");
    assert.equal((await s.call("POST", "/settings", { nothing: 1 })).status, 400);

    // Nothing to undo after a first install; nothing to update either.
    assert.equal((await s.call("POST", "/undo", { entryId: "demo-app" })).status, 409);

    assert.equal((await s.call("POST", "/update", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.equal(
      (await s.call("GET", "/state")).body.apps.find((app) => app.entryId === "demo-app").counter,
      2
    );
    assert.equal((await s.call("POST", "/remove", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.equal(
      (await s.call("GET", "/state")).body.apps.some((app) => app.entryId === "demo-app"),
      false
    );
    assert.equal((await s.call("POST", "/remove", { entryId: "demo-app" })).status, 409);

    const health = (await s.call("GET", "/health")).body;
    assert.deepEqual(
      health.map((row) => row.id),
      ["developer-mode", "install-service", "free-space", "certificate", "catalog", "shared-copy"]
    );
    assert.equal(health.find((row) => row.id === "catalog").ok, true);
    // TizenBrew Installer's copy is still there: the check says so
    const shared = health.find((row) => row.id === "shared-copy");
    assert.deepEqual([shared.ok, shared.code], [true, "shared"]);
  } finally {
    s.store.stop();
  }
});

test("the state carries the phone page's address and code", async () => {
  const ctx = await running();
  const phone = (await ctx.call("GET", "/state")).body.phone;
  assert.match(phone.url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9]{6}\/$/);
  assert.match(phone.code, /^[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(phone.paired, 0);
  const off = await running({ phone: false });
  assert.equal((await off.call("GET", "/state")).body.phone, null);
  ctx.store.stop();
  off.store.stop();
});

test("/ready tries the TV as it is asked, and keeps quiet while a job uses it", async () => {
  let refuses = false;
  let commands = [];
  let hold = null;
  let installs = false;
  const tv = fakeTv();
  const s = await running({
    sdb: {
      packageCommand: async (command, options) => {
        installs = command.includes(core.packageIdFor("demo-app"));
        await hold;
        return tv.sdb.packageCommand(command, options);
      },
      sdbShell: async (command) => {
        commands.push(command);
        if (refuses) throw Object.assign(new Error("no"), { code: "SDB_CLOSED" });
        return "app_tizen_id = TizenShelf.App\n";
      }
    }
  });
  try {
    const page = new URL((await s.call("GET", "/state")).body.phone.url);
    const ask = async () => {
      const answer = await fetch(page.origin + "/ready");
      return [answer.status, await answer.text()];
    };
    assert.deepEqual(await ask(), [200, '{"v":1,"tv":true}']);
    // Not what the last check said: the TV is tried again.
    refuses = true;
    await s.until(async () => (await ask())[1] === '{"v":1,"tv":false}');
    refuses = false;
    await s.until(async () => (await ask())[1] === '{"v":1,"tv":true}');
    assert.equal((await s.call("POST", "/catalog/refresh")).status, 200);
    let go;
    hold = new Promise((resolve) => (go = resolve));
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.until(() => installs);
    commands = [];
    assert.equal((await ask())[0], 503);
    assert.deepEqual(
      commands.filter((command) => command === "0 vd_applist"),
      []
    );
    go();
    await s.idle();
    await s.until(async () => (await ask())[0] === 200);
  } finally {
    s.store.stop();
  }
});

test("a TV that refuses the store gets no install: said at once, and gone by itself", async () => {
  let refuses = true;
  const asked = [];
  const s = await running({
    prepare: (_dataDir, _dir, tv) => {
      const takes = tv.sdbShell;
      tv.sdbShell = async (command) => {
        if (refuses) throw Object.assign(new Error("no"), { code: "SDB_CLOSED" });
        return takes(command);
      };
    }
  });
  try {
    // known from the start on, without a question from the page
    await s.until(async () => (await s.call("GET", "/state")).body.tv?.takes === false);
    const { body } = await s.call("GET", "/state");
    assert.equal(body.tv.code, "SDB_CLOSED");
    assert.equal(body.tv.restart, false);
    assert.equal((await s.call("POST", "/catalog/refresh")).status, 200);
    s.store.queue.onChange((event) => asked.push(event.step));
    const page = new URL(body.phone.url);
    for (let press = 0; press < 2; press += 1) {
      const answer = await s.call("POST", "/install", { entryId: "demo-app" });
      assert.deepEqual([answer.status, answer.body.code], [409, "SDB_CLOSED"]);
    }
    assert.deepEqual(asked, [], "no job, no download");
    assert.equal((await (await fetch(page.origin + "/ready")).json()).tv, false);
    // the TV takes the store: each way to ask says so, and the install runs
    refuses = false;
    await s.until(async () => (await s.call("GET", "/tv")).body.takes === true);
    assert.deepEqual((await s.call("GET", "/state")).body.tv, { takes: true });
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.equal(asked.at(-1), "done");
    // it refuses again: an update is not started either
    refuses = true;
    await s.until(async () => (await s.call("GET", "/tv")).body.takes === false);
    const update = await s.call("POST", "/update", { entryId: "demo-app" });
    assert.deepEqual([update.status, update.body.code], [409, "SDB_CLOSED"]);
  } finally {
    s.store.stop();
  }
});

test("an install that the TV refuses puts what was known of it in doubt", async () => {
  let refuses = false;
  const s = await running({
    sdb: {
      packageCommand: async () => ({
        ok: false,
        code: "SDB_CLOSED",
        line: "",
        output: "",
        accepted: false
      }),
      sdbShell: async (command) => {
        if (refuses) throw Object.assign(new Error("no"), { code: "SDB_CLOSED" });
        return fakeTv().sdbShell(command);
      }
    }
  });
  try {
    await s.until(async () => (await s.call("GET", "/state")).body.tv?.takes === true);
    await s.call("POST", "/catalog/refresh");
    refuses = true;
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.equal(s.store.queue.failures()["demo-app"].code, "SDB_CLOSED");
    assert.notDeepEqual((await s.call("GET", "/state")).body.tv, { takes: true });
    await s.until(async () => (await s.call("GET", "/state")).body.tv?.takes === false);
  } finally {
    s.store.stop();
  }
});

test("every field the screen fixtures give the page is in the real state", async () => {
  const screens = path.join(here, "fixtures", "screens");
  const used = new Set();
  for (const file of readdirSync(screens)) {
    const fixture = JSON.parse(readFileSync(path.join(screens, file), "utf8"));
    for (const one of [fixture, ...fixture.states]) {
      for (const key of Object.keys(one.state ?? {})) used.add(key);
    }
  }
  const s = await running();
  try {
    const state = (await s.call("GET", "/state")).body;
    assert.deepEqual(
      [...used].filter((key) => !(key in state)),
      []
    );
  } finally {
    s.store.stop();
  }
});

test("a store started with a new runtime packs a manual app again unseen, and undo skips the repack", async () => {
  const s = await running();
  await s.call("POST", "/catalog/refresh");
  await s.call("POST", "/install", { entryId: "demo-app" });
  await s.idle();
  await s.call("POST", "/update", { entryId: "demo-app" });
  await s.idle();
  await s.call("POST", "/policy", { entryId: "demo-app", policy: "auto" });
  assert.equal(s.store.updatesItself(), true);
  await s.call("POST", "/policy", { entryId: "demo-app", policy: "manual" });
  assert.equal(s.store.updatesItself(), false);
  s.store.stop();
  const files = runtimeFiles(path.join(widgetDir, "runtime"));
  const shim = Buffer.concat([files.pageShim, Buffer.from("\n// fixed")]);
  const shimOf = (signed) =>
    core.zip.inflateEntry(core.zip.readZip(signed).find((e) => e.name === "tizenshelf/shim.js"));
  const again = await startStore({
    ...s.deps,
    runtime: () => ({ ...files, pageShim: shim }),
    tizen: { ...s.deps.tizen, localNow: () => new Date(2026, 11, 1, 2, 0) },
    tickMs: 20
  });
  try {
    const demo = async () => again.state().apps.find((app) => app.entryId === "demo-app");
    await s.until(async () => (await demo()).counter === 3);
    const { upkeep } = JSON.parse(readFileSync(path.join(s.dataDir, "apps.json"), "utf8")).apps[
      "demo-app"
    ];
    assert.equal(upkeep.packedAt, new Date(2026, 11, 1, 2, 0).getTime());
    assert.deepEqual(shimOf(s.tv.staged.at(-1)), shim);
    const repacked = await demo();
    assert.equal(repacked.updateVersion, null);
    assert.equal(repacked.ask, null);
    // what undo goes back to is still the version before the update, not the repack
    assert.equal(repacked.previous.counter, 1);
    const undo = await new Promise((resolve, reject) => {
      const headers = { "X-TizenShelf-Token": s.token() };
      const options = {
        host: "127.0.0.1",
        port: again.api.port,
        path: "/undo",
        method: "POST",
        headers
      };
      http.request(options, resolve).on("error", reject).end('{"entryId":"demo-app"}');
    });
    assert.equal(undo.statusCode, 200);
    // (the updater, the two versions, the repack, the undo; the next tick may pack the app once more)
    await s.until(() => s.tv.staged.length > 4);
    assert.deepEqual(shimOf(s.tv.staged[4]), files.pageShim);
  } finally {
    again.stop();
  }
});

test("a person goes before a repack: Remove and Open stop it, and Open waits out no install", async () => {
  const serve = {};
  let release;
  let holdInstall = null;
  const s = await running({
    serve,
    prepare: (_dataDir, _dir, tv) => {
      const { packageCommand } = tv.sdb;
      tv.sdb.packageCommand = async (...args) => {
        await holdInstall;
        return packageCommand(...args);
      };
    }
  });
  const url = moduleArtifact("demo-app", "1.0.0").entry.artifact.url;
  const { data } = moduleArtifact("demo-app", "1.0.0");
  const installed = "vd_appinstall " + core.packageIdFor("demo-app");
  const installs = () => s.tv.commands.filter((line) => line.includes(installed)).length;
  const repack = () => {
    serve[url] = new Promise((resolve) => (release = () => resolve(data)));
    return s.store.queue.enqueue({ kind: "update", entryId: "demo-app", reason: "repack" });
  };
  const step = (name) => s.until(() => s.store.queue.list().some((job) => job.step === name));
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();

    const first = repack();
    await step("download");
    const opening = s.call("POST", "/open", { entryId: "demo-app" });
    // (the answer waits until the repack has stopped)
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(s.launched, []);
    release();
    assert.equal((await opening).status, 200);
    assert.equal((await first).code, "CANCELLED");
    assert.deepEqual([s.launched.length, installs()], [1, 1]);

    let done;
    holdInstall = new Promise((resolve) => (done = resolve));
    const second = repack();
    release();
    await step("install");
    // the page is told of no repack, so the app does not look busy to it
    const { apps, queue: shown } = (await s.call("GET", "/state")).body;
    const demo = apps.find((app) => app.entryId === "demo-app");
    assert.deepEqual([demo.status, demo.version, shown], ["installed", "1.0.0", []]);
    const refused = await s.call("POST", "/open", { entryId: "demo-app" });
    assert.deepEqual([refused.status, refused.body.code], [409, "JOB_RUNNING"]);
    done();
    assert.equal((await second).ok, true);

    const third = repack();
    await step("download");
    assert.equal((await s.call("POST", "/remove", { entryId: "demo-app" })).status, 200);
    const { queue } = (await s.call("GET", "/state")).body;
    assert.deepEqual(
      queue.map((job) => job.kind),
      ["remove"]
    );
    release();
    assert.equal((await third).code, "CANCELLED");
    await s.idle();
    assert.equal(installs(), 2);
    assert.equal(s.store.state().apps.length, 1);
    assert.deepEqual(s.store.state().failures, {});
  } finally {
    s.store.stop();
  }
});

test("an app that needs a newer Tizen says so in the state, and is neither installed nor offered", async () => {
  const s = await running({
    tizenVersion: "5.0",
    listing: { minTizen: "5.5" },
    entries: { "new-app": { minTizen: "6.0" }, "old-app": { minTizen: "5.0" } },
    prepare: (dataDir, _dir, tv) => {
      const packageId = core.packageIdFor("demo-app");
      const demo = {
        entryId: "demo-app",
        packageId,
        version: "0.9.0",
        counter: 1,
        status: "installed",
        policy: "auto",
        installedAt: NOW.toISOString()
      };
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { "demo-app": demo } })
      );
      tv.installed.set(packageId + ".App", { version: core.widgetVersionFor(1) });
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    const { apps, catalog } = (await s.call("GET", "/state")).body;
    assert.deepEqual(Object.fromEntries(catalog.entries.map((entry) => [entry.id, entry.refuse])), {
      "demo-app": { tizen: "5.5" },
      "new-app": { tizen: "6.0" },
      "old-app": null
    });
    assert.equal(apps.find((app) => app.entryId === "demo-app").updateVersion, null);
    await s.call("POST", "/install", { entryId: "new-app" });
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    const { failures } = (await s.call("GET", "/state")).body;
    assert.equal(failures["new-app"].code, "NEEDS_TIZEN");
    assert.equal(failures["demo-app"].code, "NEEDS_TIZEN");
    // (the start installs the store's own update helper)
    assert.deepEqual(
      s.tv.commands.map((command) => command.split(" ").slice(1, 3)),
      [["vd_appinstall", "TizenShlfU"]]
    );
  } finally {
    s.store.stop();
  }
});

test("an update can be undone through the api", async () => {
  const s = await running();
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    assert.equal((await s.call("POST", "/undo", { entryId: "demo-app" })).status, 200);
    await s.idle();
    const app = (await s.call("GET", "/state")).body.apps.find(
      (item) => item.entryId === "demo-app"
    );
    assert.equal(app.counter, 3);
    assert.equal(app.previous, undefined);
  } finally {
    s.store.stop();
  }
});

test("events reach the page: queue steps, then the catalog", async () => {
  const s = await running();
  try {
    const seen = [];
    const request = http.get(
      { host: "127.0.0.1", port: s.store.api.port, path: "/events?token=" + s.token() },
      (response) => response.on("data", (chunk) => seen.push(String(chunk)))
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    await new Promise((resolve) => setTimeout(resolve, 50));
    request.destroy();
    const text = seen.join("");
    assert.match(text, /event: catalog\ndata: {"fetchedAt":/);
    assert.match(
      text,
      /event: queue\ndata: {"entryId":"demo-app","kind":"install","reason":"user","step":"queued"}/
    );
    assert.match(text, /"step":"install","percent":90/);
    assert.match(text, /"step":"done"/);
    // the log has each step once, timed from the job's first
    const steps = s.logs.filter(([event]) => event === "job-step").map(([, d]) => d);
    assert.deepEqual(
      steps.map((d) => d.split(" ")[0]),
      ["download", "verify", "pack", "sign", "install", "done"]
    );
    assert.ok(
      steps.every((d) => /^\w+ \d+$/.test(d)),
      steps.join()
    );
  } finally {
    s.store.stop();
  }
});

test("a refresh that found nothing new sends the page no catalog event", async () => {
  const s = await running();
  try {
    const seen = [];
    const request = http.get(
      { host: "127.0.0.1", port: s.store.api.port, path: "/events?token=" + s.token() },
      (response) => response.on("data", (chunk) => seen.push(String(chunk)))
    );
    await new Promise((resolve) => request.on("response", resolve));
    const count = () => seen.join("").split("event: catalog").length - 1;
    await s.call("POST", "/catalog/refresh");
    await s.until(() => count() > 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const first = count();
    await s.call("POST", "/catalog/refresh");
    await new Promise((resolve) => setTimeout(resolve, 50));
    request.destroy();
    assert.equal(count(), first);
  } finally {
    s.store.stop();
  }
});

test("a second start of the service finds the port taken and leaves the token alone", async () => {
  const s = await running();
  try {
    const before = s.token();
    const second = await startStore({
      dataDir: s.dataDir,
      widgetDir,
      fetch: async () => null,
      tizen: {
        runningApps: async () => [],
        appInfo: async () => null,
        freeSpace: async () => 0
      },
      sdb: { packageCommand: async () => ({ ok: true }), sdbShell: async () => "" },
      runtime: () => runtime,
      stageDir: s.dir,
      now: () => NOW,
      log: () => {},
      port: s.store.api.port,
      tickMs: 0,
      refreshMs: 0,
      portRetryMs: 0
    });
    assert.equal(second, null);
    assert.equal(s.token(), before);
  } finally {
    s.store.stop();
  }
});

// Every start deletes the helper's result, whatever it holds: the helper takes the deletion as the
// sign that the new store started, and puts the previous store back when it does not come.
test("a state file that holds something else after a disk fault does not stop the start", async () => {
  for (const [file, content] of [
    ["apps.json", "null"],
    ["apps.json", "{}"],
    ["clock.json", "null"],
    ["phones.json", "{}"]
  ]) {
    const s = await running({
      prepare: (dataDir) => writeFileSync(path.join(dataDir, file), content)
    });
    assert.equal((await s.call("GET", "/state")).status, 200, file + " with " + content);
    s.store.stop();
  }
});

test("each start deletes the update result; it is recorded when it is of the store's own update", async () => {
  const dir = tempDir("os-ctl-result-");
  const resultFile = path.join(dir, "result.json");
  const result = { planId: "1-ab", version: "1.2.0", ok: true, code: null };
  const pending = { planId: "1-ab", version: "1.2.0", entryVersion: "v1.2.0" };
  writeFileSync(resultFile, JSON.stringify(result));
  const s = await running({
    resultFile,
    prepare: (dataDir) =>
      writeFileSync(path.join(dataDir, "self-update-pending.json"), JSON.stringify(pending))
  });
  try {
    const own = (await s.call("GET", "/state")).body.apps.find(
      (app) => app.entryId === "tizenshelf"
    );
    // The widget on the TV is still the one the config.xml says; the result names what was installed.
    assert.equal(existsSync(resultFile), false, "the start took the result");
    assert.equal(own.policy, "ask");
  } finally {
    s.store.stop();
  }
  // A result nobody launched is ignored, and never blocks the start.
  const forged = path.join(dir, "forged.json");
  writeFileSync(forged, JSON.stringify({ planId: "evil", version: "9.9.9", ok: true }));
  const t = await running({ resultFile: forged });
  try {
    const own = (await t.call("GET", "/state")).body.apps.find(
      (app) => app.entryId === "tizenshelf"
    );
    assert.equal(own.version, "0.0.1");
    assert.equal(existsSync(forged), false, "the start took the result");
  } finally {
    t.store.stop();
  }
});

test("without a certificate installs say so, and the health row asks for one", async () => {
  const s = await running({ identity: false });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    assert.equal(
      (await s.call("GET", "/state")).body.apps.some((app) => app.entryId === "demo-app"),
      false
    );
    const row = (await s.call("GET", "/health")).body.find((item) => item.id === "certificate");
    assert.equal(row.ok, false);
    assert.equal(row.fix, "renew-certificate");
    assert.ok(s.logs.some(([event, detail]) => event === "job" && detail.code === "NO_IDENTITY"));
  } finally {
    s.store.stop();
  }
});

test("an app removed outside the store leaves the list as the store is opened, or shown again", async () => {
  const s = await running();
  const listed = async () => (await s.call("GET", "/state")).body.apps.map((app) => app.entryId);
  const install = async () => {
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    assert.ok((await listed()).includes("demo-app"));
    s.tv.installed.delete(core.packageIdFor("demo-app") + ".App");
  };
  try {
    await s.call("POST", "/catalog/refresh");
    await install();
    let told = "";
    const events = http.get({
      host: "127.0.0.1",
      port: s.store.api.port,
      path: "/events?token=" + s.token()
    });
    events.on("response", (response) => response.on("data", (chunk) => (told += chunk)));
    await s.until(async () => !(await listed()).includes("demo-app"));
    await s.until(() => told.includes("event: catalog"));
    await install();
    await s.call("POST", "/look");
    assert.ok(!(await listed()).includes("demo-app"));
    events.destroy();
  } finally {
    s.store.stop();
  }
});

test("an app reinstalled from an older copy is flagged and put back by the store", async () => {
  const s = await running({ checkMs: 20 });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    const count = (await s.call("GET", "/state")).body.apps.find(
      (app) => app.entryId === "demo-app"
    ).counter;
    assert.equal(count, 1);
    // Someone copied the staged package of version 0.0.1 and installed it again.
    s.tv.installed.set(core.packageIdFor("demo-app") + ".App", { version: "0.0.1" });
    await s.until(
      async () =>
        (await s.call("GET", "/state")).body.apps.find((app) => app.entryId === "demo-app")
          .counter === 2
    );
    await s.idle();
    assert.ok(s.logs.some(([event]) => event === "tampered"));
    await s.until(
      async () => !(await s.call("GET", "/health")).body.some((row) => row.id === "tampered")
    );
    assert.equal(
      s.tv.installed.get(core.packageIdFor("demo-app") + ".App").version,
      core.widgetVersionFor(2)
    );
  } finally {
    s.store.stop();
  }
});

test("a request of another kind for an app that is busy is refused with 409", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const tv = fakeTv();
  const sdb = {
    packageCommand: async (command, options) => {
      if (command.includes("vd_appinstall")) await gate;
      return tv.sdb.packageCommand(command, options);
    },
    sdbShell: tv.sdbShell
  };
  const s = await running({ sdb });
  try {
    await s.call("POST", "/catalog/refresh");
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    // The install is under way (its record is there) when the remove is asked for.
    await s.until(async () =>
      (await s.call("GET", "/state")).body.apps.some((app) => app.entryId === "demo-app")
    );
    const refused = await s.call("POST", "/remove", { entryId: "demo-app" });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "JOB_RUNNING");
    release();
    await s.idle();
  } finally {
    release();
    s.store.stop();
  }
});

test("sdb waits for the delay after start, but for whether the TV takes the store", async () => {
  const shells = [];
  const sdb = {
    packageCommand: async () => ({ ok: true }),
    sdbShell: async (command) => {
      shells.push(command);
      return "0 getduid\nABCDEF123456XYZ\n";
    }
  };
  const s = await running({ sdb, startDelayMs: 200 });
  try {
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(shells, ["0 vd_applist"]);
    await s.until(() => shells.length > 1);
  } finally {
    s.store.stop();
  }
});

test("another program on the store's port is not taken for a twin, is reported, and the store starts when it leaves", async () => {
  const squatter = http.createServer((request, response) => response.end('{"proof":"nope"}'));
  await new Promise((resolve) => squatter.listen(0, "127.0.0.1", resolve));
  const port = squatter.address().port;
  let late = null;
  const logs = [];
  const dir = tempDir("os-ctl-squat-");
  const dataDir = path.join(dir, "data");
  mkdirSync(dataDir);
  writeFileSync(path.join(dataDir, "token"), "a".repeat(64));
  const deps = {
    dataDir,
    widgetDir,
    fetch: async () => null,
    tizen: {
      runningApps: async () => [],
      appInfo: async () => null,
      freeSpace: async () => 0,
      localNow: () => NOW
    },
    sdb: { packageCommand: async () => ({ ok: true }), sdbShell: async () => "" },
    hasOwnAddress: async () => false,
    runtime: () => runtime,
    stageDir: path.join(dir, "stage"),
    now: () => NOW,
    log: (event) => logs.push(event),
    port,
    tickMs: 0,
    refreshMs: 0,
    startDelayMs: 0,
    checkMs: 0,
    portRetryMs: 50,
    onLate: (store) => (late = store)
  };
  const first = await startStore(deps);
  assert.equal(first, null);
  assert.ok(logs.includes("port-held-by-other"));
  assert.equal(existsSync(path.join(dataDir, "port-problem.json")), true);
  assert.equal(
    readFileSync(path.join(dataDir, "token"), "utf8"),
    "a".repeat(64),
    "the token is left alone"
  );
  squatter.closeAllConnections();
  await new Promise((resolve) => squatter.close(resolve));
  for (let i = 0; i < 200 && !late; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(late, "the store started once the port was free");
  assert.equal(existsSync(path.join(dataDir, "port-problem.json")), false);
  late.stop();
});

test("a second instance of the service writes nothing, and takes over when the first one ends", async () => {
  const s = await running();
  const files = () =>
    readdirSync(s.dataDir, { recursive: true })
      .filter((name) => statSync(path.join(s.dataDir, name)).isFile())
      .sort()
      .map((name) => [name, core.hash.sha256Hex(readFileSync(path.join(s.dataDir, name)))]);
  // (the last thing a start writes)
  await s.until(() => existsSync(path.join(s.dataDir, "self-update-helper.json")));
  const before = files();
  let wanted = true;
  let took;
  const late = new Promise((resolve) => (took = resolve));
  const looks = [];
  const twin = {
    ...s.deps,
    port: s.store.api.port,
    portRetryMs: 10,
    wanted: () => {
      looks.push(files());
      return wanted;
    },
    onLate: took
  };
  assert.equal(await startStore(twin), null);
  await s.until(() => looks.length > 2);
  looks.forEach((look) => assert.deepEqual(look, before));
  s.store.stop();
  const next = await late;
  try {
    assert.equal(next.api.port, twin.port);
    // An instance that was stopped while it waited lets the port go by.
    assert.equal(await startStore({ ...twin, onLate: () => assert.fail("it was stopped") }), null);
    const seen = looks.length;
    wanted = false;
    await s.until(() => looks.length > seen);
  } finally {
    next.stop();
  }
});

test("a service without the port passes an app's look on to the store that has it, and to nobody else", async () => {
  let now = NOW;
  const s = await running({ refreshMs: 3600000, now: () => now });
  const asked = [];
  const impostor = http.createServer((request, response) => {
    asked.push(request.method + " " + request.url.split("?")[0]);
    response.end('{"proof":"abc"}');
  });
  try {
    const fetchedAt = () => s.store.state().catalog?.fetchedAt;
    await s.until(fetchedAt);
    now = new Date(NOW.getTime() + 20 * 60000);
    await tellTwin(s.dataDir, s.store.api.port, "Abc123defg");
    await s.until(() => fetchedAt() === now.toISOString());

    await new Promise((resolve) => impostor.listen(0, "127.0.0.1", resolve));
    await tellTwin(s.dataDir, impostor.address().port, "Abc123defg");
    assert.deepEqual(asked, ["GET /whoami"], "the token is not for a program that has none");
  } finally {
    impostor.close();
    s.store.stop();
  }
});

test("the first catalog download is flagged while it runs, and settles even when it fails", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const s = await running({
    refreshMs: 60000,
    fetch: async () => {
      await gate;
      throw Object.assign(new Error("offline"), { code: "OFFLINE" });
    }
  });
  try {
    const during = (await s.call("GET", "/state")).body;
    assert.equal(during.catalog, null);
    assert.equal(during.catalogLoading, true);
    release();
    await s.until(async () => (await s.call("GET", "/state")).body.catalogLoading === false);
    assert.equal((await s.call("GET", "/state")).body.catalog, null);
  } finally {
    s.store.stop();
  }
});

test("open launches a site mod as the TV's app list does", async () => {
  const packageId = core.packageIdFor("demo-app");
  const s = await running({
    listing: { kind: "tizenbrew-mods", debugStart: true },
    // Installed already (a site mod's pack needs a mods package; the route only needs the record).
    prepare: (dataDir, _dir, tv) => {
      tv.installed.set(packageId + ".App", { version: "1.0.1" });
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({
          apps: {
            "demo-app": {
              entryId: "demo-app",
              packageId,
              version: "1.0.0",
              counter: 1,
              status: "installed",
              policy: "ask",
              installedAt: "2026-12-01T00:00:00.000Z"
            }
          }
        })
      );
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    assert.equal((await s.call("POST", "/open", { entryId: "demo-app" })).status, 200);
    assert.deepEqual(s.launched, [packageId + ".App"]);
    const kept = () =>
      JSON.parse(readFileSync(path.join(s.dataDir, "apps.json"), "utf8")).apps["demo-app"];
    const openedAt = NOW.getTime();
    assert.deepEqual(kept().upkeep, { openedAt }, "the store knows that the app was opened");
    s.store.opened("NoSuchApp1");
    // An update keeps it, and the page is not told of it.
    await s.call("POST", "/policy", { entryId: "demo-app", policy: "manual" });
    assert.deepEqual(kept().upkeep, { openedAt });
    assert.equal("upkeep" in s.store.state().apps.find((a) => a.entryId === "demo-app"), false);
  } finally {
    s.store.stop();
  }
});

test("routes: open, default policy, first run, shared copy and QR codes", async () => {
  const s = await running();
  try {
    const code = await s.call("POST", "/qr", { text: "http://192.0.2.14:2792/#482913" });
    assert.equal(code.status, 200);
    assert.equal(code.body.n, 29);
    assert.ok(code.body.d.startsWith("M0 0h1v1h-1z"));
    for (const text of ["", "x".repeat(2332), 7]) {
      assert.equal((await s.call("POST", "/qr", { text: text })).status, 400);
    }
    const bad = await s.call("POST", "/open", { entryId: "demo-app" }); // not installed yet
    assert.equal(bad.status, 409);
    assert.equal((await s.call("POST", "/open", { entryId: "../x" })).status, 400);
    assert.equal((await s.call("POST", "/settings", { defaultPolicy: "now" })).status, 400);
    assert.equal(
      (await s.call("POST", "/settings", { defaultPolicy: "manual", firstRunDone: true })).status,
      200
    );
    const state = (await s.call("GET", "/state")).body.settings;
    assert.equal(state.defaultPolicy, "manual");
    assert.equal(state.firstRunDone, true);
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    assert.equal(
      (await s.call("GET", "/state")).body.apps.find((a) => a.entryId === "demo-app").policy,
      "manual"
    );
    assert.equal((await s.call("POST", "/open", { entryId: "demo-app" })).status, 200);
    const mine = (await s.call("GET", "/state")).body.apps.find((a) => a.entryId === "demo-app");
    assert.deepEqual(s.launched, [mine.packageId + ".App"]);
    const removed = await s.call("POST", "/certificate/remove-shared");
    assert.equal(removed.status, 200);
    assert.equal(typeof removed.body.removed, "boolean");
  } finally {
    s.store.stop();
  }
});

async function pairPhone(s) {
  const { url, code } = (await s.call("GET", "/state")).body.phone;
  const u = new URL(url);
  const reply = await fetch(url + "pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", Host: u.host },
    body: JSON.stringify({ code })
  });
  assert.equal(reply.status, 200);
  return reply.headers.get("set-cookie").split(";")[0];
}

test("the TV installs a listed community app with the unreviewed switch off", async () => {
  const s = await running({ badge: "community" });
  try {
    await s.call("POST", "/settings", { unreviewed: false });
    await s.call("POST", "/catalog/refresh");
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    const { apps } = (await s.call("GET", "/state")).body;
    assert.equal(apps.find((app) => app.entryId === "demo-app").status, "installed");
  } finally {
    s.store.stop();
  }
});

test("the phone sees and installs community apps only while the unreviewed switch is on", async () => {
  const s = await running({ badge: "community" });
  try {
    await s.call("POST", "/settings", { unreviewed: false });
    await s.call("POST", "/catalog/refresh");
    const cookie = await pairPhone(s);
    const base = (await s.call("GET", "/state")).body.phone.url;
    const phone = (route, init) =>
      fetch(base + route, {
        ...init,
        headers: { Cookie: cookie, "Content-Type": "application/json" }
      });
    const entries = async () => (await (await phone("state")).json()).catalog.entries;
    const install = async (agreed) => {
      const body = JSON.stringify({ entryId: "demo-app", agreed });
      const reply = await phone("install", { method: "POST", body });
      return [reply.status, (await reply.json()).code];
    };
    assert.equal((await entries()).length, 0);
    assert.deepEqual(await install(true), [400, "UNKNOWN_ENTRY"]);
    await s.call("POST", "/settings", { unreviewed: true });
    assert.equal((await entries()).length, 1);
    assert.deepEqual(await install(), [400, "NOT_AGREED"], "nobody was asked");
    assert.deepEqual(await install(true), [200, undefined]);
    await s.idle();
  } finally {
    s.store.stop();
  }
});

const HANDOFF_KEY = crypto.randomBytes(32);
const SERVE_ID = "ab".repeat(16);
function sealedIdentity() {
  const identity = testIdentity();
  const part = (p) => ({ key: p.keyPem, chain: p.chain.map((der) => der.toString("base64")) });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", HANDOFF_KEY, iv);
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify({ author: part(identity.author), distributor: part(identity.distributor) })
    ),
    cipher.final()
  ]);
  return Buffer.from(
    JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64")
    })
  );
}
function plantHandoff(stageDir) {
  mkdirSync(stageDir, { recursive: true });
  const name = "cd".repeat(16) + ".json";
  const base = "http://10.0.0.20:4000/handoff/" + SERVE_ID;
  writeFileSync(
    path.join(stageDir, name),
    JSON.stringify({
      v: 1,
      serveId: SERVE_ID,
      url: base,
      ack: base + "/ack",
      key: HANDOFF_KEY.toString("hex")
    })
  );
  writeFileSync(
    path.join(stageDir, "tizenshelf-handoff.json"),
    JSON.stringify({ v: 1, file: name })
  );
}

test("the page starting the service looks for the handoff again after the first window", async () => {
  const dirs = {};
  const s = await running({
    identity: false,
    prepare: (_data, dir) => (dirs.stage = path.join(dir, "sdk_tools")),
    handoffDeps: { windowMs: 0, get: async () => sealedIdentity(), post: async () => undefined }
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(s.store.identity.status().present, false);
    plantHandoff(dirs.stage);
    s.store.checkHandoff();
    await s.until(() => s.store.identity.status().present);
  } finally {
    s.store.stop();
  }
});

test("a handoff that failed and then succeeds no longer shows its failure in the health check", async () => {
  const dirs = {};
  let tries = 0;
  const s = await running({
    identity: false,
    prepare: (_data, dir) => {
      dirs.stage = path.join(dir, "sdk_tools");
      plantHandoff(dirs.stage);
    },
    handoffDeps: {
      windowMs: 0,
      get: async () => {
        tries += 1;
        // The installer's PC refused the first fetch (a firewall); the person ran it again.
        if (tries === 1) throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
        return sealedIdentity();
      },
      post: async () => undefined
    }
  });
  try {
    await s.until(async () =>
      (await s.call("GET", "/health")).body.some((item) => item.id === "handoff")
    );
    plantHandoff(dirs.stage);
    s.store.checkHandoff();
    await s.until(() => s.store.identity.status().present);
    const rows = (await s.call("GET", "/health")).body;
    assert.equal(
      rows.find((item) => item.id === "handoff"),
      undefined
    );
  } finally {
    s.store.stop();
  }
});

test("a clock that was once far ahead does not expire the catalog for good", async () => {
  const s = await running({
    prepare: (dataDir) =>
      writeFileSync(
        path.join(dataDir, "clock.json"),
        JSON.stringify({ max: Date.parse("2031-01-01") })
      )
  });
  try {
    await s.store.catalog.refresh();
    assert.equal(s.store.catalog.usable(), true);
    assert.equal((await s.call("GET", "/state")).body.catalog.stale, false);
  } finally {
    s.store.stop();
  }
});

test("a store time once pushed a year ahead comes back with the next signed catalog", async () => {
  const ahead = NOW.getTime() + 365 * 24 * 3600 * 1000;
  const s = await running({
    prepare: (dataDir) =>
      writeFileSync(path.join(dataDir, "clock.json"), JSON.stringify({ at: ahead, wall: ahead }))
  });
  try {
    await s.store.catalog.refresh();
    const saved = JSON.parse(readFileSync(path.join(s.dataDir, "clock.json"), "utf8"));
    assert.equal(saved.at, NOW.getTime());
  } finally {
    s.store.stop();
  }
});

test("an install that failed while no page listened is still in the state, until it is tried again", async () => {
  const url = moduleArtifact("demo-app", "1.0.0").entry.artifact.url;
  const serve = { [url]: Buffer.from("not the package") };
  const s = await running({ serve });
  try {
    await s.store.catalog.refresh();
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    // No event stream was open: the reason is in the state the page reads when it comes back.
    const state = (await s.call("GET", "/state")).body;
    assert.deepEqual(state.failures, {
      "demo-app": { kind: "install", reason: "user", code: "LENGTH_MISMATCH" }
    });
    delete serve[url];
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.deepEqual((await s.call("GET", "/state")).body.failures, {});
  } finally {
    s.store.stop();
  }
});

test("the store can update itself, and remove its updater, while its own page is running", async () => {
  const s = await running();
  try {
    s.tv.running.add("TizenShelf.App");
    const answer = await s.call("POST", "/update", { entryId: "tizenshelf" });
    // This catalog has no store release; what matters is that the running page is not the reason.
    assert.notEqual(answer.body.code, "BUSY_APP_RUNNING");
    const removal = await s.call("POST", "/remove", { entryId: "tizenshelf" });
    assert.notEqual(removal.body.code, "BUSY_APP_RUNNING");
  } finally {
    s.store.stop();
  }
});

test("the phone page closes a minute after the store page's last stream and opens again with it", async () => {
  // Long enough that a loaded machine still sees the page open before it closes.
  const s = await running({ phoneIdleMs: 1000 });
  try {
    const open = async () => {
      const url = (await s.call("GET", "/state")).body.phone;
      return url;
    };
    assert.notEqual(await open(), null);
    // No page stream: the phone listener goes.
    await s.until(async () => (await open()) === null);
    // The page's event stream comes back.
    const request = http.get({
      host: "127.0.0.1",
      port: s.store.api.port,
      path: "/events?token=" + s.token()
    });
    await new Promise((resolve) => request.on("response", resolve));
    assert.notEqual(await open(), null, "it opens again for the page");
    request.destroy();
  } finally {
    s.store.stop();
  }
});

test("the phone page follows the TV's address: a network that comes late, and another one", async (t) => {
  const os = require("node:os");
  let addresses = [];
  t.mock.method(os, "networkInterfaces", () => ({
    eth0: addresses.map((address) => ({ address, family: "IPv4", internal: false }))
  }));
  const looks = [];
  const every = globalThis.setInterval;
  t.mock.method(globalThis, "setInterval", (fn, ms, ...rest) => {
    if (ms === 10000) looks.push(fn);
    return every(fn, ms, ...rest);
  });
  const s = await running({ phone: { port: 0 } });
  const link = async () => (await s.call("GET", "/state")).body.phone;
  const answers = async (url) => (await fetch(url).catch(() => null))?.status ?? null;
  try {
    const events = [];
    const request = http.get({
      host: "127.0.0.1",
      port: s.store.api.port,
      path: "/events?token=" + s.token()
    });
    await new Promise((resolve) =>
      request.on("response", (response) => {
        response.on("data", (chunk) => events.push(String(chunk)));
        resolve();
      })
    );
    assert.equal(await link(), null, "no network yet");
    assert.equal(looks.length, 1);
    addresses = ["127.0.0.1"];
    looks[0]();
    await s.until(async () => (await link()) !== null);
    await s.until(() => events.join("").includes('"phone":true'));
    const first = await link();
    assert.equal(await answers(first.url), 200);
    looks[0]();
    assert.deepEqual(await link(), first, "the same address: nothing changes");
    addresses = [];
    looks[0]();
    assert.deepEqual(await link(), first, "a short loss of the network ends nothing");
    addresses = ["127.0.0.2"];
    looks[0]();
    await s.until(async () => (await link())?.url.startsWith("http://127.0.0.2:"));
    const second = await link();
    assert.equal(await answers(second.url), 200);
    assert.equal(await answers(first.url), null, "the old address is closed");
    assert.equal(new URL(second.url).pathname, new URL(first.url).pathname);
    request.destroy();
  } finally {
    s.store.stop();
  }
});

test("an install that an old catalog would refuse looks at it again first; the store's own job does not", async () => {
  let days = -3;
  let online = true;
  let asked = 0;
  const s = await running({ now: () => new Date(NOW.getTime() + days * 86400000) });
  const { fetch } = s.site;
  s.site.fetch = (...args) => {
    asked += 1;
    return online ? fetch(...args) : Promise.reject(new Error("offline"));
  };
  const install = async (reason) => {
    const { code } = await s.store.queue.enqueue({ kind: "install", entryId: "demo-app", reason });
    return code;
  };
  try {
    await s.call("POST", "/catalog/refresh");
    // Three days without a network: the saved list is too old to install from.
    days = 0;
    online = false;
    assert.equal(await install("user"), "CATALOG_EXPIRED");
    online = true;
    assert.equal(await install("user"), undefined);
    days = 3;
    asked = 0;
    const own = { kind: "update", entryId: "demo-app", reason: "quiet-hours" };
    assert.equal((await s.store.queue.enqueue(own)).code, "CATALOG_EXPIRED");
    assert.equal(asked, 0);
  } finally {
    s.store.stop();
  }
});

test("community apps show and install only with the unreviewed switch on, and are never updated", async () => {
  const artifact = moduleArtifact("comm-app", "2.0.0");
  const { entry } = artifact;
  const row = {
    id: "comm-app",
    name: "Comm",
    summary: "From the community.",
    source: entry.source,
    artifact: entry.artifact,
    scan: { privileges: [], hosts: ["example.com"], findings: 2, rules: ["eval"] },
    scannedAt: "2026-12-01T03:00:00Z"
  };
  const bad = { ...row, id: "bad-app", source: { type: "nope" } };
  const list = { version: 1, generatedAt: "2026-12-01T03:00:00Z", entries: [row, bad] };
  const gone = {
    entryId: "gone-app",
    packageId: "TsGONEGONE",
    version: "1.0.0",
    counter: 1,
    status: "installed",
    policy: "auto",
    installedAt: "2026-12-01T00:00:00Z"
  };
  const s = await running({
    community: { list, artifact },
    prepare: (dataDir, _dir, tv) => {
      // Still on the TV, so the start-up check keeps the record.
      tv.installed.set("TsGONEGONE.App", { version: "1.0.0" });
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { "gone-app": gone } })
      );
    }
  });
  try {
    await s.call("POST", "/settings", { unreviewed: false });
    await s.call("POST", "/catalog/refresh");
    // Off: the list is not shown and the app cannot be installed, however it is asked for.
    let state = (await s.call("GET", "/state")).body;
    assert.deepEqual(state.catalog.community, []);
    // apart, for Search to say how many more would match
    assert.deepEqual(
      state.catalog.hidden.map((item) => item.id),
      ["comm-app"]
    );
    assert.equal((await s.call("POST", "/install", { entryId: "comm-app" })).status, 400);
    await s.call("POST", "/settings", { unreviewed: true });
    state = (await s.call("GET", "/state")).body;
    assert.deepEqual(state.catalog.hidden, []);
    assert.deepEqual(
      state.catalog.community.map((item) => [item.id, item.badge, item.scan.findings]),
      [["comm-app", "community", 2]]
    );
    assert.deepEqual(state.catalog.community[0].hosts, ["example.com"]);
    assert.deepEqual(
      state.catalog.entries.map((item) => item.id),
      ["demo-app"]
    );
    assert.equal((await s.call("POST", "/install", { entryId: "comm-app" })).status, 200);
    await s.idle();
    state = (await s.call("GET", "/state")).body;
    const installed = state.apps.find((app) => app.entryId === "comm-app");
    assert.equal(installed.status, "installed");
    assert.equal(installed.unlisted, false);
    assert.equal(installed.updateVersion, null);
    // An update of a community app is refused; an installed app no list names is marked unlisted.
    assert.equal((await s.call("POST", "/update", { entryId: "comm-app" })).status, 400);
    assert.equal(state.apps.find((app) => app.entryId === "gone-app").unlisted, true);
  } finally {
    s.store.stop();
  }
});

const devBody = (extra = {}) => ({
  id: "my-mod",
  name: "My Mod",
  version: "1.2.3",
  appPath: "index.html",
  keys: ["MediaPlay"],
  devUrl: "http://127.0.0.1:4567",
  ...extra
});

/** A computer that the TV knows: the person turned Testing on, opened the page and said yes. */
async function computer(s) {
  await s.call("POST", "/settings", { testing: true });
  await s.call("POST", "/testing/computer", { open: true });
  const { url } = (await s.call("GET", "/state")).body.phone;
  let headers = {};
  const send = async (method, route, body, more) => {
    const raw = Buffer.isBuffer(body);
    const reply = await fetch(new URL("/computer" + route, url), {
      method,
      headers: { ...headers, ...more },
      body: raw || body === undefined ? body : JSON.stringify(body)
    });
    return { status: reply.status, body: await reply.json() };
  };
  const asked = (await send("POST", "", { name: "desk" })).body;
  const { ask } = (await s.call("GET", "/testing")).body.computer;
  assert.deepEqual([ask.name, ask.code, ask.address], ["desk", asked.code, "127.0.0.1"]);
  await s.call("POST", "/testing/answer", { id: ask.id, allow: true });
  const { body } = await send("GET", "/ask", undefined, { "X-TizenShelf-Ask": asked.ask });
  assert.equal(body.state, "allowed");
  headers = { Authorization: "TizenShelf " + body.secret };
  return send;
}

test("a development app installs under TsDev, is marked DEV, is never updated and goes with remove all", async () => {
  const shells = [];
  const s = await running({
    sdb: {
      packageCommand: (command, options) => s.tv.sdb.packageCommand(command, options),
      sdbShell: async (command) => {
        shells.push(command);
        // (asked as the store starts: `s` is not there yet)
        if (command === "0 vd_applist") return appList("TizenShelf.App");
        if (command.startsWith("0 debug ")) return "debug 1 port: 40352\n";
        if (command.startsWith("0 ")) return s.tv.sdbShell(command);
        return "0 getduid\nABCDEF123456XYZ\n";
      }
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    const send = await computer(s);
    const dev = (body) => send("POST", "/dev", body);
    assert.equal((await dev(devBody({ devUrl: "https://x:1" }))).status, 400);
    assert.equal((await dev(devBody({ id: "A" }))).status, 400);
    assert.equal((await dev(devBody())).status, 200);
    await s.idle();
    const state = (await s.call("GET", "/state")).body;
    const app = state.apps.find((item) => item.entryId === "dev-my-mod");
    assert.equal(app.dev, true);
    assert.equal(app.name, "My Mod");
    assert.match(app.packageId, /^TsDev[A-Z2-7]{5}$/);
    assert.equal(app.unlisted, false);
    assert.equal(app.updateVersion, null);
    assert.equal(app.policy, "manual");
    const config = core.zip
      .readZip(s.tv.staged[s.tv.staged.length - 1])
      .find((entry) => entry.name === "config.xml");
    assert.match(core.zip.inflateEntry(config).toString("utf8"), /<name>DEV My Mod<\/name>/);
    // The same dev app again is a reinstall with the next counter; an update is not a thing.
    assert.equal((await dev(devBody())).status, 200);
    await s.idle();
    assert.equal(
      (await s.call("GET", "/state")).body.apps.find((item) => item.entryId === "dev-my-mod")
        .counter,
      2
    );
    assert.equal((await s.call("POST", "/update", { entryId: "dev-my-mod" })).status, 400);

    // DevTools: opt in per app; a running app is ended first, and "off" ends it too.
    const appId = app.packageId + ".App";
    const devtools = (entryId, on) => s.call("POST", "/dev/devtools", { entryId, on });
    s.tv.running.add(appId);
    assert.deepEqual((await devtools("dev-my-mod", true)).body, { ok: true, port: 40352 });
    assert.deepEqual(shells.slice(-2), ["0 was_kill " + appId, "0 debug " + appId]);
    assert.deepEqual((await s.call("GET", "/state")).body.devtools["dev-my-mod"], {
      port: 40352,
      until: new Date(NOW.getTime() + 3600000).toISOString()
    });
    assert.equal((await send("GET", "/job?id=dev-my-mod")).body.port, 40352);
    s.tv.running.add(appId);
    assert.equal((await devtools("dev-my-mod", false)).status, 200);
    assert.equal(s.tv.running.has(appId), false);
    assert.deepEqual((await s.call("GET", "/state")).body.devtools, {});
    assert.equal((await devtools("nothing", true)).status, 409);

    // Remove all development apps leaves the others alone.
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.equal((await s.call("POST", "/dev/remove-all")).status, 200);
    await s.idle();
    assert.deepEqual((await s.call("GET", "/state")).body.apps.map((item) => item.entryId).sort(), [
      "demo-app",
      "tizenshelf"
    ]);
  } finally {
    s.store.stop();
  }
});

test("an install that was cut off is told at the next start, and the next one starts clean", async () => {
  const note = (dataDir) => path.join(dataDir, "installing.json");
  // the TV had said before the cut that it has no such app
  const absent = (dataDir) => path.join(dataDir, "installing-new.json");
  const asked = [];
  let during;
  const s = await running({
    prepare: (dataDir, _dir, tv) => {
      writeFileSync(note(dataDir), '"demo-app"');
      writeFileSync(absent(dataDir), '"demo-app"');
      const install = tv.sdb.packageCommand;
      tv.sdb.packageCommand = (...args) => {
        during = [note, absent].map((file) => readFileSync(file(dataDir), "utf8"));
        const [, command, packageId] = args[0].split(" ");
        if (packageId !== "TizenShlfU") asked.push(command);
        return install(...args);
      };
    }
  });
  try {
    const { failures } = (await s.call("GET", "/state")).body;
    assert.deepEqual(failures, {
      "demo-app": { kind: "install", reason: "user", code: "CUT_OFF" }
    });
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    assert.deepEqual(during, ['"demo-app"', '"demo-app"']);
    assert.equal(readFileSync(note(s.dataDir), "utf8"), "null");
    assert.equal(existsSync(absent(s.dataDir)), false);
    // (the TV keeps the cut install's empty files until an uninstall)
    assert.deepEqual(asked, ["vd_appinstall", "vd_appuninstall", "vd_appinstall"]);
    assert.equal(
      s.store.state().apps.find((app) => app.entryId === "demo-app").status,
      "installed"
    );
  } finally {
    s.store.stop();
  }
});

test("installing another app does not forget the one that was cut off", async () => {
  const s = await running({
    prepare: (dataDir) => writeFileSync(path.join(dataDir, "installing.json"), '"other-app"')
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    assert.equal(s.store.state().apps[0].status, "installed");
    assert.equal(readFileSync(path.join(s.dataDir, "installing.json"), "utf8"), '"other-app"');
  } finally {
    s.store.stop();
  }
});

test("a cut after the TV finished the install says nothing", async () => {
  const packageId = core.packageIdFor("demo-app");
  const record = { entryId: "demo-app", packageId, version: "1.0.0", counter: 1, policy: "ask" };
  const s = await running({
    prepare: (dataDir, _dir, tv) => {
      tv.installed.set(packageId + ".App", { version: "1.0.1" });
      const apps = { "demo-app": { ...record, status: "installing" } };
      writeFileSync(path.join(dataDir, "apps.json"), JSON.stringify({ apps }));
      writeFileSync(path.join(dataDir, "installing.json"), '"demo-app"');
    }
  });
  try {
    assert.deepEqual((await s.call("GET", "/state")).body.failures, {});
    assert.equal(readFileSync(path.join(s.dataDir, "installing.json"), "utf8"), "null");
  } finally {
    s.store.stop();
  }
});

// What an earlier store leaves on disk when the TV goes off in the middle of an update.
const cutUpdate = (nextVersion) => (dataDir) => {
  const record = {
    ...installed("demo-app", "1.0.0"),
    status: "installing",
    counter: 4,
    policy: "manual",
    sha256: "a".repeat(64),
    previous: { version: "0.9.0", counter: 3, sha256: "b".repeat(64), expires: "2026-12-08" },
    next: { version: nextVersion, counter: 5 }
  };
  writeFileSync(path.join(dataDir, "apps.json"), JSON.stringify({ apps: { "demo-app": record } }));
};
const ALWAYS_QUIET = { quietStart: "00:00", quietEnd: "23:59" };
const CUT_OFF = { "demo-app": { kind: "install", reason: "user", code: "CUT_OFF" } };

test("an update that was cut off and took the app is told, and Install brings the app back", async () => {
  const s = await running({ prepare: cutUpdate("0.9.5") });
  const demo = async () =>
    (await s.call("GET", "/state")).body.apps.find((app) => app.entryId === "demo-app");
  try {
    assert.deepEqual((await s.call("GET", "/state")).body.failures, CUT_OFF);
    assert.equal(await demo(), undefined);
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/settings", ALWAYS_QUIET);
    await s.store.scheduler.tick(NOW);
    assert.equal(await demo(), undefined, "the person decides about an update that was cut off");
    // My apps still has it
    const lost = async () => (await s.call("GET", "/state")).body.lost.map((app) => app.entryId);
    assert.deepEqual(await lost(), ["demo-app"]);

    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    const back = await demo();
    assert.deepEqual([back.status, back.version, back.counter], ["installed", "1.0.0", 5]);
    assert.equal(back.policy, "manual", "the person's rule for the app is kept");
    assert.deepEqual(await lost(), []);
    assert.equal(back.previous, undefined);
    const packageId = core.packageIdFor("demo-app");
    assert.deepEqual(
      s.tv.commands
        .map((command) => command.split(" "))
        .filter((words) => words[2] === packageId)
        .map((words) => words[1]),
      ["vd_appinstall"],
      "nothing of an app that was on the TV before is uninstalled"
    );
    assert.deepEqual((await s.call("GET", "/state")).body.failures, {});
  } finally {
    s.store.stop();
  }
});

test("an app that a cut update took can be let go", async () => {
  const s = await running({ prepare: cutUpdate("0.9.5") });
  try {
    assert.equal((await s.call("POST", "/remove", { entryId: "demo-app" })).status, 200);
    await s.idle();
    const { lost, failures } = (await s.call("GET", "/state")).body;
    assert.deepEqual([lost, failures], [[], {}]);
  } finally {
    s.store.stop();
  }
});

// The power went while the TV replaced the app's files: Tizen 3.0 still lists the app at its old
// version, and its folder is empty.
for (const [what, nextVersion] of [
  ["an update", "1.1.0"],
  ["a repack", "1.0.0"]
]) {
  test(`an app that ${what} left on the TV without its files is put back at the next start`, async () => {
    const first = await running();
    await first.call("POST", "/catalog/refresh");
    await first.call("POST", "/install", { entryId: "demo-app" });
    await first.idle();
    first.store.stop();
    const appId = core.packageIdFor("demo-app") + ".App";
    const s = await running({
      checkMs: 20,
      prepare: (dataDir, _dir, tv) => {
        cpSync(first.dataDir, dataDir, { recursive: true });
        const file = path.join(dataDir, "apps.json");
        const kept = JSON.parse(readFileSync(file, "utf8"));
        Object.assign(kept.apps["demo-app"], {
          status: "installing",
          policy: "manual",
          next: { version: nextVersion, counter: 2 }
        });
        writeFileSync(file, JSON.stringify(kept));
        tv.installed.set(appId, { version: core.widgetVersionFor(1) });
      }
    });
    const demo = () => s.store.state().apps.find((app) => app.entryId === "demo-app");
    try {
      await s.until(() => demo().counter === 2 && demo().status === "installed");
      await s.idle();
      const { version, policy } = demo();
      assert.deepEqual([version, policy, s.store.state().failures], ["1.0.0", "manual", {}]);
      assert.equal(
        s.tv.commands.filter((command) => command.includes(core.packageIdFor("demo-app"))).length,
        1,
        "installed over the app once, which keeps its data, and not again"
      );
      assert.ok(!(await s.call("GET", "/health")).body.some((row) => row.id === "tampered"));
    } finally {
      s.store.stop();
    }
  });
}

test("the store's own update waits until its page tells that it is on the screen", async () => {
  const s = await running({ entries: { tizenshelf: {} } });
  const downloads = async (view) => {
    const { url } = s.store.catalog.entry("tizenshelf").artifact;
    s.site.requests.length = 0;
    if (view) await s.call("POST", "/showing", view);
    await s.store.scheduler.tick(NOW);
    return s.site.requests.filter((asked) => asked === url).length;
  };
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/settings", ALWAYS_QUIET);
    await s.call("POST", "/policy", { entryId: "tizenshelf", policy: "auto" });
    assert.equal(await downloads(), 0, "no page");
    assert.equal(await downloads({ page: "other" }), 0, "the page is behind something else");
    assert.equal(await downloads({ page: "home" }), 1);
  } finally {
    s.store.stop();
  }
});

test("an app that a cut repack took comes back in the quiet hours, whatever its policy", async () => {
  const s = await running({ prepare: cutUpdate("1.0.0") });
  try {
    assert.deepEqual(s.store.state().failures, CUT_OFF);
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/settings", ALWAYS_QUIET);
    await s.store.scheduler.tick(NOW);
    const { apps, failures } = s.store.state();
    const demo = apps.find((app) => app.entryId === "demo-app");
    assert.deepEqual([demo.status, demo.policy, failures], ["installed", "manual", {}]);
  } finally {
    s.store.stop();
  }
});

test("a repack that the TV refuses and that takes the app is told", async () => {
  const s = await running();
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    s.tv.installed.clear();
    s.tv.failNext = "INSTALL_FAILED";
    await s.store.queue.enqueue({ kind: "update", entryId: "demo-app", reason: "repack" });
    assert.deepEqual(s.store.state().failures, CUT_OFF);
  } finally {
    s.store.stop();
  }
});

test("every kind of install is on disk while it runs, and a cut one is told once the TV answers", async () => {
  const seen = [];
  let answers = false;
  const s = await running({
    checkMs: 20,
    prepare: (dataDir, _dir, tv) => {
      cutUpdate("0.9.5")(dataDir);
      const ask = tv.appInfo;
      tv.appInfo = async (appId) => {
        if (!answers) throw new Error("the TV is busy");
        return ask(appId);
      };
      const send = tv.sdb.packageCommand;
      tv.sdb.packageCommand = (command, options) => {
        if (command.includes(core.packageIdFor("demo-app")))
          seen.push(readFileSync(path.join(dataDir, "installing.json"), "utf8"));
        return send(command, options);
      };
    }
  });
  try {
    assert.deepEqual(s.store.state().failures, {});
    answers = true;
    await s.until(() => s.store.state().failures["demo-app"]);
    await s.call("POST", "/catalog/refresh");
    for (const [route, commands] of [
      ["/install", 1],
      ["/update", 1],
      ["/undo", 1]
    ]) {
      seen.length = 0;
      await s.call("POST", route, { entryId: "demo-app" });
      await s.idle();
      assert.deepEqual(seen, Array(commands).fill('"demo-app"'), route);
    }
    assert.equal(readFileSync(path.join(s.dataDir, "installing.json"), "utf8"), "null");
  } finally {
    s.store.stop();
  }
});

test("the timed look at the TV's apps stands back while a job runs", async () => {
  const appId = core.packageIdFor("demo-app") + ".App";
  const s = await running({ checkMs: 20 });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    // The TV does not name the app while it installs over it, then refuses the update.
    s.deps.sdb.packageCommand = async () => {
      const there = s.tv.installed.get(appId);
      s.tv.installed.delete(appId);
      await new Promise((resolve) => setTimeout(resolve, 100));
      s.tv.installed.set(appId, there);
      return { ok: false, code: "INSTALL_FAILED", line: "refused", output: "", accepted: true };
    };
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    const demo = s.store.state().apps.find((app) => app.entryId === "demo-app");
    assert.deepEqual([demo?.status, demo?.version], ["installed", "1.0.0"]);
  } finally {
    s.store.stop();
  }
});

test("a computer sends apps only with the TV's yes, from its own address", async () => {
  const s = await running();
  try {
    const { url } = (await s.call("GET", "/state")).body.phone;
    const plain = async (route, init) => {
      const reply = await fetch(new URL(route, url), init);
      return [reply.status, (await reply.json()).code];
    };
    const ask = { method: "POST", body: '{"name":"x"}' };
    const hello = async () => (await fetch(new URL("/computer", url))).json();
    assert.deepEqual(await hello(), { v: 1, testing: false, open: false });
    assert.deepEqual(await plain("/computer", ask), [403, "TESTING_OFF"]);
    await s.call("POST", "/settings", { testing: true });
    assert.deepEqual(await plain("/computer", ask), [403, "COMPUTER_CLOSED"]);
    assert.deepEqual(await plain("/computer/dev", ask), [401, "NOT_PAIRED"]);
    const page = { headers: { Origin: "http://192.0.2.1" } };
    assert.equal((await fetch(new URL("/computer", url), page)).status, 404);

    const send = await computer(s);
    const other = await send("POST", "/dev", devBody({ devUrl: "http://192.0.2.9:4567" }));
    assert.deepEqual([other.status, other.body.code], [400, "DEV_URL_OTHER"]);
    assert.deepEqual(other.body.args, { address: "127.0.0.1" });
    const near = await send("POST", "/dev", devBody({ devUrl: "http://127.0.0.1.example.com:80" }));
    assert.equal(near.body.code, "DEV_URL_OTHER");
    assert.equal((await send("GET", "/job?id=demo-app")).status, 400);
    assert.equal((await send("GET", "/job?id=dev-none")).body.state, "gone");
    assert.equal((await send("GET", "/nothing")).status, 404);

    // its lines are text for the page, cut and cleaned
    const lines = [{ level: "<b>", text: "a\u202e\n" + "x".repeat(900) }];
    assert.equal((await send("POST", "/log", { id: "dev-demo", lines })).status, 200);
    const { log } = (await s.call("GET", "/testing")).body;
    assert.deepEqual([log[0].app, log[0].level, log[0].text.length], ["dev-demo", "log", 500]);

    await s.call("POST", "/testing/forget");
    assert.equal((await send("GET", "/job?id=dev-none")).status, 401);
  } finally {
    s.store.stop();
  }
});

test("a computer's widget runs under a name of its own", async () => {
  const s = await running();
  try {
    await s.call("POST", "/catalog/refresh");
    const send = await computer(s);
    const { data } = storeRelease("9.9.9");
    const sent = await send("POST", "/widget", data);
    assert.deepEqual(sent.body, { id: "dev-wgt-tizenshelf" });
    await s.idle();
    assert.equal((await send("GET", "/job?id=dev-wgt-tizenshelf")).body.state, "done");
    const app = (await s.call("GET", "/state")).body.apps.find((item) => item.dev);
    assert.match(app.packageId, /^TsDev[A-Z2-7]{5}$/);
    assert.ok(s.launched.includes(app.packageId + ".App"), "it opens by itself");
    assert.equal((await send("POST", "/widget", Buffer.from("no zip"))).status, 400);
    // a failure reaches the computer
    s.tv.failNext = "INSTALL_REFUSED_AUTHOR";
    await send("POST", "/widget", data);
    await s.idle();
    assert.deepEqual((await send("GET", "/job?id=dev-wgt-tizenshelf")).body, {
      state: "failed",
      code: "INSTALL_REFUSED_AUTHOR"
    });
  } finally {
    s.store.stop();
  }
});

test("an entry from a computer shows, is tried under its own name and goes", async () => {
  const sent = moduleArtifact("sent-app");
  const url = "https://registry.npmjs.org/sent-app/-/a.tgz";
  const entry = { ...sent.entry, artifact: { ...sent.entry.artifact, url } };
  const s = await running({ serve: { [url]: sent.data } });
  try {
    await s.call("POST", "/catalog/refresh");
    const send = await computer(s);
    const bad = await send("POST", "/preview", { entry: { ...entry, hosts: "x" } });
    assert.deepEqual([bad.status, bad.body.code], [400, "PREVIEW_INVALID"]);
    const id = "try_pc-sent-app";
    assert.deepEqual((await send("POST", "/preview", { entry })).body, { id });
    let state = (await s.call("GET", "/state")).body;
    assert.deepEqual(
      state.previews.map((item) => item.id),
      [id]
    );
    assert.ok(!state.catalog.entries.some((item) => item.id === id));
    assert.equal((await s.call("POST", "/install", { entryId: id })).status, 200);
    await s.idle();
    state = (await s.call("GET", "/state")).body;
    const app = state.apps.find((item) => item.entryId === id);
    assert.deepEqual([app.status, app.dev, app.policy], ["installed", true, "manual"]);
    assert.match(app.packageId, /^TsTry/);
    // off: nothing to try, and what is on the TV can still go
    await s.call("POST", "/settings", { testing: false });
    assert.deepEqual((await s.call("GET", "/state")).body.previews, []);
    assert.equal((await s.call("POST", "/update", { entryId: id })).status, 400);
    assert.equal((await s.call("POST", "/remove", { entryId: id })).status, 200);
    await s.idle();
    assert.ok(!(await s.call("GET", "/state")).body.apps.some((item) => item.entryId === id));
  } finally {
    s.store.stop();
  }
});

// The store's own release as the catalog lists it: a widget of package TizenShelf.
function storeRelease(version) {
  const config = core.configXml.buildConfigXml({
    packageId: "TizenShelf",
    appName: "TizenShelf",
    version,
    widgetId: "https://tizenshelf.github.io/tizenshelf",
    contentSrc: "index.html",
    icon: "icon.png",
    privileges: ["http://tizen.org/privilege/internet"],
    accessOrigins: ["*"],
    allowNavigation: []
  });
  const data = core.zip.writeZip([
    { name: "config.xml", data: Buffer.from(config) },
    { name: "index.html", data: Buffer.from("<html></html>") },
    { name: "icon.png", data: Buffer.from([1, 2, 3]) }
  ]);
  const url = "https://example.invalid/tizenshelf-" + version + ".wgt";
  return {
    url,
    data,
    fields: {
      kind: "wgt",
      source: {
        type: "github-release",
        repo: "tizenshelf/tizenshelf",
        ownerId: 1,
        tag: "v" + version,
        asset: "tizenshelf.wgt"
      },
      artifact: { url, sha256: core.hash.sha256Hex(data), size: data.length }
    }
  };
}

const installed = (entryId, version) => ({
  entryId,
  packageId: core.packageIdFor(entryId),
  version,
  counter: 1,
  status: "installed",
  policy: "auto",
  installedAt: NOW.toISOString()
});

test("a store that cannot read its own signature or config.xml takes no certificate and keeps no record of itself", async () => {
  for (const change of [
    (dir) => {
      rmSync(path.join(dir, "author-signature.xml"));
      rmSync(path.join(dir, "config.xml"));
    },
    (dir) => writeFileSync(path.join(dir, "author-signature.xml"), "<Signature/>")
  ]) {
    const copy = path.join(tempDir("os-ctl-widget-"), "widget");
    cpSync(widgetDir, copy, { recursive: true });
    change(copy);
    const s = await running({
      widgetDir: copy,
      identity: false,
      prepare: (_data, dir) => plantHandoff(path.join(dir, "sdk_tools")),
      handoffDeps: { get: async () => sealedIdentity(), post: async () => undefined }
    });
    try {
      await s.until(() =>
        s.logs.some(([event, detail]) => event === "handoff" && detail.code === "IDENTITY_NOT_OURS")
      );
      assert.equal(s.store.identity.status().present, false);
      const row = (await s.call("GET", "/health")).body.find((item) => item.id === "handoff");
      assert.equal(row.ok, false);
    } finally {
      s.store.stop();
    }
  }
  const copy = path.join(tempDir("os-ctl-widget-"), "widget");
  cpSync(widgetDir, copy, { recursive: true });
  rmSync(path.join(copy, "config.xml"));
  const s = await running({ widgetDir: copy });
  try {
    const apps = (await s.call("GET", "/state")).body.apps;
    assert.equal(
      apps.some((app) => app.entryId === "tizenshelf"),
      false
    );
  } finally {
    s.store.stop();
  }
});

test("a store older than one this TV already ran is a health fault, and its update is offered again", async () => {
  const s = await running({
    prepare: (dataDir) => {
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({
          apps: {
            tizenshelf: {
              entryId: "tizenshelf",
              packageId: "TizenShelf",
              version: "v99.0.0",
              widget: "99.0.0",
              counter: 0,
              status: "installed",
              policy: "ask",
              installedAt: "2026-11-01T00:00:00.000Z"
            }
          }
        })
      );
    }
  });
  try {
    const row = (await s.call("GET", "/health")).body.find((item) => item.id === "downgrade");
    assert.equal(row.ok, false);
    assert.equal(row.args.expected, "99.0.0");
    const own = (await s.call("GET", "/state")).body.apps.find(
      (app) => app.entryId === "tizenshelf"
    );
    // The newest widget stays the mark; the version is what runs, so v99 is an update again.
    assert.equal(own.widget, "99.0.0");
    assert.notEqual(own.version, "v99.0.0");
    const { offeredUpdate } = require("../build/service/scheduler.js");
    const v99 = { id: "tizenshelf", source: { type: "npm", version: "99.0.0" } };
    assert.equal(offeredUpdate(own, { entry: () => v99, refuses: () => null }), v99);
  } finally {
    s.store.stop();
  }
});

test("the store updates itself through its helper, not held back by its own running page", async () => {
  const release = storeRelease("0.0.2");
  const s = await running({
    entries: { tizenshelf: release.fields },
    serve: { [release.url]: release.data },
    prepare: (dataDir, _dir, tv) => {
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { "demo-app": installed("demo-app", "0.9.0") } })
      );
      tv.installed.set(core.packageIdFor("demo-app") + ".App", {
        version: core.widgetVersionFor(1)
      });
      // The store's own page is open while it updates.
      tv.running.add("TizenShelf.App");
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.store.identity.status().present);
    const offered = (await s.call("GET", "/state")).body.apps;
    assert.deepEqual(offered.map((app) => [app.entryId, app.updateVersion]).sort(), [
      ["demo-app", "1.0.0"],
      ["tizenshelf", "v0.0.2"]
    ]);
    assert.equal((await s.call("POST", "/update", { entryId: "demo-app" })).status, 200);
    assert.equal((await s.call("POST", "/update", { entryId: "tizenshelf" })).status, 200);
    await s.idle();
    const installs = s.tv.commands.filter((command) => / vd_appinstall /.test(command));
    // The helper went in after the start, ahead of the update: the update only starts it.
    assert.deepEqual(installs.map((command) => command.split(" ")[2]).sort(), [
      "TizenShlfU",
      core.packageIdFor("demo-app")
    ]);
    assert.ok(s.tv.commands.some((command) => command.includes("was_execute TizenShlfU.App")));
  } finally {
    s.store.stop();
  }
});

test("no job starts while the updater has the store's update, for an hour at most", async () => {
  const release = storeRelease("0.0.2");
  let clock = NOW.getTime();
  const s = await running({
    now: () => new Date(clock),
    entries: { tizenshelf: release.fields },
    serve: { [release.url]: release.data }
  });
  const demo = () => s.store.state().queue.find((job) => job.entryId === "demo-app");
  const handOver = async () => {
    await s.call("POST", "/update", { entryId: "tizenshelf" });
    await s.until(() => s.store.queue.list().length === 0);
  };
  const waits = async (route) => {
    await s.call("POST", route, { entryId: "demo-app" });
    // longer than the time between two looks for the updater's answer
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(demo().state, "queued");
  };
  const answer = (ok) => {
    const { planId, version } = JSON.parse(
      readFileSync(path.join(s.dataDir, "self-update-pending.json"), "utf8")
    );
    const code = ok ? null : "INSTALL_FAILED";
    writeFileSync(s.deps.resultFile, JSON.stringify({ planId, version, ok, code }));
  };
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.store.identity.status().present);
    await handOver();
    // the update is in place: this service is about to end, and starts nothing
    answer(true);
    await waits("/install");
    answer(false);
    await s.until(() => !demo());
    await handOver();
    await waits("/update");
    clock += 60 * 60 * 1000;
    await s.until(() => !demo());
    assert.equal(s.store.state().apps.find((app) => app.entryId === "demo-app").counter, 2);
  } finally {
    s.store.stop();
  }
});

test("the store and the app never both ask about a version; an urgent one that fails does not loop", async () => {
  const id = core.packageIdFor("demo-app");
  let today = NOW;
  const s = await running({
    now: () => today,
    listing: { urgent: { version: "1.0.0", reason: "Fixes a hole." } },
    prepare: (dataDir, _dir, tv) => {
      const apps = { "demo-app": installed("demo-app", "0.9.0") };
      apps["demo-app"].policy = "ask";
      writeFileSync(path.join(dataDir, "apps.json"), JSON.stringify({ apps }));
      tv.installed.set(id + ".App", { version: core.widgetVersionFor(1) });
    },
    sdb: {
      packageCommand: async () => ({ ok: false, code: "INSTALL_FAILED", line: "no", output: "" }),
      sdbShell: async () => appList("TizenShelf.App")
    }
  });
  const demo = async () =>
    (await s.call("GET", "/state")).body.apps.find((app) => app.entryId === "demo-app");
  const notice = () => JSON.parse(readFileSync(s.deps.noticeFile, "utf8")).apps[id];
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.store.identity.status().present);
    assert.deepEqual((await demo()).ask, { why: "Fixes a hole." });
    assert.equal(notice().notified, false);
    assert.equal((await s.call("POST", "/asked", { entryId: "demo-app" })).status, 200);
    assert.deepEqual(notice(), { version: "1.0.0", notified: true });
    assert.deepEqual((await demo()).ask, { why: "Fixes a hole." });
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    const after = await demo();
    assert.deepEqual([after.version, after.updateVersion, after.ask], ["0.9.0", "1.0.0", null]);
    today = new Date(NOW.getTime() + 23 * 3600000);
    assert.equal((await demo()).ask, null);
    today = new Date(NOW.getTime() + 25 * 3600000);
    assert.deepEqual((await demo()).ask, { why: "Fixes a hole." });
  } finally {
    s.store.stop();
  }
});

test("a look for the handoff is not started twice, nor after the stop; with a certificate it looks once, and again when a pointer is written", async () => {
  const s = await running({ identity: false });
  const looks = () => s.logs.filter(([event]) => event === "handoff").length;
  try {
    // The first look is still waiting for the installer's pointer.
    s.store.checkHandoff();
    assert.equal(looks(), 0);
  } finally {
    s.store.stop();
  }
  await s.until(() => looks() === 1);
  s.store.checkHandoff();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(looks(), 1, "nothing looks after the stop");
  const done = await running({
    handoffDeps: { windowMs: 0 },
    prepare: (_data, dir) => mkdirSync(path.join(dir, "sdk_tools"), { recursive: true })
  });
  try {
    await done.until(() => done.store.identity.status().present);
    const handoffs = () => done.logs.filter(([event]) => event === "handoff");
    const before = handoffs().length;
    // A renewal may lie there: one look, which finds nothing and ends at once.
    done.store.checkHandoff();
    await done.until(() => handoffs().length === before + 1);
    assert.equal(handoffs()[before][1].state, "none");
    // The installer leaves a pointer while the store runs: the store looks without being started again.
    writeFileSync(path.join(done.deps.stageDir, "tizenshelf-handoff.json"), "{}");
    await done.until(() => handoffs().length === before + 2);
    assert.equal(handoffs()[before + 1][1].code, "HANDOFF_BAD_DESCRIPTOR");
  } finally {
    done.store.stop();
  }
});

function png(side) {
  const data = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.write("IHDR", 12, "ascii");
  data.writeUInt32BE(side, 16);
  data.writeUInt32BE(side, 20);
  return data;
}

test("a new icon reaches the page with a second catalog event, and is served to the page and the phone", async () => {
  const icon = png(256);
  const sha = core.hash.sha256Hex(icon);
  const url = "https://example.invalid/icon.png";
  const demo = moduleArtifact("demo-app", "1.0.0").entry;
  const s = await running({
    entries: {
      "demo-app": {
        kind: demo.kind,
        source: demo.source,
        artifact: demo.artifact,
        icon: { url, sha256: sha, size: icon.length }
      }
    },
    serve: { [url]: icon }
  });
  try {
    const events = [];
    const stream = http.get(
      { host: "127.0.0.1", port: s.store.api.port, path: "/events?token=" + s.token() },
      (response) => response.on("data", (chunk) => events.push(String(chunk)))
    );
    await new Promise((resolve) => stream.on("response", resolve));
    await s.call("POST", "/catalog/refresh");
    await s.until(() => events.join("").split("event: catalog").length >= 3);
    stream.destroy();
    const served = await new Promise((resolve) =>
      http.get({ host: "127.0.0.1", port: s.store.api.port, path: "/icon/" + sha }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve(Buffer.concat(chunks)));
      })
    );
    assert.ok(served.equals(icon));
    const cookie = await pairPhone(s);
    const { url: phoneUrl } = (await s.call("GET", "/state")).body.phone;
    const reply = await fetch(phoneUrl + "icon/" + sha, {
      headers: { Cookie: cookie, Host: new URL(phoneUrl).host }
    });
    assert.equal(reply.status, 200);
    assert.ok(Buffer.from(await reply.arrayBuffer()).equals(icon));
  } finally {
    s.store.stop();
  }
});

test("a phone reads what the TV shows, types into its Search, and is forgotten from the TV", async () => {
  const s = await running({ tvName: async () => "Samsung QN90C" });
  try {
    await s.call("POST", "/catalog/refresh");
    const cookie = await pairPhone(s);
    const { url } = (await s.call("GET", "/state")).body.phone;
    const tv = async () =>
      (await (await fetch(url + "state", { headers: { Cookie: cookie } })).json()).tv;
    const show = async (view) => (await s.call("POST", "/showing", view)).status;
    assert.equal(await show({ page: "app", app: "demo-app" }), 200);
    const name = "Samsung QN90C";
    assert.deepEqual(await tv(), { page: "app", app: "demo-app", letters: "", name });
    // an app to try is not in the phone's list: the phone does not hear its name
    assert.equal(await show({ page: "app", app: "try_12" }), 200);
    assert.deepEqual(await tv(), { page: "app", app: "", letters: "", name });
    assert.equal(await show({ page: "netflix" }), 400);
    assert.equal(await show({ page: "app", app: "<b>" }), 400);
    assert.equal(await show({ page: "search", letters: "t\nw" }), 200);
    assert.equal((await tv()).letters, "t w");
    const heard = new Promise((resolve) => {
      const request = http.get(
        { host: "127.0.0.1", port: s.store.api.port, path: "/events?token=" + s.token() },
        (response) =>
          response.on("data", (chunk) => {
            if (!String(chunk).includes("event: phone")) return;
            request.destroy();
            resolve(String(chunk));
          })
      );
      request.on("error", () => {});
      request.on("response", () => {
        void fetch(url + "search", {
          method: "POST",
          headers: { Cookie: cookie },
          body: JSON.stringify({ text: "twitch" })
        });
      });
    });
    assert.match(await heard, /event: phone\ndata: \{"search":"twitch"\}/);
    assert.equal((await s.call("POST", "/phones/forget")).status, 200);
    assert.notEqual((await s.call("GET", "/state")).body.phone.url, url);
    assert.equal((await fetch(url + "state", { headers: { Cookie: cookie } })).status, 404);
  } finally {
    s.store.stop();
  }
});

test("the phone page stays open while an install from a phone runs, and closes after it", async () => {
  const s = await running({ phoneIdleMs: 300 });
  let go;
  const held = new Promise((resolve) => (go = resolve));
  try {
    await s.call("POST", "/catalog/refresh");
    void s.store.queue.enqueue({ kind: "install", entryId: "demo-app", reason: "phone" });
    const list = s.store.queue.list;
    s.store.queue.list = () => [{ entryId: "demo-app", reason: "phone", state: "running" }];
    void held.then(() => (s.store.queue.list = list));
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert.notEqual(s.store.state().phone, null);
    go();
    await s.idle();
    await s.until(async () => s.store.state().phone === null);
  } finally {
    s.store.stop();
  }
});

test("before any catalog the phone sees none, and a page stream that ends at the stop leaves nothing armed", async () => {
  const s = await running();
  const cookie = await pairPhone(s);
  const { url } = (await s.call("GET", "/state")).body.phone;
  const view = await (
    await fetch(url + "state", { headers: { Cookie: cookie, Host: new URL(url).host } })
  ).json();
  assert.equal(view.catalog, null);
  const ended = new Promise((resolve) => {
    const request = http.get(
      { host: "127.0.0.1", port: s.store.api.port, path: "/events?token=" + s.token() },
      (response) => {
        response.resume();
        response.on("end", resolve);
        s.store.stop();
      }
    );
    request.on("error", resolve);
  });
  await ended;
  assert.equal(s.store.state().phone, null, "the phone page closed with the store");
});

test("an app found changed outside the store stays flagged in health while the TV refuses to put it back", async () => {
  const tv = fakeTv();
  let installs = 0;
  const s = await running({
    checkMs: 20,
    sdb: {
      packageCommand: async (command, options) => {
        // (the updater helper the store installs after its start is not counted)
        if (/vd_appinstall (?!TizenShlfU)/.test(command) && (installs += 1) > 1) {
          return { ok: false, code: "INSTALL_FAILED", line: "no", output: "", accepted: false };
        }
        return tv.sdb.packageCommand(command, options);
      },
      sdbShell: tv.sdbShell
    },
    tizen: {
      runningApps: async () => [],
      appInfo: tv.appInfo,
      authorCert: tv.authorCert,
      freeSpace: async () => 500 * 1024 * 1024,
      localNow: () => new Date(NOW),
      launch: async () => {}
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    tv.installed.set(core.packageIdFor("demo-app") + ".App", { version: "0.0.1" });
    await s.until(async () =>
      (await s.call("GET", "/health")).body.some(
        (row) => row.id === "tampered" && row.args.apps !== ""
      )
    );
    // The store's records cannot be written: the log says so and the service goes on.
    chmodSync(s.dataDir, 0o555);
    tv.installed.delete(core.packageIdFor("demo-app") + ".App");
    try {
      await s.until(() => s.logs.some(([event]) => event === "apps-save-failed"));
    } finally {
      chmodSync(s.dataDir, 0o755);
    }
  } finally {
    s.store.stop();
  }
});

test("the port of another program with no token of ours, or one that cannot be used at all, starts nothing", async () => {
  const squatter = http.createServer((request, response) => response.end("{}"));
  await new Promise((resolve) => squatter.listen(0, "127.0.0.1", resolve));
  const dir = tempDir("os-ctl-squat-");
  const dataDir = path.join(dir, "data");
  // The problem note cannot be written where a folder is in the way.
  mkdirSync(path.join(dataDir, "port-problem.json"), { recursive: true });
  const logs = [];
  const deps = {
    dataDir,
    widgetDir,
    fetch: async () => null,
    tizen: {
      runningApps: async () => [],
      appInfo: async () => null,
      freeSpace: async () => 0
    },
    sdb: { packageCommand: async () => ({ ok: true }), sdbShell: async () => "" },
    runtime: () => runtime,
    stageDir: path.join(dir, "stage"),
    now: () => NOW,
    log: (event, detail) => logs.push([event, detail]),
    port: squatter.address().port,
    tickMs: 0,
    refreshMs: 0
  };
  const realSetTimeout = globalThis.setTimeout;
  const retries = [];
  globalThis.setTimeout = (fn, ms, ...rest) =>
    ms === 30000
      ? (retries.push(fn), realSetTimeout(() => {}, 0))
      : realSetTimeout(fn, ms, ...rest);
  try {
    assert.equal(await startStore(deps), null);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    squatter.close();
  }
  assert.ok(logs.some(([event]) => event === "port-held-by-other"));
  assert.equal(retries.length, 1, "it tries again in thirty seconds");
  assert.equal(await startStore({ ...deps, port: 70000 }), null);
  assert.ok(
    logs.some(([event, detail]) => event === "api-not-started" && detail === "ERR_SOCKET_BAD_PORT")
  );
});

test("without a port the store takes its own, and reports another program on it", async () => {
  const { API_PORT } = require("../build/service/api.js");
  const squatter = http.createServer((request, response) => response.end("{}"));
  const held = await new Promise((resolve) => {
    squatter.once("error", () => resolve(false));
    squatter.listen(API_PORT, "127.0.0.1", () => resolve(true));
  });
  const dir = tempDir("os-ctl-own-");
  const dataDir = path.join(dir, "data");
  mkdirSync(dataDir);
  const logs = [];
  try {
    const store = await startStore({
      dataDir,
      widgetDir,
      fetch: async () => null,
      tizen: {
        runningApps: async () => [],
        appInfo: async () => null,
        freeSpace: async () => 0
      },
      sdb: { packageCommand: async () => ({ ok: true }), sdbShell: async () => "" },
      runtime: () => runtime,
      stageDir: path.join(dir, "stage"),
      now: () => NOW,
      log: (event) => logs.push(event),
      tickMs: 0,
      refreshMs: 0,
      portRetryMs: 0
    });
    // The port is held, by this test or by something else on this machine.
    assert.equal(store, null);
    assert.ok(logs.includes("api-not-started"));
  } finally {
    if (held) squatter.close();
  }
});

test("the store's own record follows its widget: from its update's result, the catalog, or the widget itself", async () => {
  const release = storeRelease("0.0.1");
  const s = await running({
    entries: { tizenshelf: release.fields },
    serve: { [release.url]: release.data }
  });
  const { deps } = s;
  await s.call("POST", "/catalog/refresh");
  s.store.stop();
  const restart = async (record, files = {}) => {
    const appsFile = path.join(deps.dataDir, "apps.json");
    const apps = JSON.parse(readFileSync(appsFile, "utf8"));
    apps.apps.tizenshelf = { ...apps.apps.tizenshelf, ...record };
    writeFileSync(appsFile, JSON.stringify(apps));
    for (const [name, value] of Object.entries(files)) writeFileSync(name, JSON.stringify(value));
    const store = await startStore(deps);
    const own = store.state().apps.find((app) => app.entryId === "tizenshelf");
    store.stop();
    return own;
  };
  // An earlier widget: the catalog's name for this version.
  let own = await restart({ widget: "0.0.0", version: "0.0.0" });
  assert.deepEqual([own.widget, own.version], ["0.0.1", "v0.0.1"]);
  // The result of its own update names it.
  own = await restart(
    { widget: "0.0.0" },
    {
      [deps.resultFile]: { planId: "1-ab", version: "0.0.1", ok: true, code: null },
      [path.join(deps.dataDir, "self-update-pending.json")]: {
        planId: "1-ab",
        version: "0.0.1",
        entryVersion: "v0.0.1-result"
      }
    }
  );
  assert.equal(own.version, "v0.0.1-result");
  // Neither knows it: the widget's own version.
  rmSync(path.join(deps.dataDir, "catalog"), { recursive: true });
  own = await restart({ widget: "0.0.0" });
  assert.equal(own.version, "0.0.1");
});

test("by default the store refreshes the catalog at once, ticks and writes the notice file, and waits before using sdb", async () => {
  const shells = [];
  const s = await running({
    refreshMs: undefined,
    tickMs: undefined,
    startDelayMs: undefined,
    checkMs: undefined,
    sdb: {
      packageCommand: fakeTv().sdb.packageCommand,
      sdbShell: async (c) => (shells.push(c), "")
    }
  });
  try {
    await s.until(() => s.store.catalog.current() !== null);
    const notice = () => JSON.parse(readFileSync(s.deps.noticeFile, "utf8"));
    await s.until(() => notice().checkedAt > 0);
    assert.deepEqual(notice(), {
      apps: {},
      checkedAt: s.deps.now().getTime(),
      language: "auto"
    });
    // (only the one question that the page's first state needs)
    assert.deepEqual(shells, ["0 vd_applist"], "sdb waits three seconds after the start");
  } finally {
    s.store.stop();
  }
  // Offline at the start, then a mirror that answers with an error code at the next refresh.
  let tries = 0;
  const offline = await running({
    refreshMs: 20,
    fetch: async () =>
      Promise.reject(
        (tries += 1) === 1
          ? new Error("offline")
          : Object.assign(new Error("bad gateway"), { code: "FETCH_FAILED" })
      )
  });
  try {
    const failures = () =>
      offline.logs.filter(([event]) => event === "catalog-refresh-failed").map(([, why]) => why);
    await offline.until(() => failures().includes("FETCH_FAILED"));
    assert.equal(failures()[0], "Error: offline");
  } finally {
    offline.store.stop();
  }
});

test("installs the TV cannot be asked about are left for the next check, which says so too", async () => {
  const s = await running({
    checkMs: 20,
    prepare: (dataDir) =>
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({
          apps: {
            "demo-app": {
              ...installed("demo-app", ""),
              counter: 0,
              status: "installing",
              next: { version: "1.0.0", counter: 1 }
            }
          }
        })
      ),
    tizen: {
      runningApps: async () => [],
      appInfo: async () => Promise.reject(new Error("tizen is busy")),
      freeSpace: async () => 0,
      localNow: () => new Date(NOW),
      launch: async () => {}
    }
  });
  try {
    await s.until(() => s.logs.filter(([event]) => event === "reconcile-failed").length >= 2);
    assert.equal(
      s.store.state().apps.find((app) => app.entryId === "demo-app").status,
      "installing"
    );
  } finally {
    s.store.stop();
  }
});

test("kept packages are dropped by the daily purge once they expire", async () => {
  let clock = NOW.getTime();
  const realSetInterval = globalThis.setInterval;
  const daily = [];
  globalThis.setInterval = (fn, ms, ...rest) =>
    ms === 24 * 60 * 60 * 1000
      ? (daily.push(fn), realSetInterval(() => {}, 1e9))
      : realSetInterval(fn, ms, ...rest);
  let s;
  try {
    s = await running({
      now: () => new Date(clock),
      prepare: (dataDir) =>
        writeFileSync(
          path.join(dataDir, "apps.json"),
          JSON.stringify({
            apps: {
              "demo-app": {
                ...installed("demo-app", "1.1.0"),
                previous: {
                  version: "1.0.0",
                  counter: 1,
                  sha256: "a".repeat(64),
                  expires: new Date(clock + 60 * 60 * 1000).toISOString()
                }
              }
            }
          })
        )
    });
  } finally {
    globalThis.setInterval = realSetInterval;
  }
  try {
    const previous = () => s.store.state().apps.find((app) => app.entryId === "demo-app").previous;
    assert.notEqual(previous(), undefined);
    clock += 2 * 60 * 60 * 1000;
    daily.forEach((fn) => fn());
    assert.equal(previous(), undefined);
  } finally {
    s.store.stop();
  }
});

test("an installed version the catalog withdrew is named in the state and the health check", async () => {
  const s = await running({
    listing: { revoked: { versions: ["0.9.0"], reason: "Sends the TV's contacts away" } },
    prepare: (dataDir, _dir, tv) => {
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { "demo-app": installed("demo-app", "0.9.0") } })
      );
      tv.installed.set(core.packageIdFor("demo-app") + ".App", {
        version: core.widgetVersionFor(1)
      });
    }
  });
  try {
    const before = (await s.call("GET", "/state")).body.apps;
    assert.equal(before.find((app) => app.entryId === "demo-app").withdrawn, null);
    await s.call("POST", "/catalog/refresh");
    const apps = (await s.call("GET", "/state")).body.apps;
    assert.equal(
      apps.find((app) => app.entryId === "demo-app").withdrawn,
      "Sends the TV's contacts away"
    );
    assert.equal(apps.find((app) => app.entryId === "tizenshelf").withdrawn, null);
    const row = (await s.call("GET", "/health")).body.find((item) => item.id === "withdrawn");
    assert.equal(row.ok, false);
    assert.match(row.args.apps, / 0\.9\.0$/);
  } finally {
    s.store.stop();
  }
});

test("a start that fails after it took the port frees it, so the next start can run", async () => {
  // A port nobody holds: found by listening on any and closing it again.
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  // The token cannot be written (a folder in its place, as a full disk fails a write).
  const failing = await running({
    port,
    prepare: (dataDir) => mkdirSync(path.join(dataDir, "token"))
  }).then(
    () => null,
    (error) => error
  );
  assert.ok(failing, "the start fails");
  // Before, the failed start's API kept the port and every later start saw a twin and gave up.
  const s = await running({ port });
  try {
    assert.equal(s.store.api.port, port);
    assert.equal((await s.call("GET", "/state")).status, 200);
  } finally {
    s.store.stop();
  }
});

test("a store whose icons folder cannot be made still starts", async () => {
  const s = await running({
    prepare: (dataDir) => writeFileSync(path.join(dataDir, "icons"), "not a folder")
  });
  try {
    assert.equal((await s.call("GET", "/state")).status, 200);
  } finally {
    s.store.stop();
  }
});

test("a refresh that failed at start is tried again soon, not six hours later", async () => {
  // No network yet (or a TV that has no time yet): every fetch fails until it comes.
  let online = false;
  const tries = [];
  const serve = new Proxy(
    {},
    {
      get: (_target, url) => {
        if (typeof url === "string" && url.endsWith("timestamp.json")) tries.push(online);
        if (!online) throw Object.assign(new Error("offline"), { code: "FETCH_FAILED" });
        return undefined;
      }
    }
  );
  const s = await running({ serve, refreshMs: 60 * 60 * 1000, refreshRetryMs: [30, 60] });
  try {
    await s.until(() => tries.length >= 2);
    assert.equal((await s.call("GET", "/state")).body.catalog, null);
    online = true;
    await s.until(async () => (await s.call("GET", "/state")).body.catalog !== null);
    assert.equal((await s.call("GET", "/state")).body.catalog.stale, false);
  } finally {
    s.store.stop();
  }
});

test("a store whose saved catalog cannot be refreshed keeps trying, and stops once it can", async () => {
  let online = true;
  let rounds = 0;
  const serve = new Proxy(
    {},
    {
      get: (_target, url) => {
        if (typeof url === "string" && url.endsWith("timestamp.json") && !online) rounds += 1;
        if (!online) throw Object.assign(new Error("offline"), { code: "FETCH_FAILED" });
        return undefined;
      }
    }
  );
  const s = await running({ serve, refreshMs: 200, refreshRetryMs: [10] });
  try {
    await s.until(async () => (await s.call("GET", "/state")).body.catalog !== null);
    online = false;
    // The refresh gives the last good copy, stale: it is tried again long before the next interval.
    await s.until(() => rounds >= 6);
    assert.equal((await s.call("GET", "/state")).body.catalog.stale, true);
    online = true;
    await s.until(async () => (await s.call("GET", "/state")).body.catalog.stale === false);
  } finally {
    s.store.stop();
  }
});

test("a refresh that fails after the store stopped is not tried again", async () => {
  let fail;
  const pending = new Promise((_resolve, reject) => (fail = reject));
  let asked = 0;
  const serve = new Proxy(
    {},
    {
      get: (_target, url) => {
        if (typeof url !== "string" || !url.endsWith("timestamp.json")) return undefined;
        asked += 1;
        return pending;
      }
    }
  );
  const s = await running({ serve, refreshMs: 60 * 60 * 1000, refreshRetryMs: [5] });
  await s.until(() => asked >= 1);
  s.store.stop();
  const before = asked;
  fail(Object.assign(new Error("offline"), { code: "FETCH_FAILED" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(asked, before);
});

test("a failed update of the store is named in the health check, and its helper app stays", async () => {
  const planId = String(NOW.getTime()) + "-ab12";
  const s = await running({
    prepare: (dataDir, dir, tv) => {
      writeFileSync(
        path.join(dataDir, "self-update-pending.json"),
        JSON.stringify({ planId, version: "0.0.2", entryVersion: "v0.0.2" })
      );
      writeFileSync(
        path.join(dir, "result.json"),
        JSON.stringify({ planId, version: "0.0.2", ok: false, code: "SDB_TIMEOUT" })
      );
      tv.installed.set("TizenShlfU.App", { version: "1.0.1" });
    }
  });
  try {
    await s.until(() =>
      s.tv.commands.some((command) => / vd_appinstall TizenShlfU /.test(command))
    );
    assert.ok(!s.tv.commands.includes("0 vd_appuninstall TizenShlfU"));
    const row = (await s.call("GET", "/health")).body.find((item) => item.id === "self-update");
    assert.equal(row.ok, false);
    assert.deepEqual(row.args, { version: "0.0.2", why: "SDB_TIMEOUT" });
  } finally {
    s.store.stop();
  }
});

test("a rolled-back store version is kept in the store's record", async () => {
  const planId = String(NOW.getTime()) + "-ab12";
  let appsFile;
  const s = await running({
    prepare: (dataDir, dir) => {
      appsFile = path.join(dataDir, "apps.json");
      const own = {
        entryId: "tizenshelf",
        packageId: "TizenShelf",
        version: "v0.0.1",
        widget: "0.0.1",
        counter: 0,
        status: "installed",
        policy: "auto"
      };
      writeFileSync(appsFile, JSON.stringify({ apps: { tizenshelf: own } }));
      writeFileSync(
        path.join(dataDir, "self-update-pending.json"),
        JSON.stringify({ planId, version: "0.0.2", entryVersion: "v0.0.2" })
      );
      writeFileSync(
        path.join(dir, "result.json"),
        JSON.stringify({ planId, version: "0.0.2", ok: false, code: "UPDATE_ROLLED_BACK" })
      );
    }
  });
  try {
    const own = JSON.parse(readFileSync(appsFile, "utf8")).apps.tizenshelf;
    assert.equal(own.rolledBack, "v0.0.2");
    assert.deepEqual(s.store.state().failures, {
      tizenshelf: { kind: "update", reason: "user", code: "UPDATE_ROLLED_BACK" }
    });
  } finally {
    s.store.stop();
  }
});

test("a store update without a code is named too, and a helper the TV refuses after a start is only logged", async () => {
  const planId = String(NOW.getTime()) + "-ab12";
  const s = await running({
    prepare: (dataDir, dir, tv) => {
      writeFileSync(
        path.join(dataDir, "self-update-pending.json"),
        JSON.stringify({ planId, version: "0.0.2", entryVersion: "v0.0.2" })
      );
      writeFileSync(
        path.join(dir, "result.json"),
        JSON.stringify({ planId, version: "0.0.2", ok: false })
      );
      const real = tv.sdb.packageCommand;
      tv.sdb.packageCommand = async (command, options) =>
        / vd_appinstall TizenShlfU /.test(command)
          ? { ok: false, code: "INSTALL_FAILED", line: "no", output: "", accepted: false }
          : real(command, options);
    }
  });
  try {
    const row = (await s.call("GET", "/health")).body.find((item) => item.id === "self-update");
    assert.equal(row.args.why, "INSTALL_FAILED");
    await s.until(() => s.logs.some(([event]) => event === "self-update-prepare-failed"));
  } finally {
    s.store.stop();
  }
});

test("a package a cut-short install left in the staging folder is deleted at start", async () => {
  let left;
  const s = await running({
    prepare: (_dataDir, dir) => {
      mkdirSync(path.join(dir, "sdk_tools"));
      left = path.join(dir, "sdk_tools", "b".repeat(32) + ".wgt");
      writeFileSync(left, "a package the TV never got");
      const old = new Date(NOW.getTime() - 2 * 3600 * 1000);
      utimesSync(left, old, old);
    }
  });
  try {
    assert.equal(existsSync(left), false);
  } finally {
    s.store.stop();
  }
});

test("a page opened a while after the last download makes the long-running service download again", async () => {
  let clock = new Date(NOW);
  const tries = [];
  const serve = new Proxy(
    {},
    {
      get: (_target, url) => {
        if (typeof url === "string" && url.endsWith("timestamp.json")) tries.push(clock);
        return undefined;
      }
    }
  );
  const s = await running({ serve, refreshMs: 6 * 60 * 60 * 1000, now: () => clock });
  const open = async () => {
    const request = http.get({
      host: "127.0.0.1",
      port: s.store.api.port,
      path: "/events?token=" + s.token()
    });
    request.on("error", () => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    request.destroy();
  };
  try {
    await s.until(async () => (await s.call("GET", "/state")).body.catalog !== null);
    const first = tries.length;
    await open();
    assert.equal(tries.length, first, "a page opened right after a download asks for nothing");
    clock = new Date(NOW.getTime() + 20 * 60 * 1000);
    await open();
    await s.until(() => tries.length > first);
  } finally {
    s.store.stop();
  }
});

// A TV where the store was removed and installed again: the app is there, the record is not.
const FOUND = core.packageIdFor("demo-app");
const onTv =
  (version, name = "StremioK") =>
  (_dataDir, _dir, tv) => {
    tv.installed.set(FOUND + "." + name, { version });
  };
const demoOf = (s) => s.store.state().apps.find((app) => app.entryId === "demo-app");

test("an app the store installed before it was reinstalled is in My apps again, and opens, updates and is removed", async () => {
  const s = await running({
    prepare: (...args) => {
      onTv(core.widgetVersionFor(7), "App")(...args);
      // A development app and the store's own entry are no apps to find.
      args[2].installed.set("TsDevAAAAA.App", { version: "1.0.1" });
      args[2].installed.set(core.packageIdFor("tizenshelf") + ".App", { version: "1.0.1" });
    },
    entries: { tizenshelf: {} }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.deepEqual(
      s.store.state().apps.map((app) => app.entryId),
      ["tizenshelf", "demo-app"]
    );
    const found = demoOf(s);
    // Nobody knows the version, so no update is claimed; the counter is the TV's.
    assert.deepEqual(
      [found.version, found.counter, found.status, found.updateVersion, found.policy],
      ["", 7, "installed", null, "ask"]
    );
    assert.equal((await s.call("POST", "/open", { entryId: "demo-app" })).status, 200);
    assert.deepEqual(s.launched, [FOUND + ".App"]);
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    assert.equal(s.tv.installed.get(FOUND + ".App").version, core.widgetVersionFor(8));
    assert.deepEqual([demoOf(s).version, demoOf(s).updateVersion], ["1.0.0", null]);
    // Removed by the person: it stays removed.
    await s.call("POST", "/remove", { entryId: "demo-app" });
    await s.idle();
    await s.call("POST", "/catalog/refresh");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(demoOf(s), undefined);
  } finally {
    s.store.stop();
  }
});

test("a found app has the version that was packed into it, when that is a version", async () => {
  const cases = [
    ["1.0.0", "1.0.0", null],
    ["v1.0.0", "v1.0.0", null],
    ["0.9.0", "0.9.0", "1.0.0"],
    ["9".repeat(65), "", null],
    ["1.0.0 <b>", "", null]
  ];
  for (const [packed, version, update] of cases) {
    const s = await running({
      prepare: (_dataDir, _dir, tv) => {
        tv.installed.set(FOUND + ".App", { version: "1.0.7", packed });
      }
    });
    try {
      await s.call("POST", "/catalog/refresh");
      await s.until(() => demoOf(s));
      assert.deepEqual([demoOf(s).version, demoOf(s).updateVersion], [version, update], packed);
    } finally {
      s.store.stop();
    }
  }
});

test("a tried app is found again: the listed one waits for its approved version, any other opens and goes", async () => {
  const other = "TsTryAAAAA";
  const s = await running({
    prepare: (_dataDir, _dir, tv) => {
      tv.installed.set(FOUND + ".App", { version: core.widgetVersionFor(2, true) });
      tv.installed.set(other + ".App", {
        version: core.widgetVersionFor(3, true),
        name: "Tried ".repeat(20)
      });
      // a tried app that nobody lists yet, and one that the store did not make
      tv.installed.set("TsBCDEFGHI.App", { version: core.widgetVersionFor(1, true) });
      tv.installed.set("TsBCDEFGHJ.App", { version: "2.4.0" });
    }
  });
  const app = (packageId) => s.store.state().apps.find((one) => one.packageId === packageId);
  try {
    // before the first catalog nobody knows that one of them is listed
    await s.until(() => app(FOUND) && app(other) && app("TsBCDEFGHI"));
    assert.equal(app("TsBCDEFGHJ"), undefined);
    assert.deepEqual([app(FOUND).entryId, app(FOUND).dev], ["try_tv-" + FOUND.toLowerCase(), true]);
    assert.deepEqual([app(other).name.length, app("TsBCDEFGHI").name], [60, "TsBCDEFGHI"]);
    await s.call("POST", "/settings", { defaultPolicy: "auto" });
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.deepEqual(
      [demoOf(s).packageId, demoOf(s).dev, demoOf(s).policy, demoOf(s).updateVersion],
      [FOUND, undefined, "ask", "1.0.0"]
    );
    assert.equal(s.store.state().apps.filter((one) => one.packageId === FOUND).length, 1);
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    assert.equal(s.tv.installed.get(FOUND + ".App").version, core.widgetVersionFor(3));

    const { entryId } = app(other);
    assert.equal((await s.call("POST", "/open", { entryId })).status, 200);
    assert.deepEqual(s.launched, [other + ".App"]);
    await s.call("POST", "/remove", { entryId });
    await s.idle();
    assert.equal(s.tv.installed.has(other + ".App"), false);
    assert.equal(app(other), undefined);
  } finally {
    s.store.stop();
  }
});

test("an app found by its own name after the package id is opened by it; its services are not it", async () => {
  const s = await running({
    prepare: (...args) => {
      onTv("1.0.1", "Svc")(...args);
      onTv("1.0.1", "Svc2")(...args);
      onTv("1.0.1", "TsNotice")(...args);
      onTv("1.0.1", "TsNotice2")(...args);
      onTv("1.0.1")(...args);
    },
    badge: "community"
  });
  try {
    await s.call("POST", "/settings", { defaultPolicy: "auto" });
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.equal(demoOf(s).appId, FOUND + ".StremioK");
    assert.equal(demoOf(s).policy, "ask");
  } finally {
    s.store.stop();
  }
});

test("an update the TV refuses for its certificate says so, and the found app stays as it was", async () => {
  const s = await running({ prepare: onTv("1.0.3", "App") });
  try {
    await s.call("POST", "/settings", { defaultPolicy: "auto" });
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.equal(demoOf(s).policy, "auto");
    s.tv.failNext = "INSTALL_REFUSED_AUTHOR";
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    assert.equal(s.store.state().failures["demo-app"].code, "INSTALL_REFUSED_AUTHOR");
    assert.deepEqual(
      [demoOf(s).version, demoOf(s).counter, demoOf(s).status, demoOf(s).otherKey],
      ["", 3, "installed", true]
    );
  } finally {
    s.store.stop();
  }
});

// The same, and the store that comes back has a new key: the TV refuses its updates of the app.
const otherKey = (_dataDir, _dir, tv) => {
  onTv("1.0.7", "App")(_dataDir, _dir, tv);
  tv.certs.set(FOUND + ".App", testIdentity().distributor.chain[0]);
};
const packageCommands = (s) => s.tv.commands.map((command) => command.split(" ")[1]);

test("an update across keys waits for the person's yes", async () => {
  const s = await running({ prepare: otherKey });
  const steps = [];
  s.store.queue.onChange((event) => steps.push(event.step));
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.equal(demoOf(s).otherKey, true);
    s.tv.commands.length = 0;
    await s.call("POST", "/update", { entryId: "demo-app" });
    await s.idle();
    assert.equal(s.store.state().failures["demo-app"].code, "INSTALL_REFUSED_AUTHOR");
    assert.deepEqual([packageCommands(s), steps], [[], ["queued", "failed"]]);
    assert.equal(demoOf(s).status, "installed");

    await s.call("POST", "/policy", { entryId: "demo-app", policy: "manual" });
    await s.call("POST", "/update", { entryId: "demo-app", replace: true });
    await s.idle();
    assert.deepEqual(
      packageCommands(s),
      ["vd_appinstall", "vd_appuninstall", "vd_appinstall"],
      "the TV is asked to take it over the old copy first"
    );
    assert.ok(steps.indexOf("remove") > steps.indexOf("sign"), "removed once the new one is ready");
    assert.deepEqual(
      [demoOf(s).version, demoOf(s).otherKey, demoOf(s).policy],
      ["1.0.0", undefined, "manual"]
    );
  } finally {
    s.store.stop();
  }
});

test("a copy that another key put over the store's is put back by the person alone", async () => {
  const s = await running({ checkMs: 20 });
  let repairs = 0;
  try {
    await s.call("POST", "/catalog/refresh");
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    s.store.queue.onChange((event) => (repairs += event.step === "failed" ? 1 : 0));
    otherKey(null, null, s.tv);
    s.tv.installed.set(FOUND + ".App", { version: "0.0.1" });
    await s.until(() => demoOf(s).otherKey);
    await s.idle();
    const looks = () => s.logs.filter(([event]) => event === "tampered").length;
    const before = looks();
    await s.until(() => looks() > before + 3);
    await s.idle();
    assert.equal(repairs, 1);
  } finally {
    s.store.stop();
  }
});

test("Open beside a waiting update: the app does not ask about that update again", async () => {
  const s = await running({
    prepare: (dataDir, _dir, tv) => {
      const apps = { "demo-app": installed("demo-app", "0.9.0") };
      apps["demo-app"].policy = "ask";
      writeFileSync(path.join(dataDir, "apps.json"), JSON.stringify({ apps }));
      tv.installed.set(FOUND + ".App", { version: core.widgetVersionFor(1) });
    }
  });
  const notice = () => JSON.parse(readFileSync(s.deps.noticeFile, "utf8")).apps[FOUND];
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => notice());
    assert.equal(notice().notified, false);
    assert.equal((await s.call("POST", "/open", { entryId: "demo-app" })).status, 200);
    assert.deepEqual(notice(), { version: "1.0.0", notified: true });
    assert.equal(demoOf(s).updateVersion, "1.0.0", "the store still offers it");
  } finally {
    s.store.stop();
  }
});

test("an install finds the TV's own copy before it downloads", async () => {
  const s = await running();
  try {
    await s.call("POST", "/catalog/refresh");
    otherKey(null, null, s.tv);
    s.tv.commands.length = 0;
    await s.call("POST", "/install", { entryId: "demo-app" });
    await s.idle();
    assert.deepEqual(packageCommands(s), []);
    assert.equal(s.store.state().failures["demo-app"].code, "INSTALL_REFUSED_AUTHOR");
    assert.equal(demoOf(s).otherKey, true);
  } finally {
    s.store.stop();
  }
});

test("a yes removes nothing when the key is the store's own", async () => {
  const s = await running({ prepare: onTv("1.0.7", "App") });
  s.tv.certs.set(FOUND + ".App", testIdentity().author.chain[0]);
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.equal(demoOf(s).otherKey, undefined);
    s.tv.commands.length = 0;
    await s.call("POST", "/update", { entryId: "demo-app", replace: true });
    await s.idle();
    assert.deepEqual(packageCommands(s), ["vd_appinstall"]);
  } finally {
    s.store.stop();
  }
});

test("a package with a version the store never gives is not taken for its own", async () => {
  const s = await running({ prepare: onTv("2.0.0", "App") });
  try {
    await s.call("POST", "/catalog/refresh");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(demoOf(s), undefined);
  } finally {
    s.store.stop();
  }
});

test("an app removed while the TV listed its apps is not found, and a TV that cannot list them is only logged", async () => {
  let list = async () => appList(FOUND + ".App");
  const s = await running();
  s.deps.sdb.sdbShell = () => list();
  try {
    await s.call("POST", "/catalog/refresh");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(demoOf(s), undefined);
    list = () => Promise.reject(new Error("no list"));
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.logs.some(([event]) => event === "find-apps-failed"));
  } finally {
    s.store.stop();
  }
});

test("a start with a saved catalog finds the apps on the TV without a refresh", async () => {
  const s = await running();
  await s.call("POST", "/catalog/refresh");
  s.store.stop();
  onTv("1.0.2", "App")(null, null, s.tv);
  const again = await startStore(s.deps);
  try {
    await s.until(() => again.state().apps.some((app) => app.entryId === "demo-app"));
  } finally {
    again.stop();
  }
});

// Right after an install from a phone or a computer the TV refuses the store's own connection.
test("a TV that takes the store only later is asked for its apps again", async () => {
  const refuse = () =>
    Promise.reject(Object.assign(new Error("refused"), { code: "SDB_UNREACHABLE" }));
  let answer = refuse;
  const s = await running({ prepare: otherKey, sdb: { sdbShell: (command) => answer(command) } });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.logs.some(([event]) => event === "find-apps-failed"));
    assert.equal(demoOf(s), undefined);
    answer = s.tv.sdbShell;
    await s.until(async () => (await s.call("GET", "/tv")) && demoOf(s));
    assert.equal(demoOf(s).otherKey, true);
  } finally {
    s.store.stop();
  }
});

test("a TV that was too slow to list its apps is asked again at the next comparison", async () => {
  const slow = () => Promise.reject(Object.assign(new Error("slow"), { code: "SDB_TIMEOUT" }));
  let answer = slow;
  const s = await running({
    prepare: onTv("1.0.7", "App"),
    sdb: { sdbShell: (command) => answer(command) },
    checkMs: 10
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.logs.some(([event]) => event === "find-apps-failed"));
    assert.equal(demoOf(s), undefined);
    answer = s.tv.sdbShell;
    await s.until(() => demoOf(s));
  } finally {
    s.store.stop();
  }
});

test("first run is done where an earlier store version ran, even without a settings file", async () => {
  const { readWidgetVersion } = require("../build/service/jobs.js");
  const ownRecord = (widget) => (dataDir) =>
    writeFileSync(
      path.join(dataDir, "apps.json"),
      JSON.stringify({
        apps: {
          tizenshelf: { entryId: "tizenshelf", packageId: "TizenShelf", version: widget, widget }
        }
      })
    );
  for (const [what, prepare, done] of [
    ["a fresh install", undefined, false],
    ["a fresh install started again", ownRecord(readWidgetVersion(widgetDir)), false],
    ["a store in use, updated", ownRecord("0.8.0"), true]
  ]) {
    const s = await running({ prepare });
    try {
      assert.equal((await s.call("GET", "/state")).body.settings.firstRunDone, done, what);
      assert.equal(existsSync(path.join(s.dataDir, "settings.json")), done, what);
    } finally {
      s.store.stop();
    }
  }
});

// ---- a replacement that does not come to its end ----

/** A store whose replacement of the app stops for good at `stopAt`; resolves with what its disk holds then. */
async function cutReplacement(stopAt) {
  let reached;
  const there = new Promise((resolve) => (reached = resolve));
  const s = await running({
    prepare: (dataDir, dir, tv) => {
      otherKey(dataDir, dir, tv);
      const send = tv.sdb.packageCommand;
      tv.sdb.packageCommand = async (command, options) => {
        if (!command.includes(FOUND)) return send(command, options);
        if (command.includes("vd_appuninstall")) await send(command, options);
        // (the TV refuses it over a copy that another key signed)
        else if (tv.installed.has(FOUND + ".App")) return send(command, options);
        if (!command.includes(stopAt)) return { ok: true, code: null };
        reached();
        return new Promise(() => {});
      };
    }
  });
  await s.call("POST", "/catalog/refresh");
  await s.until(() => demoOf(s));
  await s.call("POST", "/policy", { entryId: "demo-app", policy: "manual" });
  await s.call("POST", "/update", { entryId: "demo-app", replace: true });
  await there;
  assert.equal(s.tv.installed.has(FOUND + ".App"), false, "the old copy is gone");
  const disk = tempDir("os-ctl-cut-");
  cpSync(s.dataDir, disk, { recursive: true });
  s.store.stop();
  return disk;
}

for (const stopAt of ["vd_appuninstall", "vd_appinstall"]) {
  test(`a replacement that the power cut at ${stopAt} is told at the next start, and Install ends it`, async () => {
    const disk = await cutReplacement(stopAt);
    const s = await running({
      prepare: (dataDir) => cpSync(disk, dataDir, { recursive: true })
    });
    try {
      assert.deepEqual(s.store.state().failures, CUT_OFF);
      assert.equal(demoOf(s), undefined, "it is not shown as installed");
      await s.call("POST", "/catalog/refresh");
      assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
      await s.idle();
      assert.deepEqual([demoOf(s).status, demoOf(s).version], ["installed", "1.0.0"]);
      assert.equal(demoOf(s).policy, "manual", "the person's rule for the app is kept");
      assert.ok(s.tv.installed.has(FOUND + ".App"));
      assert.deepEqual(s.store.state().failures, {});
      assert.equal(
        packageCommands(s).includes("vd_appuninstall"),
        stopAt === "vd_appinstall",
        "only what the cut install may have left is uninstalled"
      );
    } finally {
      s.store.stop();
    }
  });
}

test("an app on the tv keeps its name and picture while the catalog does not offer it", async () => {
  const picture = png(256);
  const sha256 = core.hash.sha256Hex(picture);
  const url = "https://example.invalid/shy.png";
  const version = "1.0.0";
  const s = await running({
    entries: {
      "shy-app": {
        name: "Shy",
        icon: { url, sha256, size: picture.length },
        source: { type: "npm", package: "shy-app", version, maintainers: ["a"] },
        // (only the early group has it yet)
        stamp: { approvedBy: "auto", mergedAt: "2026-11-30T06:00:00Z" }
      }
    },
    serve: { [url]: picture },
    prepare: (dataDir, _dir, tv) => {
      const packageId = core.packageIdFor("shy-app");
      tv.installed.set(packageId + ".App", { version: core.widgetVersionFor(3) });
      const record = { ...installed("shy-app", version), packageId, counter: 3 };
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { "shy-app": record } })
      );
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => s.store.state().icons["shy-app"] === sha256);
    const state = s.store.state();
    assert.ok(!state.catalog.entries.some((item) => item.id === "shy-app"), "it is not offered");
    assert.equal(state.apps.find((app) => app.entryId === "shy-app").name, "Shy");
  } finally {
    s.store.stop();
  }
});

test("an app that the catalog has no more opens and is removed in the store", async () => {
  const s = await running({
    prepare: (dataDir, _dir, tv) => {
      const packageId = core.packageIdFor("gone-app");
      tv.installed.set(packageId + ".App", { version: core.widgetVersionFor(3) });
      const record = { ...installed("gone-app", "1.0.0"), packageId, counter: 3 };
      writeFileSync(
        path.join(dataDir, "apps.json"),
        JSON.stringify({ apps: { "gone-app": record } })
      );
    }
  });
  const gone = () => s.store.state().apps.find((app) => app.entryId === "gone-app");
  try {
    await s.call("POST", "/catalog/refresh");
    assert.deepEqual([gone().unlisted, gone().updateVersion], [true, null]);
    assert.equal((await s.call("POST", "/open", { entryId: "gone-app" })).status, 200);
    assert.deepEqual(s.launched, [core.packageIdFor("gone-app") + ".App"]);
    assert.equal((await s.call("POST", "/remove", { entryId: "gone-app" })).status, 200);
    await s.idle();
    assert.equal(gone(), undefined);
    assert.equal(s.tv.installed.has(core.packageIdFor("gone-app") + ".App"), false);
  } finally {
    s.store.stop();
  }
});

test("with Developer mode off the apps still open, and a removal that fails keeps the app", async () => {
  const closed = () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_UNREACHABLE" }));
  let off = false;
  const s = await running({
    prepare: (_dataDir, _dir, tv) => {
      const { sdbShell } = tv;
      const { packageCommand } = tv.sdb;
      tv.sdbShell = (...args) => (off ? closed() : sdbShell(...args));
      tv.sdb.packageCommand = (...args) => (off ? closed() : packageCommand(...args));
    }
  });
  await s.call("POST", "/catalog/refresh");
  await s.call("POST", "/install", { entryId: "demo-app" });
  await s.idle();
  s.store.stop();
  off = true;
  const again = await startStore(s.deps);
  const demo = () => again.state().apps.find((app) => app.entryId === "demo-app");
  const ask = async (route) => {
    const token = readFileSync(path.join(s.dataDir, "token"), "utf8");
    const answer = await fetch("http://127.0.0.1:" + again.api.port + route, {
      method: "POST",
      headers: { "X-TizenShelf-Token": token },
      body: JSON.stringify({ entryId: "demo-app" })
    });
    return answer.status;
  };
  try {
    await s.until(() => again.state().tv?.takes === false);
    assert.equal(demo().status, "installed");
    assert.equal(await ask("/open"), 200);
    assert.deepEqual(s.launched, [FOUND + ".App"]);
    assert.equal(await ask("/remove"), 200);
    await s.until(() => again.state().failures["demo-app"]);
    assert.deepEqual(again.state().failures["demo-app"], {
      kind: "remove",
      reason: "user",
      code: "SDB_UNREACHABLE"
    });
    assert.equal(demo().status, "installed");
  } finally {
    again.stop();
  }
});

test("an install after a cut one keeps the data of the app that was there all along", async () => {
  // The TV is too slow to list its apps, so the store does not know that it has this one.
  const slow = async () => {
    throw Object.assign(new Error("slow"), { code: "SDB_TIMEOUT" });
  };
  let reached;
  const there = new Promise((resolve) => (reached = resolve));
  const first = await running({
    prepare: onTv("1.0.7", "App"),
    sdb: {
      sdbShell: slow,
      packageCommand: () => {
        reached();
        return new Promise(() => {});
      }
    }
  });
  await first.call("POST", "/catalog/refresh");
  await first.call("POST", "/install", { entryId: "demo-app" });
  await there;
  // the power goes before the TV has begun
  const s = await running({
    prepare: (dataDir, dir, tv) => {
      cpSync(first.dataDir, dataDir, { recursive: true });
      onTv("1.0.7", "App")(dataDir, dir, tv);
      tv.sdbShell = slow;
    }
  });
  first.store.stop();
  try {
    assert.deepEqual(s.store.state().failures, CUT_OFF);
    await s.call("POST", "/catalog/refresh");
    assert.equal((await s.call("POST", "/install", { entryId: "demo-app" })).status, 200);
    await s.idle();
    assert.equal(demoOf(s).counter, 8, "it counts on from the app that is there");
    assert.deepEqual(
      s.tv.commands.filter((command) => command.includes("vd_appuninstall")),
      ["0 vd_appuninstall TizenShlfU"],
      "the app is uninstalled with its data, and not only the updater, whose install was cut too"
    );
  } finally {
    s.store.stop();
  }
});

test("a certificate that has run out removes no app to replace it", async () => {
  const s = await running({
    prepare: (dataDir, dir, tv) => {
      otherKey(dataDir, dir, tv);
      const file = path.join(dataDir, "identity.json");
      const saved = JSON.parse(readFileSync(file, "utf8"));
      for (const part of [saved.plain.author, saved.plain.distributor]) {
        const leaf = Buffer.from(part.chain[0], "base64").toString("binary");
        const ended = leaf.replace("460101000000Z", "261130000000Z");
        assert.notEqual(ended, leaf);
        part.chain[0] = Buffer.from(ended, "binary").toString("base64");
      }
      writeFileSync(file, JSON.stringify(saved));
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.ok(new Date(s.store.state().certificate.validUntil) < NOW, "the store knows it");
    await s.call("POST", "/update", { entryId: "demo-app", replace: true });
    await s.idle();
    assert.ok(
      s.tv.installed.has(FOUND + ".App"),
      "the app was removed, and nothing took its place"
    );
    assert.equal(s.store.state().failures["demo-app"].code, "INSTALL_REFUSED_CERT");
  } finally {
    s.store.stop();
  }
});

test("a replaced app that the TV then refused is still told after the next start", async () => {
  const s = await running({ prepare: otherKey });
  await s.call("POST", "/catalog/refresh");
  await s.until(() => demoOf(s));
  s.store.queue.onChange((event) => {
    if (event.step === "remove") s.tv.failNext = "INSTALL_REFUSED_CERT";
  });
  await s.call("POST", "/update", { entryId: "demo-app", replace: true });
  await s.idle();
  assert.equal(s.store.state().failures["demo-app"].code, "INSTALL_REFUSED_CERT");
  assert.equal(s.tv.installed.has(FOUND + ".App"), false);
  s.store.stop();
  const again = await startStore(s.deps);
  try {
    assert.deepEqual(again.state().failures, CUT_OFF);
  } finally {
    again.stop();
  }
});

// The last byte belongs to the signature: another certificate, on the same key.
const reissued = (der) => {
  const other = Buffer.from(der);
  other[other.length - 1] ^= 1;
  return other;
};

for (const [tizenVersion, asks] of [
  ["3.0", true],
  ["4.0", false]
]) {
  test(`Tizen ${tizenVersion}: after a renewal an app counts as signed by ${asks ? "another" : "the same"} author`, async () => {
    const leaf = testIdentity().author.chain[0];
    const s = await running({
      tizenVersion,
      prepare: (dataDir, dir, tv) => {
        onTv("1.0.7", "App")(dataDir, dir, tv);
        tv.certs.set(FOUND + ".App", leaf);
        const file = path.join(dataDir, "identity.json");
        const saved = JSON.parse(readFileSync(file, "utf8"));
        saved.plain.author.chain[0] = reissued(leaf).toString("base64");
        writeFileSync(file, JSON.stringify(saved));
      }
    });
    try {
      await s.call("POST", "/catalog/refresh");
      await s.until(() => demoOf(s));
      assert.equal(demoOf(s).otherKey === true, asks);
    } finally {
      s.store.stop();
    }
  });
}

test("Tizen 3.0: an app signed with another certificate on the store's key is replaced after a yes", async () => {
  const s = await running({
    tizenVersion: "3.0",
    prepare: (dataDir, dir, tv) => {
      onTv("1.0.7", "App")(dataDir, dir, tv);
      tv.certs.set(FOUND + ".App", reissued(testIdentity().author.chain[0]));
    }
  });
  try {
    await s.call("POST", "/catalog/refresh");
    await s.until(() => demoOf(s));
    assert.equal(demoOf(s).otherKey, true, "the TV refuses each update, and the store asks");
    await s.call("POST", "/update", { entryId: "demo-app", replace: true });
    await s.idle();
    assert.deepEqual([demoOf(s).version, demoOf(s).otherKey], ["1.0.0", undefined]);
  } finally {
    s.store.stop();
  }
});

test("a store that went back a version and forward again offers no update to the version it runs", async () => {
  const release = storeRelease("0.0.1");
  const s = await running({
    entries: { tizenshelf: release.fields },
    serve: { [release.url]: release.data }
  });
  await s.call("POST", "/catalog/refresh");
  s.store.stop();
  const appsFile = path.join(s.dataDir, "apps.json");
  const saved = JSON.parse(readFileSync(appsFile, "utf8"));
  // what an older store that ran in between has written: its own version, the newest widget kept
  saved.apps.tizenshelf = { ...saved.apps.tizenshelf, version: "0.0.0", widget: "0.0.1" };
  writeFileSync(appsFile, JSON.stringify(saved));
  const again = await startStore(s.deps);
  try {
    const own = again.state().apps.find((app) => app.entryId === "tizenshelf");
    assert.equal(own.updateVersion, null, "it offers the version that runs");
  } finally {
    again.stop();
  }
});

test("the name that a release of the store was installed by stays at each start", async () => {
  const s = await running();
  s.store.stop();
  const appsFile = path.join(s.dataDir, "apps.json");
  const saved = JSON.parse(readFileSync(appsFile, "utf8"));
  saved.apps.tizenshelf.version = "v0.1.0-beta.1";
  writeFileSync(appsFile, JSON.stringify(saved));
  const again = await startStore(s.deps);
  try {
    const own = again.state().apps.find((app) => app.entryId === "tizenshelf");
    assert.equal(own.version, "v0.1.0-beta.1");
  } finally {
    again.stop();
  }
});
