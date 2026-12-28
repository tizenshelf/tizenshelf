import assert from "node:assert/strict";
import fs, {
  chmodSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fakeCatalog, moduleArtifact, NOW, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { createAppsStore, noteOpened } = require("../build/service/apps.js");
const { writeNoticeFile } = require("../build/service/notice-file.js");
const {
  createScheduler,
  inQuietHours,
  needsNewerTv,
  offeredUpdate
} = require("../build/service/scheduler.js");
const { laterVersion } = require("../build/service/catalog-sync.js");
const { createSettings, DEFAULT_SETTINGS } = require("../build/service/settings.js");
const { dueNotice } = require("../../runtime/build/service/notice.js");

const at = (hour, minute) => new Date(2026, 11, 1, hour, minute);

function record(entryId, policy, version = "1.0.0") {
  return {
    entryId,
    packageId: core.packageIdFor(entryId),
    version,
    counter: 1,
    status: "installed",
    policy,
    installedAt: NOW.toISOString()
  };
}

function setup({
  running = [],
  settings = {},
  offer = ["auto-app", "ask-app", "manual-app"]
} = {}) {
  const dir = tempDir("os-sched-");
  const apps = createAppsStore(path.join(dir, "apps.json"));
  apps.put(record("auto-app", "auto"));
  apps.put(record("ask-app", "ask"));
  apps.put(record("manual-app", "manual"));
  apps.put(record("auto-two", "auto"));
  const catalog = fakeCatalog(...offer.map((id) => moduleArtifact(id, "1.1.0")));
  const enqueued = [];
  const notices = [];
  const state = { running, inFront: true };
  const scheduler = createScheduler({
    apps,
    catalog,
    settings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    runningApps: async () => state.running,
    storeInFront: () => state.inFront,
    enqueue: async (job) => {
      enqueued.push(job);
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: (list) => notices.push(list),
    intervalMs: 0
  });
  return { apps, catalog, enqueued, notices, scheduler, state, dir };
}

test("a later version that needs a newer TV is told, not offered", () => {
  const app = { ...record("demo", "ask", "1.0.0"), status: "installed" };
  const has = (version, needs) => {
    const entry = { id: "demo", source: { type: "npm", version } };
    const catalog = { entry: () => entry, refuses: () => needs };
    return [needsNewerTv(app, catalog), offeredUpdate(app, catalog) !== null];
  };
  assert.deepEqual(has("1.1.0", { tizen: "5.5" }), [true, false]);
  assert.deepEqual(has("1.1.0", null), [false, true]);
  assert.deepEqual(has("1.0.0", { tizen: "5.5" }), [false, false], "it has the newest");
});

test("only a later version is offered: never a lower or the same one", () => {
  const offered = (installed, version) => {
    const entry = { id: "demo", source: { type: "npm", version } };
    const app = { ...record("demo", "ask", installed), status: "installed" };
    return offeredUpdate(app, { entry: () => entry, refuses: () => null }) !== null;
  };
  // seen on a TV: after the catalog went back, 4.0.3 was offered over 4.0.8
  assert.equal(offered("4.0.8", "4.0.3"), false);
  assert.equal(offered("4.0.8", "v4.0.8"), false);
  assert.equal(offered("4.0.8", "4.0.10"), true);
  assert.equal(offered("v1.15.9", "1.16.0"), true);
  assert.equal(laterVersion("1.2.0", "1.2.0-beta.2"), true);
  assert.equal(laterVersion("1.2.0-beta.2", "1.2.0"), false);
  assert.equal(laterVersion("1.2.0-beta.10", "1.2.0-beta.9"), true);
  assert.equal(laterVersion("1.2.0-beta.2", "1.2.0-beta.2"), false);
  assert.equal(laterVersion("1.2", "1.2.0"), false);
  assert.equal(laterVersion("1.2.0.1", "1.2"), true);
  assert.equal(laterVersion("2026-12-05-0900", "2026-12-04-1941"), true);
  assert.equal(laterVersion("2026-12-04-1941", "2026-12-05-0900"), false);
  // Names without numbers cannot be ordered: a different one is offered, as before.
  assert.equal(laterVersion("stable", "nightly"), true);
  assert.equal(laterVersion("stable", "stable"), false);
});

test("an app packed with another runtime is packed again in the quiet hours, whatever its policy", async () => {
  const s = setup({ offer: ["auto-app", "ask-app", "manual-app", "auto-two"] });
  s.apps.put(record("ask-app", "ask", "1.1.0"));
  s.apps.put(record("manual-app", "manual", "1.1.0"));
  s.apps.put({ ...record("auto-two", "auto", "1.1.0"), runtime: "new" });
  s.apps.put({ ...record("dev-app", "manual", "1.1.0"), dev: true });
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async (job) => {
      s.enqueued.push(job);
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: () => false,
    writeNotice: (list) => s.notices.push(list),
    runtime: "new",
    intervalMs: 0
  });
  await scheduler.tick(at(15, 0));
  assert.deepEqual(s.enqueued, [], "only in the quiet hours");
  // the auto app's catalog update is no repack; no runtime recorded counts as another runtime
  assert.deepEqual(
    s.notices[0].map((app) => app.packageId),
    [core.packageIdFor("auto-app")]
  );
  await scheduler.tick(at(23, 45));
  assert.deepEqual(s.enqueued, [
    { kind: "update", entryId: "auto-app", reason: "quiet-hours" },
    { kind: "update", entryId: "ask-app", reason: "repack" }
  ]);
  assert.equal(offeredUpdate(s.apps.get("manual-app"), s.catalog), null, "never shown");
});

// Three apps of another runtime. `night(n, minute)` ticks in night n and gives what it packed.
function repacks() {
  const ids = ["ask-app", "auto-app", "manual-app"];
  const s = setup({ offer: ids });
  ids.forEach((id) => s.apps.put(record(id, "ask", "1.1.0")));
  const results = {};
  let clock;
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async (job) => {
      s.enqueued.push(job.entryId);
      const code = results[job.entryId];
      if (code) return { entryId: job.entryId, kind: job.kind, ok: false, code };
      s.apps.put({ ...s.apps.get(job.entryId), runtime: "new" });
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: () => false,
    writeNotice: () => {},
    localNow: () => clock,
    runtime: "new",
    intervalMs: 0
  });
  const night = async (n, minute = 0) => {
    clock = new Date(2026, 11, n, 1, minute);
    s.enqueued.length = 0;
    await scheduler.tick(clock);
    return [...s.enqueued];
  };
  const open = (id, n) =>
    noteOpened(s.apps, core.packageIdFor(id), new Date(2026, 11, n, 20, 0).getTime());
  return { ...s, night, open, results };
}

test("the night never touches an app signed with another key, whatever its version", async () => {
  const s = repacks();
  s.apps.remove("ask-app");
  s.apps.put({ ...record("manual-app", "auto", "1.1.0"), otherKey: true });
  s.apps.put({ ...record("auto-app", "auto", "1.0.0"), otherKey: true });
  assert.deepEqual(await s.night(3), []);
});

test("an automatic app of unknown version gets the catalog's in the night, one app at a time", async () => {
  const s = repacks();
  s.apps.put({ ...record("ask-app", "ask", ""), runtime: undefined });
  s.apps.put({ ...record("manual-app", "manual", ""), runtime: undefined });
  s.apps.put({ ...record("auto-app", "auto", ""), low: true });
  assert.deepEqual(await s.night(3), [], "nothing by itself for these");
  s.apps.put({ ...record("auto-app", "auto", ""), otherKey: true });
  assert.deepEqual(await s.night(4), [], "its data would go");
  s.apps.put(record("auto-app", "auto", ""));
  s.apps.put(record("ask-app", "auto", ""));
  assert.equal(offeredUpdate(s.apps.get("auto-app"), s.catalog), null, "never shown");
  s.results["auto-app"] = s.results["ask-app"] = "INSTALL_FAILED";
  assert.equal((await s.night(5)).length, 1);
  assert.deepEqual(await s.night(5, 5), [], "not again in the night in which it failed");
  delete s.results["auto-app"];
  delete s.results["ask-app"];
  const [first] = await s.night(7);
  assert.ok(first);
  assert.deepEqual(await s.night(7, 5), [], "the other one waits until the first was opened");
});

test("one app is packed again, the one opened last; the next one only once that one was opened", async () => {
  const s = repacks();
  s.open("auto-app", 1);
  s.open("manual-app", 2);
  assert.deepEqual(await s.night(3), ["manual-app"]);
  assert.deepEqual(await s.night(3, 5), []);
  assert.deepEqual(await s.night(4), [], "it was not opened since");
  s.open("manual-app", 4);
  assert.deepEqual(await s.night(5), ["auto-app"]);
  assert.deepEqual(await s.night(7), []);
  assert.deepEqual(await s.night(8), ["ask-app"], "three nights are enough");
});

test("an app that a repack took holds the others back, unless the catalog has it no more", async () => {
  const s = repacks();
  const lost = { ...record("auto-app", "ask"), status: "installing", cut: "repack" };
  s.apps.put(lost);
  s.results["auto-app"] = "INSTALL_FAILED";
  assert.deepEqual(await s.night(3), ["auto-app"]);
  assert.deepEqual(await s.night(3, 5), []);
  s.catalog.byId.delete("auto-app");
  assert.equal((await s.night(3, 10)).length, 1);
});

test("a repack that fails stops the others until the next night, and then goes last", async () => {
  const s = repacks();
  s.open("auto-app", 2);
  s.results["auto-app"] = "INSTALL_FAILED";
  assert.deepEqual(await s.night(3), ["auto-app"]);
  assert.deepEqual(await s.night(3, 5), []);
  const [next, ...more] = await s.night(4);
  assert.deepEqual([["ask-app", "manual-app"].includes(next), more], [true, []]);
});

test("a repack that gave way to a person has not failed: it is the next one again", async () => {
  for (const code of ["CANCELLED", "BUSY_APP_RUNNING"]) {
    const s = repacks();
    s.open("auto-app", 2);
    s.results["auto-app"] = code;
    assert.deepEqual(await s.night(3), ["auto-app"]);
    s.results["auto-app"] = undefined;
    assert.deepEqual(await s.night(3, 5), ["auto-app"]);
  }
});

test("while the TV refuses installs the updates wait, and none counts as failed", async () => {
  const s = setup();
  let takes = false;
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    refusal: async () => (takes ? null : "SDB_CLOSED"),
    enqueue: async (job) => {
      s.enqueued.push(job.entryId);
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: () => false,
    writeNotice: () => {},
    intervalMs: 0
  });
  await scheduler.tick(at(23, 45));
  assert.deepEqual(s.enqueued, []);
  takes = true;
  await scheduler.tick(at(23, 50));
  assert.deepEqual(s.enqueued, ["auto-app"]);
});

test("quiet hours run across midnight, and a window inside one day works too", () => {
  const night = (h, m) => inQuietHours(at(h, m), "23:30", "07:00");
  assert.deepEqual(
    [night(23, 29), night(23, 30), night(0, 0), night(6, 59), night(7, 0), night(12, 0)],
    [false, true, true, true, false, false]
  );
  assert.equal(inQuietHours(at(3, 0), "01:00", "05:00"), true);
  assert.equal(inQuietHours(at(5, 0), "01:00", "05:00"), false);
  assert.equal(inQuietHours(at(3, 0), "04:00", "04:00"), false);
});

test("the notice is written again when the catalog was looked at again, and after an update", async () => {
  const s = setup();
  let stamp = "1";
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async () => undefined,
    wasAsked: (record) => record.asked === true,
    writeNotice: (list) => s.notices.push(list.length),
    noticeStamp: () => stamp,
    intervalMs: 0
  });
  scheduler.notice();
  scheduler.notice();
  stamp = "2";
  scheduler.notice();
  s.apps.put(record("ask-app", "ask", "1.1.0"));
  scheduler.notice();
  assert.deepEqual(s.notices, [2, 2, 1]);
});

test("nothing is updated outside the quiet hours, but ask and auto apps are told", async () => {
  const s = setup();
  await s.scheduler.tick(at(15, 0));
  assert.deepEqual(s.enqueued, []);
  assert.deepEqual(
    s.notices[0].map((app) => app.packageId).sort(),
    ["ask-app", "auto-app"].map(core.packageIdFor).sort()
  );
  assert.ok(s.notices[0].every((app) => app.version === "1.1.0"));
});

test("inside the quiet hours only auto apps with an offered update are queued", async () => {
  const s = setup();
  await s.scheduler.tick(at(23, 45));
  assert.deepEqual(s.enqueued, [{ kind: "update", entryId: "auto-app", reason: "quiet-hours" }]);
  // Notices go out once, not at every tick.
  await s.scheduler.tick(at(23, 50));
  assert.equal(s.notices.length, 1);
});

test("the store updates itself after every other app", async () => {
  const s = setup({ offer: ["tizenshelf", "auto-app", "auto-two"] });
  const own = { ...record("tizenshelf", "auto"), packageId: "TizenShelf" };
  const others = s.apps.list();
  others.forEach((app) => s.apps.remove(app.entryId));
  [own, ...others].forEach((app) => s.apps.put(app));
  await s.scheduler.tick(at(1, 0));
  assert.deepEqual(
    s.enqueued.map((job) => job.entryId),
    ["auto-app", "auto-two", "tizenshelf"]
  );
});

test("the store's own update opens over no film: it waits until its page is on the screen", async () => {
  const s = setup({ offer: ["tizenshelf", "auto-app"] });
  s.apps.put({ ...record("tizenshelf", "auto"), packageId: "TizenShelf" });
  const updated = async () => {
    s.enqueued.length = 0;
    await s.scheduler.tick(at(1, 0));
    return s.enqueued.map((job) => job.entryId);
  };
  // The TV's viewer runs all the time: nothing tells the store that a channel is watched.
  s.state.running = ["org.tizen.tv-viewer"];
  s.state.inFront = false;
  assert.deepEqual(await updated(), ["auto-app"]);
  s.state.inFront = true;
  assert.deepEqual(await updated(), ["auto-app", "tizenshelf"]);
});

test("a version that was rolled back is not tried again in the quiet hours", async () => {
  const s = setup();
  s.apps.put({ ...record("auto-app", "auto"), rolledBack: "1.1.0" });
  await s.scheduler.tick(at(23, 45));
  assert.deepEqual(s.enqueued, []);
  // The person may still ask: it is offered.
  assert.notEqual(offeredUpdate(s.apps.get("auto-app"), s.catalog), null);
});

test("an update that is not rolled out, or already installed, is not queued", async () => {
  const s = setup({ offer: ["ask-app"] });
  await s.scheduler.tick(at(1, 0));
  assert.deepEqual(s.enqueued, []);
  const t = setup();
  t.apps.put(record("auto-app", "auto", "1.1.0"));
  await t.scheduler.tick(at(1, 0));
  assert.deepEqual(t.enqueued, []);
});

test("a running app is skipped and retried at the next tick", async () => {
  const s = setup({ running: [core.packageIdFor("auto-app") + ".App"] });
  await s.scheduler.tick(at(1, 0));
  assert.deepEqual(s.enqueued, []);
  s.state.running = [];
  await s.scheduler.tick(at(1, 5));
  assert.deepEqual(
    s.enqueued.map((job) => job.entryId),
    ["auto-app"]
  );
});

test("a busy app blocks every update", async () => {
  // YouTube
  const s = setup({ running: ["111299001912.YouTube"] });
  await s.scheduler.tick(at(1, 0));
  assert.deepEqual(s.enqueued, []);
  // An app that is not busy does not.
  const free = setup({ running: ["com.example.other.Main"] });
  await free.scheduler.tick(at(1, 0));
  assert.equal(free.enqueued.length, 1);
  // Any app the store packed is busy.
  const packed = setup({ running: [core.packageIdFor("manual-app") + ".App"] });
  await packed.scheduler.tick(at(1, 0));
  assert.deepEqual(packed.enqueued, []);
  // The store's own page, open or left in the background, is not.
  const store = setup({ running: ["TizenShelf.App"] });
  store.apps.put({ ...record("tizenshelf", "ask"), packageId: "TizenShelf" });
  await store.scheduler.tick(at(1, 0));
  assert.equal(store.enqueued.length, 1);
});

test("quiet hours and busy apps are asked again before each update of a night", async () => {
  const s = setup();
  s.apps.put(record("auto-two", "auto"));
  s.catalog.publish(moduleArtifact("auto-two", "1.1.0"));
  const queued = [];
  let clock = at(23, 45);
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => s.state.running,
    enqueue: async (job) => {
      queued.push(job.entryId);
      // While the first update runs a film is started.
      s.state.running = ["111299001912.Youtube"];
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    localNow: () => clock,
    intervalMs: 0
  });
  await scheduler.tick(clock);
  assert.deepEqual(queued, ["auto-app"]);
  // The night ends while the first update runs.
  s.state.running = [];
  queued.length = 0;
  const morning = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async (job) => {
      queued.push(job.entryId);
      clock = at(7, 5);
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    localNow: () => clock,
    intervalMs: 0
  });
  clock = at(6, 50);
  await morning.tick(clock);
  assert.equal(queued.length, 1);
});

test("a clock that is not set yet updates nothing, and the video apps are busy by default", async () => {
  const s = setup();
  await s.scheduler.tick(new Date(1970, 0, 1, 1, 0));
  assert.deepEqual(s.enqueued, []);
  const watching = setup({ running: ["111299001912.YouTube"] });
  await watching.scheduler.tick(at(1, 0));
  assert.deepEqual(watching.enqueued, []);
  // The TV's own viewer runs all the time, watched or not: it holds nothing.
  const viewer = setup({ running: ["org.tizen.tv-viewer"] });
  await viewer.scheduler.tick(at(1, 0));
  assert.equal(viewer.enqueued.length, 1);
});

test("a failure to list running apps skips the tick, and ticks do not overlap", async () => {
  const s = setup();
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const calls = [];
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => {
      calls.push("running");
      await gate;
      throw new Error("no tizen");
    },
    enqueue: async () => assert.fail("nothing should be queued"),
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    intervalMs: 0
  });
  const first = scheduler.tick(at(1, 0));
  const second = scheduler.tick(at(1, 0));
  release();
  await Promise.all([first, second]);
  assert.deepEqual(calls, ["running"]);
  await scheduler.tick(at(1, 0));
  assert.equal(calls.length, 2);
});

test("an app whose install the TV has not confirmed is offered no update", async () => {
  const s = setup();
  s.apps.put({ ...record("auto-app", "auto"), status: "installing" });
  s.apps.put({ ...record("ask-app", "ask"), status: "installing" });
  await s.scheduler.tick(at(1, 0));
  assert.deepEqual(s.enqueued, []);
  assert.deepEqual(s.notices, [[]]);
});

test("once a film holds back an update, the rest of the night's updates are not even asked", async () => {
  const s = setup({ offer: ["auto-app", "auto-two", "auto-three"] });
  s.apps.put(record("auto-three", "auto"));
  let asked = 0;
  const queued = [];
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => {
      asked += 1;
      return queued.length ? ["111299001912.Youtube"] : [];
    },
    enqueue: async (job) => {
      queued.push(job.entryId);
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    intervalMs: 0
  });
  await scheduler.tick(at(1, 0));
  assert.equal(queued.length, 1);
  assert.equal(asked, 2);
});

test("an update that failed is not downloaded again every tick, only the next night or for a newer version", async () => {
  const s = setup({ offer: ["auto-app"] });
  const results = [];
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async (job) => {
      results.push(job.entryId);
      return { entryId: job.entryId, kind: job.kind, ok: false, code: "NO_IDENTITY" };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    intervalMs: 0
  });
  await scheduler.tick(at(0, 0));
  await scheduler.tick(at(0, 5));
  await scheduler.tick(at(6, 55));
  assert.deepEqual(results, ["auto-app"]);
  // The next night it is tried once more.
  await scheduler.tick(new Date(2026, 11, 2, 0, 0));
  assert.deepEqual(results, ["auto-app", "auto-app"]);
  // A newer version is tried at once.
  s.catalog.publish(moduleArtifact("auto-app", "1.2.0"));
  await scheduler.tick(new Date(2026, 11, 2, 0, 5));
  assert.equal(results.length, 3);
});

test("a short fault is tried again after 5, 10, 20 and then each 40 minutes", async () => {
  for (const code of ["FETCH_FAILED", "FETCH_TIMEOUT", "CATALOG_EXPIRED", "BUSY_APP_RUNNING"]) {
    const s = setup({ offer: ["auto-app"] });
    const tried = [];
    let minute = 0;
    const scheduler = createScheduler({
      apps: s.apps,
      catalog: s.catalog,
      settings: () => DEFAULT_SETTINGS,
      runningApps: async () => [],
      enqueue: async (job) => {
        tried.push(minute);
        return { entryId: job.entryId, kind: job.kind, ok: false, code };
      },
      wasAsked: () => false,
      writeNotice: () => {},
      intervalMs: 0
    });
    // (the timer is a little early or late)
    for (; minute < 160; minute += 5)
      await scheduler.tick(new Date(2026, 11, 1, 1, minute, 0, minute % 2 ? 900 : 100));
    assert.deepEqual(tried, [0, 5, 15, 35, 75, 115, 155], code);
  }
});

test("a catalog that is too old is refreshed before the first try, but not over a film", async () => {
  const s = setup({ offer: ["auto-app"], running: ["111299001912.YouTube"] });
  s.catalog.expired = true;
  let refreshed = 0;
  const versions = [];
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => s.state.running,
    refreshCatalog: async () => {
      refreshed += 1;
      s.catalog.expired = false;
      s.catalog.publish(moduleArtifact("auto-two", "1.1.0"));
    },
    enqueue: async (job) => {
      versions.push([job.entryId, s.catalog.usable()]);
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: () => false,
    writeNotice: () => {},
    intervalMs: 0
  });
  await scheduler.tick(at(1, 0));
  assert.equal(refreshed, 0);
  s.state.running = [];
  await scheduler.tick(at(1, 5));
  assert.equal(refreshed, 1);
  assert.deepEqual(versions, [
    ["auto-app", true],
    ["auto-two", true]
  ]);
});

test("a quiet-hours update that met another job of the app is tried again at the next tick", async () => {
  const s = setup({ offer: ["auto-app"] });
  let code = "JOB_RUNNING";
  const tried = [];
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async (job) => {
      tried.push(code);
      return { entryId: job.entryId, kind: job.kind, ok: false, code };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    intervalMs: 0
  });
  await scheduler.tick(at(0, 0));
  code = "INSTALL_REFUSED_CERT";
  await scheduler.tick(at(0, 5));
  await scheduler.tick(at(0, 10));
  assert.deepEqual(tried, ["JOB_RUNNING", "INSTALL_REFUSED_CERT"]);
});

test("a start tells the apps; updates wait for the timer, which reads the TV's clock", async (t) => {
  // The test moves the timer itself: a slow machine cannot tick before the start is checked.
  const realSetInterval = globalThis.setInterval;
  let fire;
  globalThis.setInterval = (callback) => ((fire = callback), 0);
  t.after(() => (globalThis.setInterval = realSetInterval));
  const s = setup();
  const queued = [];
  let notices = 0;
  let updated;
  const update = new Promise((resolve) => (updated = resolve));
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => [],
    enqueue: async (job) => {
      queued.push(job.entryId);
      updated();
      return { entryId: job.entryId, kind: job.kind, ok: true };
    },
    wasAsked: (record) => record.asked === true,
    writeNotice: () => (notices += 1),
    // The process's clock may be UTC; the TV's says it is the middle of the night.
    localNow: () => at(1, 0),
    intervalMs: 50
  });
  t.after(scheduler.stop);
  assert.equal(notices, 1);
  // what a tick at the start would queue is queued by now
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queued, []);
  fire();
  await update;
  assert.equal(queued[0], "auto-app");
});

test("a timer ticks until it is stopped", async () => {
  const s = setup();
  let ticks = 0;
  const scheduler = createScheduler({
    apps: s.apps,
    catalog: s.catalog,
    settings: () => DEFAULT_SETTINGS,
    runningApps: async () => {
      ticks += 1;
      return [];
    },
    enqueue: async (job) => ({ entryId: job.entryId, kind: job.kind, ok: true }),
    wasAsked: (record) => record.asked === true,
    writeNotice: () => {},
    intervalMs: 20
  });
  await new Promise((resolve) => setTimeout(resolve, 70));
  scheduler.stop();
  const seen = ticks;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(ticks, seen);
});

test("an app signed with another key is not told of an update that would delete its data", () => {
  const s = setup();
  s.apps.put({ ...s.apps.get("ask-app"), otherKey: true });
  s.scheduler.notice();
  assert.deepEqual(
    s.notices[0].map((app) => app.packageId),
    [core.packageIdFor("auto-app")]
  );
});

test("the notice file is shared-readable, and a packed app's runtime reads it", () => {
  const dir = tempDir("os-notice-");
  const file = path.join(dir, "tizenshelf", "updates.json");
  const meta = { checkedAt: 1e12, language: "it" };
  assert.equal(
    writeNoticeFile([{ packageId: "TsAAAAAAAA", version: "1.9.0", notified: false }], file, meta),
    true
  );
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    apps: { TsAAAAAAAA: { version: "1.9.0", notified: false } },
    ...meta
  });
  assert.equal(statSync(file).mode & 0o777, 0o644);
  assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o755);
  assert.equal(dueNotice("TsAAAAAAAA", 1e12, file)[1], "1.9.0");
  assert.deepEqual(dueNotice("TsBBBBBBBB", 1e12, file), ["fresh"]);
  // One the person was asked about in the store is not offered in the app.
  writeNoticeFile([{ packageId: "TsCCCCCCCC", version: "1.9.0", notified: true }], file, meta);
  assert.deepEqual(dueNotice("TsCCCCCCCC", 1e12, file), ["fresh"]);
  // An empty list clears every notice.
  assert.equal(writeNoticeFile([], file, meta), true);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).apps, {});
});

test("a notice file that cannot be made, or made readable to the apps, is not written", () => {
  const dir = tempDir("os-notice-");
  const locked = path.join(dir, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  const apps = [{ packageId: "TsAAAAAAAA", version: "1" }];
  assert.equal(
    writeNoticeFile(apps, path.join(locked, "tizenshelf", "updates.json"), {
      checkedAt: 0,
      language: "auto"
    }),
    false
  );
  const file = path.join(dir, "tizenshelf", "updates.json");
  const realChmod = fs.chmodSync;
  fs.chmodSync = (target, mode) => {
    if (target === file) throw new Error("EPERM");
    return realChmod(target, mode);
  };
  try {
    assert.equal(writeNoticeFile(apps, file, { checkedAt: 0, language: "auto" }), false);
  } finally {
    fs.chmodSync = realChmod;
  }
});

test("the notice file is never written through a link", () => {
  const dir = tempDir("os-notice-");
  const target = path.join(dir, "elsewhere.txt");
  writeFileSync(target, "keep");
  mkdirSync(path.join(dir, "share"));
  const file = path.join(dir, "share", "updates.json");
  symlinkSync(target, file);
  assert.equal(
    writeNoticeFile([{ packageId: "TsAAAAAAAA", version: "1" }], file, {
      checkedAt: 0,
      language: "auto"
    }),
    false
  );
  assert.equal(readFileSync(target, "utf8"), "keep");
});

test("a linked share folder is refused, and an existing one keeps its mode", () => {
  const dir = tempDir("os-notice-");
  const target = path.join(dir, "private");
  mkdirSync(target);
  chmodSync(target, 0o700);
  symlinkSync(target, path.join(dir, "tizenshelf"));
  assert.equal(
    writeNoticeFile(
      [{ packageId: "TsAAAAAAAA", version: "1" }],
      path.join(dir, "tizenshelf", "updates.json")
    ),
    false
  );
  assert.equal(statSync(target).mode & 0o777, 0o700);
  assert.deepEqual(require("node:fs").readdirSync(target), []);
  const existing = path.join(dir, "existing");
  mkdirSync(existing);
  chmodSync(existing, 0o700);
  assert.equal(
    writeNoticeFile([], path.join(existing, "updates.json"), { checkedAt: 0, language: "auto" }),
    true
  );
  assert.equal(statSync(existing).mode & 0o777, 0o700);
});

test("settings have defaults, validate what changes and survive a restart", () => {
  const dir = tempDir("os-settings-");
  const file = path.join(dir, "settings.json");
  const store = createSettings(file, false);
  assert.deepEqual(store.get(), DEFAULT_SETTINGS);
  const saved = store.patch({
    quietStart: "22:00",
    earlyGroup: true
  });
  assert.equal(saved.quietStart, "22:00");
  assert.equal(createSettings(file, false).get().earlyGroup, true);
  for (const language of ["auto", "it", "pt-BR", "sr-Latn", "tlh"]) {
    assert.equal(store.patch({ language }).language, language);
  }
  for (const change of [
    { quietStart: "25:00" },
    { quietEnd: "7am" },
    { earlyGroup: "yes" },
    { language: "english" },
    { nothing: 1 }
  ]) {
    assert.throws(() => store.patch(change), { code: "BAD_REQUEST" }, JSON.stringify(change));
  }
  // A bad patch changes nothing, not even its good keys.
  assert.throws(() => store.patch({ earlyGroup: false, quietEnd: "x" }));
  assert.equal(store.get().earlyGroup, true);
  writeFileSync(file, JSON.stringify({ quietStart: "nope", unreviewed: true }));
  const damaged = createSettings(file, false).get();
  assert.equal(damaged.quietStart, "23:30");
  assert.equal(damaged.unreviewed, true);
});

test("first run is not done on a fresh install, and done for a store in use before it existed", () => {
  const dir = tempDir("os-settings-");
  const file = path.join(dir, "settings.json");
  assert.equal(createSettings(file, false).get().firstRunDone, false, "no settings file");
  assert.equal(createSettings(file, false).get().phoneInvited, false, "one invitation to come");
  writeFileSync(file, JSON.stringify({ quietStart: "22:00" }));
  assert.equal(createSettings(file, false).get().firstRunDone, true, "an older store's file");
  assert.equal(createSettings(file, false).get().phoneInvited, true, "no invitation there");
  writeFileSync(file, JSON.stringify({ firstRunDone: false }));
  assert.equal(createSettings(file, false).get().firstRunDone, false, "first run left unfinished");
});

test("an app found on the TV is not updated in the quiet hours before the person updated it once", async () => {
  const s = setup();
  s.apps.put({ ...s.apps.get("auto-app"), version: "" });
  await s.scheduler.tick(at(23, 45));
  assert.deepEqual(s.enqueued, []);
  // nor one signed with another key, ever: its update removes its data
  s.apps.put({ ...s.apps.get("auto-app"), version: "1.0.0", otherKey: true });
  await s.scheduler.tick(at(23, 45));
  assert.deepEqual(s.enqueued, []);
  s.apps.put({ ...s.apps.get("auto-app"), otherKey: undefined });
  await s.scheduler.tick(at(23, 45));
  assert.deepEqual(
    s.enqueued.map((job) => job.entryId),
    ["auto-app"]
  );
});
