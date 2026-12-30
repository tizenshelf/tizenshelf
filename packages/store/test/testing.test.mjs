import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fakeCatalog, moduleArtifact, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { packageIdFor } = require("@tizenshelf/core/dist/package-id.js");
const { createAppsStore } = require("../build/service/apps.js");
const { createTesting } = require("../build/service/testing.js");
const { readList, WAITING_BASE } = require("../build/service/waiting-list.js");

const github = (name) => readFileSync(new URL("fixtures/github/" + name, import.meta.url));
const API = "https://api.github.com/repos/tizenshelf/tizenshelf-catalog";
const MADE = "2026-12-22T00:00:00.000Z";
const SHOT = "ab".repeat(32);
// the start of a JPEG with a frame of 300 x 169
const JPEG = Buffer.from("ffd8ffc0000b0800a9012c010111", "hex");

function row(pull, id, change = {}) {
  const { entry } = moduleArtifact(id);
  const artifact = { ...entry.artifact, url: `https://registry.npmjs.org/${id}/-/a.tgz` };
  return {
    pull,
    title: "add " + id,
    author: "ann",
    opened: MADE,
    draft: false,
    commit: "1".repeat(40),
    id,
    change: "new",
    card: {
      findings: 2,
      kinds: { loopback: 2 },
      clamav: "clean",
      osv: "clean",
      yara: "no new match",
      emulator: "clean",
      emulatorKinds: {},
      virustotal: null,
      reasons: []
    },
    entry: { ...entry, artifact },
    ...change
  };
}
const listOf = (...apps) => ({ format: 1, made: MADE, left: 0, apps });

/** The place Testing with a network that answers `served`: a list, an error or a function. */
function place(served, { on = true, dir = tempDir("os-testing-") } = {}) {
  const s = { on, served, asked: [], events: [], now: Date.parse(MADE) + 60000, dir };
  s.apps = createAppsStore(dir + "/apps.json");
  s.catalog = fakeCatalog();
  s.version = "9.0";
  s.testing = createTesting({
    dir: dir + "/testing",
    now: () => new Date(s.now),
    settings: { get: () => ({ testing: s.on }) },
    apps: s.apps,
    catalog: s.catalog,
    trials: { adopt: () => {} },
    queue: { active: () => null },
    platformVersion: () => s.version,
    emit: (event) => s.events.push(event),
    log: () => {},
    fetch: async (url, max, onBytes, cancel, head) => {
      s.asked.push([url, head?.etag]);
      const answer = s.served[url];
      if (typeof answer === "function") return answer(head);
      if (answer === undefined) throw Object.assign(new Error("offline"), { code: "FETCH_FAILED" });
      if (url === WAITING_BASE + "waiting.json") head.told({ etag: '"1"' });
      return Buffer.isBuffer(answer) ? answer : Buffer.from(JSON.stringify(answer));
    }
  });
  return s;
}
const LIST = WAITING_BASE + "waiting.json";
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

test("while Testing is off nothing is read, fetched or shown", async () => {
  const s = place({ [LIST]: listOf(row(7, "new-app")) }, { on: false });
  await s.testing.refresh();
  const view = s.testing.view();
  assert.deepEqual([view.on, view.rows, view.computer.open], [false, [], false]);
  assert.deepEqual([s.asked, s.testing.entries(), s.testing.entry("try_7")], [[], [], null]);
  assert.equal(existsSync(s.dir + "/testing"), false);
  await assert.rejects(s.testing.open(7), { code: "TESTING_OFF" });
});

test("the list is asked for once in five minutes, and only when it changed", async () => {
  const s = place({ [LIST]: listOf(row(7, "new-app")) });
  await s.testing.refresh();
  await s.testing.refresh();
  assert.equal(s.asked.length, 1);
  const view = s.testing.view();
  assert.deepEqual([view.list.state, view.list.made], ["ok", MADE]);
  assert.equal(view.rows[0].entryId, "try_7");
  assert.equal(view.rows[0].app.name, "Demo");
  assert.deepEqual(view.rows[0].card.kinds, { loopback: 2 });
  assert.equal(view.rows[0].entry, undefined, "the page gets the whole entry when it opens it");
  s.now += 5 * 60000;
  s.served[LIST] = () => Promise.reject(Object.assign(new Error("same"), { code: "NOT_MODIFIED" }));
  await s.testing.refresh();
  assert.equal(s.asked[1][1], '"1"');
  assert.equal(s.testing.view().list.checked, new Date(s.now).toISOString());
});

test("without a new list the last one shows with its age, also after a restart", async () => {
  const first = place({ [LIST]: listOf(row(7, "new-app")) });
  await first.testing.refresh();
  const s = place({}, { dir: first.dir });
  await s.testing.refresh();
  assert.deepEqual([s.testing.view().list.state, s.testing.view().rows.length], ["old", 1]);
  assert.equal(s.asked.length, 1, "GitHub's API is not asked while there is a list");
  // a list that nobody makes any more is old too
  first.now += 13 * 3600000;
  assert.equal(first.testing.view().list.state, "old");
});

test("a server that says when to come back is not asked before", async () => {
  const s = place({ [LIST]: listOf(row(7, "new-app")) });
  await s.testing.refresh();
  s.now += 5 * 60000;
  s.served[LIST] = (head) => {
    head.told({ "retry-after": "3600" });
    return Promise.reject(Object.assign(new Error("429"), { code: "FETCH_FAILED" }));
  };
  await s.testing.refresh();
  s.now += 59 * 60000;
  await s.testing.refresh();
  assert.equal(s.asked.length, 2);
  s.now += 60000;
  await s.testing.refresh();
  assert.equal(s.asked.length, 3);
});

test("without any list GitHub's names show, and one app costs five requests", async () => {
  const head = "6f3618f62cbd18952c499cfbed8a61a15a507505";
  const card = (line) => [{ user: { type: "Bot" }, body: "x\n" + line + "\n" }];
  const search =
    "https://api.github.com/search/issues?per_page=100&q=repo:tizenshelf/tizenshelf-catalog+is:pr+is:open+label:needs-review";
  const comments = API + "/issues/142/comments?per_page=100";
  const s = place({
    [search]: github("search.json"),
    [API + "/pulls/142"]: github("pull-142.json"),
    [API + "/pulls/142/files"]: github("files-142.json"),
    [API + "/commits/" + head + "/status"]: github("status-142.json"),
    [comments]: card("privileges +0 · ClamAV clean · OSV clean"),
    [`https://raw.githubusercontent.com/tizenshelf/tizenshelf-catalog/${head}/apps/lumen.json`]:
      github("lumen.json")
  });
  await s.testing.refresh();
  assert.equal(s.testing.view().list.state, "names");
  assert.equal(s.testing.view().rows.length, 3);
  const asked = s.asked.length;
  assert.deepEqual(await s.testing.open(142), { id: "try_142" });
  assert.equal(s.asked.length - asked, 5);
  s.testing.check(s.testing.entry("try_142"));
  // a match in the card counts here as it does in the list
  s.served[comments] = card("privileges +0 · ClamAV **infected** · OSV clean");
  await s.testing.open(142);
  assert.throws(() => s.testing.check(s.testing.entry("try_142")), { code: "TRIAL_VIRUS" });
  // anybody can write a comment: a card that no bot wrote is none
  s.served[comments] = [{ user: { type: "User" }, body: "privileges +0 · ClamAV clean" }];
  await assert.rejects(s.testing.open(142), { code: "PULL_NOT_SCANNED" });
  const offline = place({});
  await offline.testing.refresh();
  assert.equal(offline.testing.view().list.state, "offline");
});

test("an app that must not be tried says why", async () => {
  const card = row(1, "x-app").card;
  const s = place({
    [LIST]: listOf(
      row(1, "app-one", { card: { ...card, clamav: "infected" } }),
      row(2, "app-two", { card: { ...card, clamav: "did not run" } }),
      row(3, "app-three", { card: { ...card, virustotal: { malicious: 1, suspicious: 0 } } }),
      row(4, "app-four", { card: null }),
      row(5, "app-five", { entry: { ...row(5, "app-five").entry, minTizen: "9.5" } }),
      row(6, "app-six", { entry: undefined, blocked: { code: "several", text: "x" } }),
      row(7, "app-seven"),
      row(8, "app-eight")
    )
  });
  s.catalog.revokedVersions.add("app-seven@1.0.0");
  await s.testing.refresh();
  const view = s.testing.view();
  assert.deepEqual(
    view.rows.map((r) => r.refused?.code),
    [
      "TRIAL_VIRUS",
      "TRIAL_VIRUS",
      "TRIAL_VIRUS",
      "TRIAL_VIRUS",
      "TRIAL_NEEDS_TIZEN",
      "TRIAL_BLOCKED",
      "TRIAL_WITHDRAWN",
      undefined
    ]
  );
  assert.deepEqual(view.rows[4].refused.args, { needs: "9.5", has: "9.0" });
  assert.equal(view.rows[5].blocked, "several");
  await s.testing.open(1);
  assert.throws(() => s.testing.check(s.testing.entry("try_1")), { code: "TRIAL_VIRUS" });
  await assert.rejects(s.testing.open(6), { code: "TRIAL_BLOCKED" });
  await assert.rejects(s.testing.open(99), { code: "TRIAL_GONE" });
});

test("a stranger's list is cut and checked", () => {
  const good = row(7, "new-app").entry;
  const shot = (host) => ({ url: `https://${host}/a.png`, sha256: SHOT, size: 9 });
  const { rows } = readList({
    ...listOf(
      row(7, "new-app", {
        title: "a\u202eb\nc" + "x".repeat(500),
        entry: {
          ...good,
          name: "N\u0000\u202e" + "n".repeat(500),
          icon: shot("tracker.example"),
          screenshots: [shot("tracker.example"), shot("raw.githubusercontent.com")]
        }
      }),
      row(7, "same-pull"),
      row(8, "new-app", { id: "../../etc" }),
      row(9, "far-app", {
        entry: {
          ...good,
          id: "far-app",
          artifact: { ...good.artifact, url: "https://evil.example/a" }
        }
      }),
      row(10, "big-app", { entry: { ...good, id: "big-app", description: "x".repeat(40000) } }),
      row(11, "pic-app", { picture: "../../token" }),
      { pull: "12" },
      null
    )
  });
  assert.deepEqual(
    rows.map((r) => [r.pull, r.blocked]),
    [
      [7, null],
      [8, "entry"],
      [9, "entry"],
      [10, "entry"],
      [11, null]
    ]
  );
  assert.equal(rows[0].title.length, 120);
  assert.match(rows[0].title, /^ab cx+$/);
  assert.match(rows[0].app.name, /^N n{78}$/);
  assert.equal(rows[0].entry.icon, undefined);
  assert.equal(rows[0].entry.screenshots.length, 1);
  assert.equal(rows[4].picture, null);
  for (const list of [null, [], { format: 2, apps: [] }, { format: 1 }]) {
    assert.throws(() => readList(list));
  }
});

test("a sentence of the check that names many addresses is kept whole", () => {
  const hosts = Array.from({ length: 12 }, (_, i) => `host-${String(i)}.sample-network.example`);
  const said = `The dynamic run reached hosts whose domains observedHosts does not list: ${hosts.join(", ")}.`;
  const reasons = [said, "x".repeat(50000)];
  const app = row(7, "new-app");
  const { rows } = readList(listOf({ ...app, card: { ...app.card, reasons } }));
  assert.equal(rows[0].card.reasons[0], said);
  assert.equal(rows[0].card.reasons[1].length, 2000, "a stranger's text has a bound");
});

test("small pictures are checked, kept by name and dropped with their app", async () => {
  const at = WAITING_BASE + "pictures/" + SHOT + ".jpg";
  const picture = "pictures/" + SHOT + ".jpg";
  const s = place({ [LIST]: listOf(row(7, "new-app", { picture })), [at]: JPEG });
  await s.testing.refresh();
  await settled();
  assert.deepEqual(s.testing.view().pictures, [SHOT]);
  assert.deepEqual(s.testing.picture(SHOT), JPEG);
  assert.equal(s.testing.picture("../list.json"), null);
  s.now += 5 * 60000;
  s.served[LIST] = listOf(row(8, "other-app"));
  await s.testing.refresh();
  await settled();
  assert.deepEqual(readdirSync(path.join(s.dir, "testing", "pictures")), []);
  // not a JPEG, too many bytes, too large a side
  const wide = Buffer.from(JPEG);
  wide.writeUInt16BE(301, 9);
  for (const bad of [Buffer.from("<svg>"), Buffer.concat([JPEG, Buffer.alloc(17000)]), wide]) {
    const t = place({ [LIST]: listOf(row(7, "new-app", { picture })), [at]: bad });
    await t.testing.refresh();
    await settled();
    assert.deepEqual(t.testing.view().pictures, []);
  }
});

test("what became of a pull request is asked once and kept", async () => {
  const s = place({
    [LIST]: listOf(row(7, "new-app")),
    [API + "/pulls/5"]: { state: "closed", merged_at: null, closed_at: MADE },
    [API + "/pulls/6"]: { state: "open" }
  });
  const trial = { author: "ann", id: "x", source: {}, sha256: "old" };
  for (const pull of [5, 6, 7]) {
    s.apps.put({ entryId: "try_" + pull, dev: true, trial: { ...trial, pull } });
  }
  await s.testing.refresh();
  await settled();
  assert.deepEqual(s.apps.get("try_5").trial.answer, { what: "closed", at: MADE });
  assert.equal(s.apps.get("try_6").trial.answer, undefined);
  assert.deepEqual(
    s.testing.view().apps.map((app) => app.update),
    [false, false, true],
    "the list has another build of the third"
  );
  s.testing.keep("try_5");
  assert.equal(s.apps.get("try_5").trial.kept, true);
  s.now += 5 * 60000;
  await s.testing.refresh();
  await settled();
  assert.equal(s.asked.filter(([url]) => url.endsWith("/pulls/5")).length, 1);
});

test("an approved app that the catalog has from another maker is told apart", async () => {
  const s = place({});
  const { entry } = moduleArtifact("new-app");
  const theirs = moduleArtifact("their-app").entry;
  const tried = (id, packageId, source) => {
    s.apps.put({
      entryId: id,
      packageId,
      dev: true,
      trial: { id: "new-app", author: "ann", pull: 7, source, sha256: "a" }
    });
  };
  const own = packageIdFor("new-app");
  tried("try_7", own, entry.source);
  tried("try_8", own, theirs.source);
  tried("try_9", "TsTryABCDE", entry.source);
  const apart = () => s.testing.view().apps.map((app) => app.apart);
  assert.deepEqual(apart(), [undefined, undefined, undefined], "the catalog has no such app yet");
  s.catalog.byId.set("new-app", { entry });
  assert.deepEqual(apart(), [undefined, "maker", "name"]);
});

test("a new build is not slipped in behind the one that was looked at", async () => {
  const s = place({ [LIST]: listOf(row(7, "new-app")) });
  await s.testing.refresh();
  await s.testing.open(7);
  const seen = s.testing.entry("try_7").artifact.sha256;
  const next = row(7, "new-app");
  next.entry.artifact.sha256 = "f".repeat(64);
  s.served[LIST] = listOf(next);
  s.now += 5 * 60000;
  await s.testing.refresh();
  assert.equal(s.testing.entry("try_7").artifact.sha256, seen);
  await s.testing.open(7);
  assert.equal(s.testing.entry("try_7").artifact.sha256, "f".repeat(64));
});
