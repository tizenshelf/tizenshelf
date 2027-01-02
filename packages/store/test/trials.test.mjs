import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { appList, fakeCatalog, installerDeps, moduleArtifact } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { createAppsStore } = require("../build/service/apps.js");
const { createAppFinder } = require("../build/service/found-apps.js");
const { createInstaller } = require("../build/service/installer.js");
const { createTrials, fromItsSource, trialEntry } = require("../build/service/trials.js");

const registry = (name, file) => "https://registry.npmjs.org/" + name + "/-/" + file;

/** An app of a pull request: its package is on npm under the app's own name. */
function waiting(id, from = {}, change = {}) {
  const made = moduleArtifact(id, change.version ?? "1.0.0");
  const name = change.package ?? id;
  const entry = {
    ...made.entry,
    source: { ...made.entry.source, package: name },
    artifact: { ...made.entry.artifact, url: change.url ?? registry(name, id + ".tgz") }
  };
  return { data: made.data, entry: trialEntry(entry, { pull: 7, author: "ann", ...from }) };
}

/** A TV with a catalog, an installer and the rule for names; `tries` puts an app up for a try. */
const shelf = (...listed) => shelfOn(undefined, ...listed);

/** The same on a TV that has apps already, of a store without their records. */
function shelfOn(there, ...listed) {
  const made = installerDeps(there ? { tv: there } : {});
  const { tv, dir } = made;
  const apps = createAppsStore(dir + "/apps.json");
  const catalog = fakeCatalog(...listed);
  const shell = { list: tv.sdbShell };
  const trials = createTrials({
    apps,
    catalog,
    installedList: () => shell.list("0 vd_applist"),
    policy: () => "auto"
  });
  const finder = createAppFinder({
    shown: () => [],
    apps,
    queue: { active: () => null },
    tizen: tv,
    otherKey: () => false,
    sdb: { sdbShell: () => shell.list("0 vd_applist") },
    now: () => new Date(0),
    log: () => {},
    emit: () => {}
  });
  const installer = createInstaller({
    ...made.deps,
    apps,
    catalog,
    find: finder.find,
    trialName: trials.nameFor,
    endApp: async (id) => tv.running.delete(id)
  });
  const run = (kind, entryId) => installer.run({ kind, entryId, reason: "user" }, () => {});
  return {
    tv,
    apps,
    catalog,
    trials,
    finder,
    shell,
    run,
    try: (app) => {
      const known = apps.get(app.entry.id);
      catalog.byId.set(app.entry.id, app);
      return run(known ? "update" : "install", app.entry.id);
    }
  };
}
const own = /^TsTry[A-Z2-7]{5}$/;

test("a tried app has the store's name when nothing else has it", async () => {
  const s = shelf();
  assert.equal((await s.try(waiting("new-app"))).ok, true);
  const record = s.apps.get("try_7");
  assert.equal(record.packageId, core.packageIdFor("new-app"));
  assert.deepEqual([record.dev, record.policy, record.name], [true, "manual", "Demo"]);
  assert.equal(s.tv.installed.get(record.packageId + ".App").version, "0.0.1");
  // a new build of the same pull request keeps the name, and is an upgrade
  assert.equal((await s.try(waiting("new-app", {}, { version: "1.1.0" }))).ok, true);
  assert.equal(s.apps.get("try_7").packageId, record.packageId);
  assert.equal(s.tv.installed.get(record.packageId + ".App").version, "0.0.2");
  assert.equal(s.apps.get("try_7").previous, undefined);
});

test("an app with the store's name is never updated with somebody else's file", async () => {
  const s = shelf();
  assert.equal((await s.try(waiting("new-app"))).ok, true);
  const url = "https://github.com/mallory/new-app/releases/download/v2/new-app.tgz";
  const result = await s.try(waiting("new-app", {}, { version: "2.0.0", url }));
  assert.deepEqual([result.ok, result.code], [false, "TRIAL_OTHER_APP"]);
  assert.equal(s.tv.installed.get(core.packageIdFor("new-app") + ".App").version, "0.0.1");
});

test("a tried app never gets the name of an app of the catalog", async () => {
  const listed = moduleArtifact("known-app");
  const s = shelf(listed);
  await s.run("install", "known-app");
  assert.equal((await s.try(waiting("known-app"))).ok, true);
  assert.match(s.apps.get("try_7").packageId, own);
  // the installed one is as it was
  const mine = s.apps.get("known-app");
  assert.equal(s.tv.installed.get(mine.packageId + ".App").version, "1.0.1");
});

test("an id made to have the same package name is told apart", async () => {
  // 40 bits of a hash are the name: two ids can share it, so names are compared and never ids
  const s = shelf();
  s.catalog.names = (name) => name === core.packageIdFor("look-alike");
  await s.try(waiting("look-alike"));
  assert.match(s.apps.get("try_7").packageId, own);
});

test("an app on the TV that the store has no record of keeps its name", async () => {
  const s = shelf();
  const name = core.packageIdFor("new-app");
  s.tv.installed.set(name + ".Main", { version: "1.0.9" });
  await s.try(waiting("new-app"));
  assert.match(s.apps.get("try_7").packageId, own);
  assert.equal(s.tv.installed.get(name + ".Main").version, "1.0.9");
});

test("a TV that does not list its apps gives no store name", async () => {
  for (const list of [async () => "", () => Promise.reject(new Error("closed"))]) {
    const s = shelf();
    s.shell.list = list;
    await s.try(waiting("new-app"));
    assert.match(s.apps.get("try_7").packageId, own);
  }
});

test("a download that is not the source's gives no store name", async () => {
  const bad = [
    registry("other-app", "a.tgz"),
    "https://registry.npmjs.org/new-app/-/../../evil/-/a.tgz",
    "https://registry.npmjs.org/new-app/-/%2e%2e%2fa.tgz",
    "https://registry.npmjs.org.example.com/new-app/-/a.tgz",
    "https://registry.npmjs.org/new-app/-/a.tgz?b",
    "https://registry.npmjs.org/new-app/-/a.tgz#b"
  ];
  for (const url of bad) {
    assert.equal(fromItsSource(waiting("new-app", {}, { url }).entry), false, url);
  }
  const release = (url) =>
    fromItsSource({
      source: { type: "github-release", repo: "Ann/App", ownerId: 1, tag: "v1", asset: "a.wgt" },
      artifact: { url }
    });
  assert.equal(release("https://github.com/ann/app/releases/download/v1/a.wgt"), true);
  assert.equal(release("https://github.com/eve/app/releases/download/v1/a.wgt"), false);
  assert.equal(release("https://github.com/ann/app/releases/download/../../../eve/a.wgt"), false);
  const s = shelf();
  await s.try(waiting("new-app", {}, { url: registry("other-app", "a.tgz") }));
  assert.match(s.apps.get("try_7").packageId, own);
});

test("another pull request or author with the app's name is refused", async () => {
  const s = shelf();
  await s.try(waiting("new-app"));
  const before = s.tv.commands.length;
  assert.equal((await s.try(waiting("new-app", { pull: 8 }))).code, "TRIAL_NAME_TAKEN");
  assert.equal((await s.try(waiting("new-app", { author: "eve" }))).code, "TRIAL_OTHER_APP");
  // the same pull request, now for another app or from another source
  assert.equal((await s.try(waiting("other-app"))).code, "TRIAL_OTHER_APP");
  const moved = waiting("new-app", {}, { package: "eves-app" });
  assert.equal((await s.try(moved)).code, "TRIAL_OTHER_APP");
  assert.equal(s.tv.commands.length, before, "the TV was asked for nothing");
  assert.equal(s.apps.get("try_7").trial.author, "ann");
});

test("the name is decided again right before the install", async () => {
  const s = shelf();
  const app = waiting("new-app");
  let asked = 0;
  s.shell.list = async () => {
    asked += 1;
    // while the package was made, the app came to the TV another way
    return asked < 3 ? appList() : appList(core.packageIdFor("new-app") + ".App");
  };
  assert.equal((await s.try(app)).code, "TRIAL_NAME_TAKEN");
  assert.equal(asked, 3, "for an app from before, for the name, and again");
  assert.deepEqual(s.tv.commands, []);
  assert.equal(s.apps.get("try_7"), null);
});

test("a package that says another name than the store gave is refused", async () => {
  const s = shelf();
  const { deps } = installerDeps({ tv: s.tv });
  const installer = createInstaller({ ...deps, apps: s.apps, catalog: s.catalog });
  const config = core.configXml.buildConfigXml({
    packageId: core.packageIdFor("known-app"),
    appName: "x",
    version: "1.0.1",
    widgetId: "https://example.invalid/x",
    contentSrc: "index.html",
    icon: "i.png",
    privileges: [],
    accessOrigins: [],
    allowNavigation: []
  });
  const signed = core.zip.writeZip([{ name: "config.xml", data: Buffer.from(config) }]);
  const input = { entryId: "x", packageId: "TsTryAAAAA", version: "1", counter: 1, signed };
  await assert.rejects(
    installer.installSigned({ ...input, mode: "install" }, () => {}),
    {
      code: "PACKAGE_NAME_TAKEN"
    }
  );
  assert.deepEqual(s.tv.commands, []);
});

test("an app of the catalog waits for the tried app that has its name", async () => {
  const s = shelf();
  await s.try(waiting("new-app"));
  // approved from somebody else's source: neither takes the other's place
  const listed = moduleArtifact("new-app");
  listed.entry.source.package = "eves-app";
  s.catalog.publish(listed);
  s.trials.adopt(
    () => false,
    () => assert.fail("another source")
  );
  assert.equal((await s.run("install", "new-app")).code, "TRIAL_HOLDS_NAME");
  assert.equal((await s.try(waiting("new-app"))).code, "TRIAL_NAME_TAKEN");
  await s.run("remove", "try_7");
  assert.equal((await s.run("install", "new-app")).ok, true);
});

test("the approved app takes over the tried one with its data", async () => {
  const s = shelf();
  const app = waiting("new-app");
  await s.try(app);
  const name = s.apps.get("try_7").packageId;
  const approved = { ...app.entry, id: "new-app", badge: "reviewed" };
  delete approved.trial;
  s.catalog.publish({ entry: approved, data: app.data });
  const adopted = [];
  s.trials.adopt(
    (id) => id === "try_7",
    () => assert.fail("it has a job")
  );
  s.trials.adopt(
    () => false,
    (from, to) => adopted.push(from, to)
  );
  assert.deepEqual(adopted, ["try_7", "new-app"]);
  assert.equal(s.apps.get("try_7"), null);
  const record = s.apps.get("new-app");
  assert.deepEqual([record.version, record.policy, record.dev], ["1.0.0", "auto", undefined]);
  // the next version counts on, above every version that was tried
  assert.equal((await s.run("update", "new-app")).ok, true);
  assert.equal(s.tv.installed.get(name + ".App").version, "1.0.2");
  assert.equal(s.apps.get("new-app").low, undefined);
});

test("another build than the approved one is offered the approved one", async () => {
  const s = shelf();
  await s.try(waiting("new-app"));
  const approved = waiting("new-app", {}, { version: "1.1.0" });
  s.catalog.publish({ entry: { ...approved.entry, id: "new-app" }, data: approved.data });
  s.trials.adopt(
    () => false,
    () => {}
  );
  assert.equal(s.apps.get("new-app").version, "", "nobody knows which version it is");
});

test("an app from a computer never has the store's name", async () => {
  const s = shelf();
  const app = waiting("new-app", { pull: undefined, author: "" });
  assert.equal(app.entry.id, "try_pc-new-app");
  await s.try(app);
  assert.match(s.apps.get("try_pc-new-app").packageId, own);
});

test("an entry cannot bring a badge, a revocation, a staged version or a start in the background", () => {
  const { entry } = waiting("new-app");
  const shown = trialEntry(
    {
      ...entry,
      badge: "verified",
      staged: entry,
      revoked: {},
      urgent: {},
      background: ["prelaunch"]
    },
    { pull: 7, author: "ann" }
  );
  assert.equal(shown.badge, "community");
  for (const gone of ["staged", "revoked", "urgent", "background"])
    assert.equal(shown[gone], undefined, gone);
});

test("a store set up again tries the same app over the one on the TV, with its data", async () => {
  const listed = moduleArtifact("known-app");
  for (const [id, name] of [
    ["new-app", /^Ts(?!Try)/],
    ["known-app", own]
  ]) {
    for (const looked of [false, true]) {
      const first = shelf(listed);
      await first.try(waiting(id));
      const { packageId } = first.apps.get("try_7");
      assert.match(packageId, name);

      const s = shelfOn(first.tv, listed);
      if (looked) {
        s.finder.start();
        while (!s.apps.list().length) await new Promise(setImmediate);
        assert.equal(s.apps.list()[0].entryId, "try_tv-" + packageId.toLowerCase());
      }
      assert.equal((await s.try(waiting(id, {}, { version: "1.1.0" }))).ok, true);
      assert.deepEqual(
        s.apps.list().map((record) => [record.entryId, record.packageId]),
        [["try_7", packageId]]
      );
      assert.deepEqual([...s.tv.installed.keys()], [packageId + ".App"]);
      assert.equal(s.tv.installed.get(packageId + ".App").version, "0.0.2");
      assert.ok(s.tv.commands.every((command) => !command.includes("vd_appuninstall")));
    }
  }
});

test("a store set up again never takes another maker's app for the tried one", async () => {
  for (const [from, change] of [
    [{ pull: 8 }, {}],
    [{ author: "eve" }, {}],
    [{}, { package: "eves-app" }]
  ]) {
    const first = shelf();
    await first.try(waiting("new-app"));
    const name = first.apps.get("try_7").packageId + ".App";
    const s = shelfOn(first.tv);
    await s.try(waiting("new-app", from, change));
    assert.match(s.apps.list()[0].packageId, own);
    assert.equal(s.tv.installed.get(name).version, "0.0.1", "the app there is as it was");
  }
});

test("a tried app that runs is ended and removed", async () => {
  const s = shelf();
  await s.try(waiting("new-app"));
  s.tv.running.add(s.apps.get("try_7").packageId + ".App");
  assert.equal((await s.run("remove", "try_7")).ok, true);
  assert.equal(s.tv.installed.size, 0);
});
