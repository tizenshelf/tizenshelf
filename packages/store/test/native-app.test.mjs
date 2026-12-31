// A native app (.tpk) through the store: installed as its author made it, under its own name.
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { elf, makeTpk } from "../../core/test/tpk-helper.mjs";
import {
  appList,
  fakeCatalog,
  installerDeps,
  moduleArtifact,
  nativeArtifact,
  NOW
} from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { createAppsStore } = require("../build/service/apps.js");
const { createAppFinder } = require("../build/service/found-apps.js");
const { createInstaller } = require("../build/service/installer.js");
const { createQueue } = require("../build/service/queue.js");
const { offeredUpdate, repackDue } = require("../build/service/scheduler.js");
const { stagedSha256, stageFile, sweepStaged } = require("../build/service/stage.js");
const { createUndo } = require("../build/service/undo.js");
const { strangersEntry } = require("../build/service/waiting-list.js");

const PKG = "org.example.quiz";

function setup(first = nativeArtifact("quiz")) {
  const fixture = installerDeps();
  const { tv, dir } = fixture;
  const catalog = fakeCatalog(first);
  const apps = createAppsStore(path.join(dir, "apps.json"));
  const otherKey = (id) => tv.certs.has(id);
  const finder = createAppFinder({
    shown: () => [...catalog.byId.values()].map((item) => item.entry),
    apps,
    queue: { active: () => false },
    settings: { get: () => ({ defaultPolicy: "auto" }) },
    tizen: { appInfo: tv.appInfo },
    otherKey,
    sdb: { sdbShell: tv.sdbShell },
    now: () => NOW,
    log: () => {},
    emit: () => {}
  });
  const deps = {
    catalog,
    apps,
    ...fixture.deps,
    sleep: async () => {},
    settleTries: 3,
    otherKey,
    find: finder.find
  };
  const installer = createInstaller(deps);
  const undo = createUndo({ ...deps, installer });
  const steps = [];
  const queue = createQueue({
    run: (job, report, cancel) => {
      const told = (event) => {
        if (steps[steps.length - 1] !== event.step) steps.push(event.step);
        report(event);
      };
      return job.kind === "undo" ? undo.run(job, told) : installer.run(job, told, cancel);
    }
  });
  const run = (kind, more = {}) =>
    queue.enqueue({ kind, entryId: "quiz", reason: "user", ...more });
  const record = () => apps.get("quiz");
  return { ...fixture, catalog, apps, finder, installer, run, record, steps };
}

const kinds = {
  ".NET": {},
  ".NET with a library": {
    files: { "lib/libcore.so": elf() },
    listed: { effects: ["machine-code"] }
  },
  C: {
    app: { exec: "quiz", attributes: 'type="capp"' },
    files: { "bin/quiz": elf() },
    listed: { effects: ["machine-code"] }
  },
  "Flutter, with an app id of its own": {
    app: {
      pkg: "Quiz000001",
      appId: "Quiz000001.Game",
      exec: "runner",
      attributes: 'type="c++app"'
    },
    files: { "bin/runner": elf(), "lib/libflutter_engine.so": elf() },
    listed: { effects: ["machine-code"] }
  }
};

for (const [kind, parts] of Object.entries(kinds)) {
  test(`${kind}: installed, updated, undone and removed`, async () => {
    const first = nativeArtifact("quiz", "1.0.0", parts);
    const pkg = first.entry.package;
    const appId = parts.app?.appId ?? pkg;
    const s = setup(first);
    assert.deepEqual(await s.run("install"), { entryId: "quiz", kind: "install", ok: true });
    assert.deepEqual(s.steps, ["download", "verify", "sign", "install"]);
    const staged = s.tv.stagedPaths[0];
    assert.match(staged, /\/[0-9a-f]{32}\.tpk$/);
    assert.deepEqual(s.tv.commands, [`0 vd_appinstall ${pkg} ${staged}`]);
    assert.equal(existsSync(staged), false);
    const { packageId, appId: opened, version, counter, tpk } = s.record();
    assert.deepEqual(
      [packageId, opened, version, counter, tpk],
      [pkg, appId, "v1.0.0", 1, "1.0.0"]
    );
    // The author's files, and nothing of the store's but the two signatures.
    const signed = core.zip.readZip(s.tv.staged[0]);
    assert.deepEqual(
      signed.slice(2).map((entry) => [entry.name, entry.crc32]),
      core.zip.readZip(first.data).map((entry) => [entry.name, entry.crc32])
    );

    s.catalog.publish(nativeArtifact("quiz", "1.1.0", parts));
    assert.equal((await s.run("update")).ok, true);
    assert.deepEqual(
      [s.record().version, s.record().counter, s.record().tpk],
      ["v1.1.0", 2, "1.1.0"]
    );
    assert.equal((await s.run("undo")).ok, true);
    assert.equal(s.tv.installed.get(appId).version, "1.0.0");
    assert.deepEqual(
      [s.record().version, s.record().tpk, s.record().skip],
      ["v1.0.0", "1.0.0", "v1.1.0"]
    );
    assert.deepEqual(await s.installer.findTampered(), []);

    s.tv.commands.length = 0;
    assert.equal((await s.run("remove")).ok, true);
    assert.deepEqual(s.tv.commands, ["0 appuninstall " + pkg]);
    assert.equal(s.record(), null);
    assert.equal(s.tv.installed.size, 0);
  });
}

test("a package that is not what the signed entry says never reaches the TV", async () => {
  const good = nativeArtifact("quiz");
  const refused = async (item, code) => {
    const s = setup(item);
    assert.equal((await s.run("install")).code, code);
    assert.deepEqual(s.tv.commands, []);
    assert.equal(s.record(), null);
    assert.equal(existsSync(s.deps.stageDir) && readdirSync(s.deps.stageDir).length > 0, false);
  };
  // other bytes than the list signed
  await refused({ ...good, data: makeTpk({ pkg: PKG, version: "6.6.6" }) }, "HASH_MISMATCH");
  // the right bytes under an entry that says something else
  const listed = (more) => nativeArtifact("quiz", "1.0.0", { listed: more });
  await refused(listed({ package: "org.example.other" }), "PACK_INVALID");
  await refused(listed({ privileges: [], hosts: [] }), "PACK_INVALID");
  await refused(listed({ minTizen: "6.0" }), "PACK_INVALID");
  const library = { files: { "lib/libcore.so": elf() } };
  await refused(nativeArtifact("quiz", "1.0.0", library), "PACK_INVALID");
  await refused(
    nativeArtifact("quiz", "1.0.0", { app: { privileges: ["internet", "keygrab"] } }),
    "PACK_INVALID"
  );
});

test("an id that another entry has is refused, and so is an update under another id", async () => {
  const s = setup();
  await s.run("install");
  s.catalog.publish({
    ...nativeArtifact("other", "1.0.0", { app: { pkg: PKG } })
  });
  const taken = await s.run("install", { entryId: "other" });
  assert.equal(taken.code, "PACKAGE_NAME_TAKEN");
  s.catalog.publish(nativeArtifact("quiz", "2.0.0", { app: { pkg: "org.example.renamed" } }));
  assert.equal((await s.run("update")).code, "PACKAGE_NAME_TAKEN");
  const widget = moduleArtifact("quiz", "2.0.0");
  s.catalog.publish(widget);
  assert.equal((await s.run("update")).code, "PACKAGE_NAME_TAKEN");
  assert.equal(s.tv.commands.length, 1);
  assert.equal(s.record().version, "v1.0.0");
});

test("a removal that the TV does not answer counts once the app is gone, and not before", async () => {
  const s = setup();
  await s.run("install");
  s.tv.silentRemoval = true;
  assert.equal((await s.run("remove")).ok, true);
  assert.equal(s.record(), null);

  await s.run("install");
  const { packageId } = s.tv.installed.get(PKG);
  s.tv.installed.set(PKG, { version: "1.0.0", packageId: "stays" });
  assert.equal((await s.run("remove")).code, "UNINSTALL_FAILED");
  assert.equal(s.record().status, "installed");
  s.tv.installed.set(PKG, { version: "1.0.0", packageId });
});

test("an install without an answer is settled by the version that the TV reports", async () => {
  const s = setup();
  s.tv.timeoutAfterInstall = true;
  assert.equal((await s.run("install")).ok, true);
  // The same version in another file: nothing tells the two apart, so the old record stays.
  s.catalog.publish({
    ...nativeArtifact("quiz", "1.0.0", {
      listed: { source: { ...nativeArtifact("quiz").entry.source, tag: "v1.0.0-2" } }
    })
  });
  assert.equal((await s.run("update")).code, "INSTALL_UNCONFIRMED");
  assert.deepEqual([s.record().version, s.record().status], ["v1.0.0", "installed"]);
  s.catalog.publish(nativeArtifact("quiz", "1.1.0"));
  assert.equal((await s.run("update")).ok, true);
});

test("a power cut in an install: the next start asks the TV, and puts the kept package back", async () => {
  const s = setup();
  await s.run("install");
  const before = s.record();
  const next = { version: "v1.1.0", counter: 2, tpk: "1.1.0" };
  s.apps.put({ ...before, status: "installing", next });
  await s.installer.reconcile();
  assert.deepEqual([s.record().version, s.record().broken], ["v1.0.0", true]);
  assert.deepEqual(await s.installer.findTampered(), [
    { entryId: "quiz", expected: "1.0.0", found: "1.0.0", broken: true }
  ]);
  assert.equal((await s.run("repair", { reason: "repair" })).ok, true);
  assert.equal(s.record().broken, undefined);

  s.apps.put({ ...before, status: "installing", next });
  s.tv.installed.set(PKG, { version: "1.1.0", packageId: PKG });
  await s.installer.reconcile();
  assert.deepEqual(
    [s.record().version, s.record().tpk, s.record().counter],
    ["v1.1.0", "1.1.0", 2]
  );
});

test("a native app is never packed again for the store's own sake", async () => {
  const s = setup();
  await s.run("install");
  assert.equal(repackDue(s.record(), s.catalog, "new runtime"), null);
});

test("after a new set-up the app is found, and only under its own package", async () => {
  const s = setup();
  s.tv.installed.set("org.example.quiz.more", {
    version: "3.0.0",
    packageId: "org.example.quiz.more"
  });
  await s.finder.find(s.catalog.entry("quiz"));
  assert.equal(s.record(), null);
  s.tv.installed.set(PKG, { version: "1.0.0", packageId: PKG });
  await s.finder.find(s.catalog.entry("quiz"));
  const found = s.record();
  assert.deepEqual(
    [found.appId, found.version, found.tpk, found.otherKey, found.status],
    [PKG, "v1.0.0", "1.0.0", undefined, "installed"]
  );
  assert.equal((await s.run("remove")).ok, true);
  assert.deepEqual([...s.tv.installed.keys()], ["org.example.quiz.more"]);
});

test("an older version that is found gets the catalog's, and an undone one is not offered again", async () => {
  const s = setup(nativeArtifact("quiz", "1.1.0"));
  const offered = () => offeredUpdate(s.record(), s.catalog)?.source.tag;
  s.tv.installed.set(PKG, { version: "1.0.0", packageId: PKG });
  await s.finder.find(s.catalog.entry("quiz"));
  assert.equal(offered(), "v1.1.0");
  assert.equal((await s.run("update")).ok, true);
  assert.equal(offered(), undefined);
  s.catalog.publish(nativeArtifact("quiz", "1.2.0"));
  assert.equal((await s.run("update")).ok, true);
  assert.equal((await s.run("undo")).ok, true);
  await s.finder.find(s.catalog.entry("quiz"));
  assert.deepEqual([s.record().version, offered()], ["v1.1.0", undefined]);
});

test("a manifest that lags behind its release costs one update after a new set-up", async () => {
  const s = setup(
    nativeArtifact("quiz", "1.0.0", {
      listed: { source: { ...nativeArtifact("quiz").entry.source, tag: "v1.0.1" } }
    })
  );
  s.tv.installed.set(PKG, { version: "1.0.0", packageId: PKG });
  await s.finder.find(s.catalog.entry("quiz"));
  assert.equal((await s.run("update")).ok, true);
  assert.equal(s.record().version, "v1.0.1");
  assert.equal(offeredUpdate(s.record(), s.catalog), null);
});

test("an id with a dash is read whole from the TV's list", async () => {
  const s = setup(nativeArtifact("quiz", "1.0.0", { app: { pkg: "org.my-app" } }));
  s.tv.installed.set("org.my-app", { version: "0.9.0", packageId: "org.my-app" });
  assert.match(appList("org.my-app"), /=org\.my-app-------------/);
  await s.finder.find(s.catalog.entry("quiz"));
  assert.deepEqual(
    [s.record().appId, s.record().version, s.record().tpk],
    ["org.my-app", "0.9.0", "0.9.0"]
  );
});

test("a copy from another tool goes only with the person's yes, with its data", async () => {
  const s = setup();
  s.tv.installed.set(PKG, { version: "1.0.0", packageId: PKG });
  s.tv.certs.set(PKG, Buffer.from("another key"));
  assert.equal((await s.run("install")).code, "INSTALL_REFUSED_AUTHOR");
  assert.deepEqual(s.tv.commands, []);
  assert.deepEqual([s.record().otherKey, s.record().version], [true, ""]);
  assert.equal((await s.run("update", { replace: true })).ok, true);
  assert.deepEqual(
    s.tv.commands.map((command) => command.split(" ")[1]),
    ["vd_appinstall", "appuninstall", "vd_appinstall"]
  );
  assert.deepEqual([s.record().otherKey, s.record().version], [undefined, "v1.0.0"]);
});

test("a native app cannot be tried from a pull request or a computer", () => {
  const { entry } = nativeArtifact("quiz");
  const artifact = {
    ...entry.artifact,
    url: "https://github.com/example/quiz/releases/download/v1/quiz.tpk"
  };
  assert.throws(() => strangersEntry({ ...entry, artifact }), /native app cannot be tried/);
});

test("a staged .tpk that a power cut left is swept like a widget", () => {
  const { dir } = installerDeps();
  const left = stageFile(dir + "/stage", Buffer.from("x"), "tpk");
  writeFileSync(dir + "/stage/mine.tpk", "x");
  sweepStaged(dir + "/stage", Date.now() + 10000, 5000);
  assert.deepEqual([existsSync(left), readdirSync(dir + "/stage")], [false, ["mine.tpk"]]);
});

test("a staged file is hashed whole, whatever its size", () => {
  const { dir } = installerDeps();
  for (const size of [0, 1, 256 * 1024, 256 * 1024 + 7]) {
    const data = Buffer.alloc(size, "tpk");
    assert.equal(stagedSha256(stageFile(dir + "/stage", data)), core.hash.sha256Hex(data));
  }
});
