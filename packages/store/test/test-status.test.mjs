import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fakeClock, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  createStatusMirror,
  isTestBuild,
  pruneTestStatus
} = require("../build/service/test-status.js");
const { createTizenFacade } = require("../build/service/tizen-facade.js");

test("a test build mirrors one line per event, a release build writes nothing", () => {
  const dir = path.join(tempDir("os-status-"), "test-status");
  let clock = 100;
  const release = createStatusMirror("TizenShelf", () => new Date(clock), false, dir);
  release("job", { step: "done" });
  assert.equal(existsSync(dir), false);
  const mirror = createStatusMirror("TizenShelf", () => new Date((clock += 1)), true, dir);
  mirror("start");
  mirror("job", { step: "install", entry: "demo-app", code: null });
  const lines = readFileSync(path.join(dir, "TizenShelf.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.deepEqual(lines, [
    { t: 101, e: "start" },
    { t: 102, e: "job", step: "install", entry: "demo-app", code: null }
  ]);
  // This bundle is not a test build.
  assert.equal(isTestBuild(), false);
});

test("the mirror is never written through a link", () => {
  const dir = tempDir("os-status-");
  const victim = path.join(dir, "victim");
  writeFileSync(victim, "keep");
  mkdirSync(path.join(dir, "mirror"));
  symlinkSync(victim, path.join(dir, "mirror", "TizenShelf.jsonl"));
  createStatusMirror("TizenShelf", () => new Date(1), true, path.join(dir, "mirror"))("job");
  assert.equal(readFileSync(victim, "utf8"), "keep");
});

test("the tizen facade lists running apps, finds an installed one and reads free space", async () => {
  const api = {
    application: {
      getAppsContext: (ok) => ok([{ appId: "A.App" }, { appId: "B.App" }]),
      // Synchronous on the TV: it returns the record or throws; it never calls back.
      getAppInfo: (id) => {
        if (id === "Os.App") return { id, version: "1.0.3" };
        throw Object.assign(new Error("nope"), { name: "NotFoundError" });
      },
      getAppMetaData: () => [
        { key: "other", value: "9" },
        { key: "tizenshelf.version", value: "v1.8.2" },
        { key: "tizenshelf.trial", value: "ab12" }
      ],
      getAppCerts: (id) => {
        if (id !== "Os.App") throw Object.assign(new Error("no"), { name: "SecurityError" });
        return [
          { type: "AUTHOR_ROOT", value: "cm9vdA==" },
          { type: "AUTHOR_SIGNER", value: "c2lnbmVy" }
        ];
      }
    },
    systeminfo: {
      getPropertyValue: (name, ok) =>
        ok({
          units: [
            { type: "USB_HOST", availableCapacity: 9e12 },
            { type: "INTERNAL", availableCapacity: 3e8 },
            { type: "INTERNAL", availableCapacity: 5e8 }
          ]
        })
    }
  };
  const facade = createTizenFacade(api);
  assert.deepEqual(await facade.runningApps(), ["A.App", "B.App"]);
  assert.deepEqual(await facade.appInfo("Os.App"), {
    version: "1.0.3",
    packed: "v1.8.2",
    trial: "ab12"
  });
  // (without its privilege the question has no answer on Tizen 6.0)
  api.application.getAppMetaData = () => undefined;
  assert.deepEqual(await facade.appInfo("Os.App"), { version: "1.0.3" });
  assert.equal(await facade.appInfo("Gone.App"), null);
  assert.equal(String(facade.authorCert("Os.App")), "signer");
  // no such app, a TV that will not say, or no TV at all
  assert.equal(facade.authorCert("Gone.App"), null);
  assert.equal(createTizenFacade(undefined).authorCert("Os.App"), null);
  assert.equal(await facade.freeSpace(), 5e8);
  // Only "no such app" is not installed; any other failure is a failure to ask.
  const flaky = createTizenFacade({
    ...api,
    application: {
      ...api.application,
      getAppInfo: () => {
        throw Object.assign(new Error("boom"), { name: "UnknownError" });
      }
    }
  });
  await assert.rejects(flaky.appInfo("Os.App"), /boom/);
  const missing = createTizenFacade({
    ...api,
    application: {
      ...api.application,
      getAppInfo: () => {
        throw Object.assign(new Error("none"), { name: "NotFoundError" });
      }
    }
  });
  assert.equal(await missing.appInfo("Os.App"), null);
  const timed = createTizenFacade({
    ...api,
    time: {
      getCurrentDateTime: () => ({
        getFullYear: () => 2026,
        getMonth: () => 11,
        getDate: () => 1,
        getHours: () => 23,
        getMinutes: () => 45,
        getSeconds: () => 3
      })
    }
  });
  assert.equal(timed.localNow().getHours(), 23);
  assert.equal(timed.localNow().getMinutes(), 45);
  const none = createTizenFacade(undefined);
  await assert.rejects(none.runningApps(), /not available/);
  await assert.rejects(none.appInfo("x"), /not available/);
  await assert.rejects(none.freeSpace(), /not available/);
});

test("the tizen facade launches apps, and copes with odd answers from the TV", async () => {
  const launched = [];
  const api = {
    application: {
      launch: (id, ok, fail) =>
        id === "Os.App" ? (launched.push(id), ok()) : fail(new Error("no")),
      getAppInfo: (id) => {
        if (id === "Bare.App") return { id };
        throw "odd";
      }
    },
    filesystem: {
      resolve: (name, ok) => ok({ toURI: () => "wgt-private" })
    },
    systeminfo: {
      getPropertyValue: (name, ok) =>
        ok(
          name === "STORAGE"
            ? { units: [{ type: "USB_HOST", availableCapacity: 7e8 }, { type: "USB_HOST" }] }
            : {}
        )
    },
    time: {
      getCurrentDateTime: () => {
        throw new Error("not in a service");
      }
    }
  };
  const facade = createTizenFacade(api);
  await facade.launch("Os.App");
  assert.deepEqual(launched, ["Os.App"]);
  await assert.rejects(facade.launch("Gone.App"), /no/);
  await assert.rejects(createTizenFacade(undefined).launch("Os.App"), /not available/);
  // A record without a version is an installed app of unknown version.
  assert.deepEqual(await facade.appInfo("Bare.App"), {});
  await assert.rejects(facade.appInfo("Odd.App"), /odd/);
  // Without internal storage the largest unit counts; a unit without a capacity counts as none.
  assert.equal(await facade.freeSpace(), 7e8);
  const noUnits = createTizenFacade({
    ...api,
    systeminfo: { getPropertyValue: (name, ok) => ok({}) }
  });
  await assert.rejects(noUnits.freeSpace(), /no storage/);
  // Tizen says 0 for a storage with less than about 100 MB.
  const full = createTizenFacade({
    ...api,
    systeminfo: {
      getPropertyValue: (name, ok) => ok({ units: [{ type: "INTERNAL", availableCapacity: 0 }] })
    }
  });
  assert.equal(await full.freeSpace(), 0);
  // A folder Tizen names without an absolute path, a refusal or a throw: no folder.
  assert.equal(await facade.privateDir(), null);
  const refusing = createTizenFacade({
    ...api,
    filesystem: { resolve: (name, ok, fail) => fail(new Error("denied")) }
  });
  assert.equal(await refusing.privateDir(), null);
  const throwing = createTizenFacade({
    ...api,
    filesystem: {
      resolve: () => {
        throw new Error("no filesystem");
      }
    }
  });
  assert.equal(await throwing.privateDir(), null);
  // tizen.time throws in a service: the process's clock stands in.
  const before = Date.now();
  assert.ok(facade.localNow().getTime() >= before - 1000);
  assert.ok(createTizenFacade(undefined).localNow().getTime() >= before - 1000);
});

test("a bundle without a test config has none", () => {
  const { testConfig } = require("../build/service/test-config.js");
  assert.equal(testConfig(), null);
});

test("a test build mirrors by default and reads the catalog it was built for", () => {
  const { testConfig } = require("../build/service/test-config.js");
  const config = { mirrors: ["http://10.0.0.2:8080/", "http://10.0.0.2:8080/"], root: { v: 1 } };
  // The test build script defines these two as globals of the bundle.
  globalThis.TIZENSHELF_TEST_BUILD = true;
  try {
    assert.equal(isTestBuild(), true);
    assert.equal(testConfig(), null, "a test build without a config file uses the real catalog");
    globalThis.TIZENSHELF_TEST_CONFIG = JSON.stringify(config);
    assert.deepEqual(testConfig(), config);
    // Packages may come over http from that mirror only.
    const { testArtifactUrl } = require("../build/service/test-config.js");
    const rule = testArtifactUrl();
    assert.match("http://10.0.0.2:8080/store-0.9.0.wgt", rule);
    assert.match("https://github.com/a/b/releases/download/v1/x.wgt", rule);
    assert.doesNotMatch("http://10.0.0.3:8080/store.wgt", rule);
    assert.doesNotMatch("http://10.0.0.2:8080.evil.example/store.wgt", rule);
    const dir = path.join(tempDir("os-status-"), "test-status");
    createStatusMirror("TizenShelf", () => new Date(7), undefined, dir)("start");
    assert.equal(readFileSync(path.join(dir, "TizenShelf.jsonl"), "utf8"), '{"t":7,"e":"start"}\n');
  } finally {
    delete globalThis.TIZENSHELF_TEST_BUILD;
    delete globalThis.TIZENSHELF_TEST_CONFIG;
  }
});

test("a mirror whose folder cannot be made writes nothing and does not throw", () => {
  const dir = tempDir("os-status-");
  writeFileSync(path.join(dir, "file"), "x");
  createStatusMirror(
    "TizenShelf",
    () => new Date(1),
    true,
    path.join(dir, "file", "test-status")
  )("job");
  assert.equal(readFileSync(path.join(dir, "file"), "utf8"), "x");
});

test("a cold start finds the private folder through Tizen when the usual paths do not exist yet", async () => {
  const { locateDataDir } = require("../build/service/tizen-facade.js");
  const asked = [];
  const facade = (resolved) => ({ privateDir: async () => (asked.push("asked"), resolved) });
  // The folder is there: Tizen is not asked.
  assert.equal(
    await locateDataDir(facade("/never"), () => "/home/owner/apps_rw/TizenShelf/data"),
    "/home/owner/apps_rw/TizenShelf/data"
  );
  assert.deepEqual(asked, []);
  // Not there yet: Tizen makes it when asked, and the service uses what it says.
  let made = false;
  const find = () => (made ? "/home/owner/apps_rw/TizenShelf/data" : null);
  const cold = {
    privateDir: async () => ((made = true), "/opt/usr/home/owner/apps_rw/TizenShelf/data")
  };
  assert.equal(await locateDataDir(cold, find), "/home/owner/apps_rw/TizenShelf/data");
  // Tizen names a folder the usual paths still do not show: that one is used.
  assert.equal(await locateDataDir(facade("/opt/x/data"), () => null), "/opt/x/data");
  // Neither: no store, no fallback.
  assert.equal(await locateDataDir(facade(null), () => null), null);
  // The facade resolves wgt-private like the packed runtime does.
  const api = {
    filesystem: {
      resolve: (name, ok, fail, mode) =>
        name === "wgt-private" && mode === "rw"
          ? ok({ toURI: () => "file:///home/owner/apps_rw/TizenShelf/data" })
          : fail(new Error("no"))
    }
  };
  assert.equal(await createTizenFacade(api).privateDir(), "/home/owner/apps_rw/TizenShelf/data");
  assert.equal(await createTizenFacade(undefined).privateDir(), null);
});

test("a question that the TV never answers is a failure, and a late answer changes nothing", async (t) => {
  const clock = fakeClock(t, ["setTimeout"]);
  const late = [];
  const never = (...args) => late.push(args.find((value) => typeof value === "function"));
  const tizen = createTizenFacade({
    application: { getAppsContext: never, launch: never },
    systeminfo: { getPropertyValue: never },
    filesystem: { resolve: never }
  });
  const asked = [tizen.runningApps(), tizen.freeSpace(), tizen.launch("Demo000001.App")];
  const folder = tizen.privateDir();
  clock.tick(20000);
  for (const question of asked) await assert.rejects(question, { code: "SDB_TIMEOUT" });
  assert.equal(await folder, null);
  assert.equal(late.length, 4);
  late[0]([]);
});

test("the store prunes status logs nobody wrote to for a week, and only those", () => {
  const root = tempDir("os-status-");
  const dir = path.join(root, "test-status");
  mkdirSync(dir);
  const day = 24 * 60 * 60 * 1000;
  const now = new Date("2026-12-10T00:00:00Z");
  const aged = (name, days, text = "{}\n") => {
    const file = path.join(dir, name);
    writeFileSync(file, text);
    const at = new Date(now.getTime() - days * day);
    utimesSync(file, at, at);
    return file;
  };
  aged("OldSlot001.jsonl", 8);
  aged("TizenShelf.jsonl", 1);
  // not a log: left alone however old
  aged("notes.txt", 30);
  // a link, old or not, is never followed or removed; its target stays
  const victim = path.join(root, "victim.jsonl");
  writeFileSync(victim, "keep");
  utimesSync(victim, new Date(0), new Date(0));
  symlinkSync(victim, path.join(dir, "Planted01.jsonl"));
  // a folder with a log's name is not a log
  mkdirSync(path.join(dir, "Folder01.jsonl"));
  assert.equal(pruneTestStatus(now, dir), 1);
  assert.deepEqual(readdirSync(dir).sort(), [
    "Folder01.jsonl",
    "Planted01.jsonl",
    "TizenShelf.jsonl",
    "notes.txt"
  ]);
  assert.equal(readFileSync(victim, "utf8"), "keep");
  // A week later the store's own log is stale too; the folder stays while anything else is in it.
  assert.equal(pruneTestStatus(new Date(now.getTime() + 7 * day), dir), 1);
  assert.equal(existsSync(path.join(dir, "TizenShelf.jsonl")), false);
});

test("an emptied status folder goes; a missing or linked one is left alone", () => {
  const root = tempDir("os-status-");
  const dir = path.join(root, "test-status");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "Gone00001.jsonl"), "{}\n");
  utimesSync(path.join(dir, "Gone00001.jsonl"), new Date(0), new Date(0));
  assert.equal(pruneTestStatus(new Date(), dir), 1);
  assert.equal(existsSync(dir), false);
  assert.equal(pruneTestStatus(new Date(), dir), 0);
  // The folder is a link to somewhere else: nothing there is read or deleted.
  const elsewhere = path.join(root, "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(path.join(elsewhere, "Old000001.jsonl"), "x");
  utimesSync(path.join(elsewhere, "Old000001.jsonl"), new Date(0), new Date(0));
  symlinkSync(elsewhere, dir);
  assert.equal(pruneTestStatus(new Date(), dir), 0);
  assert.equal(readFileSync(path.join(elsewhere, "Old000001.jsonl"), "utf8"), "x");
  // A log the store may not delete (a folder it cannot write) stays, and the others still go.
  const locked = path.join(root, "locked");
  mkdirSync(locked);
  writeFileSync(path.join(locked, "Old000002.jsonl"), "x");
  utimesSync(path.join(locked, "Old000002.jsonl"), new Date(0), new Date(0));
  chmodSync(locked, 0o555);
  try {
    assert.equal(pruneTestStatus(new Date(), locked), 0);
    assert.equal(existsSync(path.join(locked, "Old000002.jsonl")), true);
  } finally {
    chmodSync(locked, 0o755);
  }
  // The default folder is the TV's shared one; on this machine there is none.
  assert.equal(pruneTestStatus(new Date()), 0);
});
