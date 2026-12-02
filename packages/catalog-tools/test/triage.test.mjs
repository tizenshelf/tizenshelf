import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry, sigstore, tempDir, writeEntries } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { underReview, appOf, holdUnderReview, liveReports } = require("../dist/index.js");
const { main } = require("../dist/cli.js");

const NOW = new Date("2026-12-01T12:00:00Z");

const OLD = "2020-01-01T00:00:00Z";
const AT = "2026-12-01T00:00:00Z";
const rep = (app, author, authorCreatedAt = OLD) => ({
  app,
  author,
  authorCreatedAt,
  createdAt: AT
});
const listed = new Set(["alpha-app", "beta-app"]);

test("3 old accounts pause an app; 2 do not", () => {
  const two = [rep("alpha-app", "a"), rep("alpha-app", "b")];
  assert.deepEqual(underReview(two, listed, new Set()), []);
  assert.deepEqual(underReview([...two, rep("alpha-app", "c")], listed, new Set()), ["alpha-app"]);
});

test("one account counts once, however many reports", () => {
  const spam = ["x", "x", "X", "x"].map((a) => rep("alpha-app", a));
  assert.deepEqual(underReview(spam, listed, new Set()), []);
});

test("a flood of new accounts is ignored", () => {
  const flood = Array.from({ length: 50 }, (_, i) =>
    rep("alpha-app", "n" + i, "2026-11-20T00:00:00Z")
  );
  assert.deepEqual(underReview(flood, listed, new Set()), []);
});

test("one trusted reporter is enough, and a report for an unlisted app counts for nothing", () => {
  assert.deepEqual(
    underReview([rep("beta-app", "Boss", "2026-11-30T00:00:00Z")], listed, new Set(["boss"])),
    ["beta-app"]
  );
  assert.deepEqual(underReview([rep("ghost-app", "boss")], listed, new Set(["boss"])), []);
});

test("the app id is read from the issue form", () => {
  assert.equal(appOf("### App id\n\nalpha-app\n\n### Version\n\n1.0.0"), "alpha-app");
  assert.equal(appOf("nothing"), undefined);
  // A long run of blank lines takes linear time.
  assert.equal(appOf("### App id" + "\n".repeat(100000) + "!"), undefined);
});

const file = (id, tag) => ({
  path: id + ".json",
  data: Buffer.from(JSON.stringify(entry(id, { source: { ...entry(id).source, tag } })))
});

test("an entry under review keeps its published version; others and new entries move", () => {
  const published = { "alpha-app.json": file("alpha-app", "v1.0.0").data };
  const files = [file("alpha-app", "v2.0.0"), file("beta-app", "v2.0.0")];
  const held = holdUnderReview(files, ["alpha-app"], (p) => published[p]);
  assert.equal(JSON.parse(held[0].data).source.tag, "v1.0.0");
  assert.equal(JSON.parse(held[1].data).source.tag, "v2.0.0");
  // Never published before: it goes out as it is.
  assert.equal(holdUnderReview(files, ["alpha-app"], () => undefined)[0], files[0]);
});

test("publish holds back a version change under review", async () => {
  const dir = tempDir();
  const site = path.join(dir, "site");
  const say = async (...args) => {
    const errors = [];
    const original = console.error;
    console.error = (l) => errors.push(l);
    try {
      return { code: await main(args, () => {}), errors };
    } finally {
      console.error = original;
    }
  };
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const rollout = path.join(dir, "rollout.json");
  writeFileSync(rollout, JSON.stringify({ "alpha-app": { approvedBy: "human", mergedAt: AT } }));
  const underFile = path.join(dir, "under.json");
  writeFileSync(underFile, JSON.stringify({ ids: ["alpha-app"] }));
  const publish = (...extra) =>
    say(
      "publish",
      "--site",
      site,
      "--entries",
      entries,
      "--rollout",
      rollout,
      "--now",
      NOW.toISOString(),
      "--trust",
      sigstore.trustPath,
      "--cosign",
      sigstore.cosign,
      ...extra
    );
  const targets = (n) =>
    JSON.parse(readFileSync(path.join(site, `${n}.targets.json`), "utf8")).signed.targets;
  let result = await publish();
  assert.equal(result.code, 0, result.errors.join());
  const first = targets(1)["alpha-app.json"].hashes.sha256;
  // The app moves to a new version while it is under review.
  writeFileSync(
    path.join(entries, "alpha-app.json"),
    JSON.stringify(entry("alpha-app", { source: { ...entry("alpha-app").source, tag: "v2.0.0" } }))
  );
  result = await publish("--under-review", underFile);
  assert.equal(result.code, 0, result.errors.join());
  assert.equal(targets(2)["alpha-app.json"].hashes.sha256, first);
  result = await publish();
  assert.equal(result.code, 0, result.errors.join());
  assert.notEqual(targets(3)["alpha-app.json"].hashes.sha256, first);
});

test("an npm entry under review keeps its published version too", () => {
  const npmFile = (version) => ({
    path: "mod-app.json",
    data: Buffer.from(
      JSON.stringify({ source: { type: "npm", package: "mod-app", version, maintainers: [] } })
    )
  });
  const old = npmFile("1.0.0").data;
  assert.equal(holdUnderReview([npmFile("2.0.0")], ["mod-app"], () => old)[0].data, old);
  const same = npmFile("1.0.0");
  assert.equal(holdUnderReview([same], ["mod-app"], () => old)[0], same);
});

const issue = (app, login, extra = {}) => ({
  body: `### App id\n\n${app}\n`,
  created_at: AT,
  user: { login },
  ...extra
});

test("the live reports read every page of open report issues and each author's age once", async () => {
  const asked = [];
  const firstPage = [
    ...Array.from({ length: 97 }, () => issue("alpha-app", "a")),
    issue("alpha-app", "b"),
    issue("alpha-app", "c", { pull_request: {} }),
    { created_at: AT, user: { login: "d" } }
  ];
  const reports = await liveReports("me/catalog", async (url) => {
    asked.push(url);
    if (url.includes("/users/")) return { created_at: OLD };
    return url.endsWith("page=1") ? firstPage : [issue("beta-app", "b")];
  });
  assert.equal(reports.length, 99);
  assert.deepEqual(reports.at(-1), rep("beta-app", "b"));
  assert.deepEqual(asked, [
    "https://api.github.com/repos/me/catalog/issues?labels=report&state=open&per_page=100&page=1",
    "https://api.github.com/users/a",
    "https://api.github.com/users/b",
    "https://api.github.com/repos/me/catalog/issues?labels=report&state=open&per_page=100&page=2"
  ]);
});

test("the triage command writes the apps under review, from GitHub or from a stand-in", async () => {
  const dir = tempDir();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app", "beta-app"]);
  const out = path.join(dir, "under.json");
  const lines = [];
  const reports = ["a", "b", "c"].map((login) => rep("alpha-app", login));
  const args = ["triage", "--repo", "me/catalog", "--entries", entries, "--out", out];
  assert.equal(await main(args, (l) => lines.push(l), { reports }), 0);
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), { ids: ["alpha-app"] });
  const original = globalThis.fetch;
  globalThis.fetch = async (url) =>
    new Response(
      JSON.stringify(
        String(url).includes("/users/")
          ? { created_at: "2026-11-30T00:00:00Z" }
          : [issue("beta-app", "Boss")]
      )
    );
  try {
    assert.equal(await main([...args, "--trusted", " boss, ,x"], (l) => lines.push(l)), 0);
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), { ids: ["beta-app"] });
    assert.equal(await main(args, (l) => lines.push(l)), 0);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(lines, ["under review: alpha-app", "under review: beta-app", "under review: -"]);
  const error = console.error;
  const errors = [];
  console.error = (l) => errors.push(l);
  try {
    assert.equal(await main(["triage", "--entries", entries, "--out", out], () => {}), 1);
  } finally {
    console.error = error;
  }
  assert.deepEqual(errors, ["Give --repo exactly once"]);
});
