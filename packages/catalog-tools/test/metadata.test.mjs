import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry, sigstore, tempDir, writeEntries } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const tools = require("../dist/index.js");

const NOW = new Date("2026-12-01T12:00:00Z");

// An empty site, and what publish and resign sign with: the tests' local Sigstore.
async function newSite(dir = tempDir()) {
  const signers = { signer: sigstore.signer, trust: sigstore.trust };
  return { dir, site: path.join(dir, "site"), signers };
}

function readJson(...parts) {
  return JSON.parse(readFileSync(path.join(...parts), "utf8"));
}

function fetchFromDir(site) {
  return async (url) => {
    try {
      return readFileSync(path.join(site, url.slice("https://m.example/".length)));
    } catch {
      return null;
    }
  };
}

async function refresh(site, state) {
  return core.refreshCatalog({
    mirrors: ["https://m.example/", "https://m.example/"],
    fetch: fetchFromDir(site),
    trust: sigstore.trust,
    state: state ?? { timestampVersion: 0, targetsVersion: 0 },
    now: NOW
  });
}

/** One target of the site as the TV reads it, as text. */
async function target(site, name) {
  const data = await core.fetchTarget({
    mirrors: ["https://m.example/", "https://m.example/"],
    fetch: fetchFromDir(site),
    catalog: await refresh(site),
    path: name
  });
  return data.toString("utf8");
}

test("publish writes the metadata and content-addressed entry files", async () => {
  const { dir, site, signers } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app", "beta-app"]);
  const result = await tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers });
  assert.deepEqual([result.targets, result.timestamp], [1, 1]);
  const names = readdirSync(site).sort();
  assert.deepEqual(names, ["1.targets.json", "targets", "timestamp.json"]);
  const targets = readJson(site, "1.targets.json").signed.targets;
  assert.deepEqual(Object.keys(targets), ["alpha-app.json", "beta-app.json"]);
  for (const [name, info] of Object.entries(targets)) {
    const file = path.join(site, "targets", `${info.hashes.sha256}.${name}`);
    assert.equal(readFileSync(file).length, info.length);
  }
  // Each document carries its Sigstore bundle, over the canonical JSON of its signed part.
  const timestamp = readJson(site, "timestamp.json");
  const data = Buffer.from(core.canonicalJson(timestamp.signed));
  assert.equal(
    core.verifyBundle(timestamp.bundle, data, sigstore.trustedRoot, core.CATALOG_SIGNERS).identity,
    core.CATALOG_SIGNERS.identities[0]
  );
});

test("publish lists the verified badge only when it sees the rebuild and the dynamic run pass", async () => {
  const { dir, site, signers } = await newSite();
  const apps = path.join(dir, "apps");
  const recipe = {
    image: "node@sha256:" + "a".repeat(64),
    steps: ["npm run build"],
    output: "out/a.wgt"
  };
  const subject = entry("alpha-app", { badge: "verified", build: recipe });
  writeEntries(apps, ["alpha-app"]);
  writeFileSync(path.join(apps, "alpha-app.json"), JSON.stringify(subject));
  const dynamic = {
    entryId: "alpha-app",
    artifactSha256: subject.artifact.sha256,
    clean: true,
    findings: [],
    perClock: [0, 30, 90, 365].map((offsetDays) => ({
      offsetDays,
      hosts: [],
      cpuMs: 1,
      loaded: true
    }))
  };
  const proof = { rebuild: { status: "equal", authorConfirmed: true }, dynamic };
  const publish = (verification) =>
    tools.publish({ entriesDir: apps, siteDir: site, now: NOW, ...signers, verification });
  const refused = (verification, pattern) => assert.rejects(publish(verification), pattern);
  // The entry's own flags (author.confirmed is true here) are not the proof.
  await refused(undefined, /no verification result/);
  await refused(
    { "alpha-app": { ...proof, rebuild: { status: "different", authorConfirmed: true } } },
    /not come out equal/
  );
  await refused(
    { "alpha-app": { ...proof, rebuild: { status: "equal", authorConfirmed: false } } },
    /no author confirmation/
  );
  await refused(
    { "alpha-app": { ...proof, dynamic: { ...dynamic, artifactSha256: "f".repeat(64) } } },
    /another entry or artifact/
  );
  const bomb = { ...dynamic, findings: [{ kind: "crash", offsetDays: 0, detail: "x" }] };
  await refused({ "alpha-app": { ...proof, dynamic: bomb } }, /dynamic run was not clean/);
  writeFileSync(
    path.join(apps, "alpha-app.json"),
    JSON.stringify({ ...subject, build: undefined })
  );
  await refused({ "alpha-app": proof }, /no build recipe/);
  writeFileSync(path.join(apps, "alpha-app.json"), JSON.stringify(subject));
  assert.equal((await publish({ "alpha-app": proof })).targets, 1);
});

test("the TV client accepts what publish wrote, and downloads the entries", async () => {
  const { dir, site, signers } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app", "beta-app"]);
  await tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers });
  const catalog = await refresh(site);
  assert.deepEqual(Object.keys(catalog.targets), ["alpha-app.json", "beta-app.json"]);
  const data = await core.fetchTarget({
    mirrors: ["https://m.example/", "https://m.example/"],
    fetch: fetchFromDir(site),
    catalog,
    path: "beta-app.json"
  });
  assert.equal(core.validateEntry(JSON.parse(data.toString("utf8"))).id, "beta-app");
});

test("republishing bumps every version, and resign alone bumps only the timestamp", async () => {
  const { dir, site, signers } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  await tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers });
  const second = await tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers });
  assert.deepEqual([second.targets, second.timestamp], [2, 2]);
  const result = await tools.resign({
    siteDir: site,
    now: new Date(NOW.getTime() + 12 * 3600000),
    ...signers
  });
  assert.deepEqual(result, { timestamp: 3 });
  const timestamp = readJson(site, "timestamp.json");
  assert.equal(timestamp.signed.version, 3);
  assert.equal(timestamp.signed.meta["targets.json"].version, 2);
  assert.equal(readdirSync(site).filter((name) => name.endsWith(".targets.json")).length, 2);
  const catalog = await refresh(site);
  assert.equal(catalog.state.timestampVersion, 3);
  assert.equal(catalog.state.targetsVersion, 2);
  // A client that saw version 4 refuses to go back to 3.
  const old = { ...catalog.state, timestampVersion: 4 };
  await assert.rejects(refresh(site, old), { code: "ROLLBACK" });
});

test("the expiries are the ones the design sets", async () => {
  const { dir, site, signers } = await newSite();
  await tools.publish({
    entriesDir: writeEntries(path.join(dir, "apps"), ["alpha-app"]),
    siteDir: site,
    now: NOW,
    ...signers
  });
  const hours = (file) =>
    (Date.parse(readJson(site, file).signed.expires) - NOW.getTime()) / 3600000;
  assert.equal(hours("1.targets.json"), 90 * 24);
  assert.equal(hours("timestamp.json"), 24);
});

test("publish refuses entries that are invalid or named after something else", async () => {
  const { dir, site, signers } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  writeFileSync(path.join(entries, "other.json"), JSON.stringify(entry("alpha-app")));
  await assert.rejects(
    tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers }),
    /named alpha-app\.json/
  );
  writeFileSync(
    path.join(entries, "other.json"),
    JSON.stringify({ ...entry("other"), badge: "gold" })
  );
  await assert.rejects(
    tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers }),
    {
      code: "ENTRY_INVALID"
    }
  );
});

async function publishedSite(ids = ["alpha-app"]) {
  const site = await newSite();
  const entries = writeEntries(path.join(site.dir, "apps"), ids);
  await tools.publish({ entriesDir: entries, siteDir: site.site, now: NOW, ...site.signers });
  return { ...site, entries };
}

test("a site that already has metadata is only signed over once it verifies", async () => {
  const { site, entries, signers } = await publishedSite();
  // Someone with write access plants a timestamp signed under another Sigstore.
  const stranger = tools.localSigstore();
  const planted = JSON.parse(readFileSync(path.join(site, "timestamp.json"), "utf8"));
  planted.signed.version = 99;
  planted.bundle = stranger.sign(Buffer.from(core.canonicalJson(planted.signed)));
  writeFileSync(path.join(site, "timestamp.json"), JSON.stringify(planted));
  await assert.rejects(
    tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers }),
    /does not verify/
  );
  await assert.rejects(tools.resign({ siteDir: site, now: NOW, ...signers }), /does not verify/);
});

test("a site that lost a file it names is not signed over", async () => {
  const { site, entries, signers } = await publishedSite();
  rmSync(path.join(site, "1.targets.json"));
  await assert.rejects(
    tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers }),
    /does not verify/
  );
});

test("an npm entry is pinned by its version: a revoked one is left out", async () => {
  const { dir, site, signers } = await newSite();
  const entries = path.join(dir, "apps");
  const mod = entry("mod-app", {
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "mod-app", version: "2.0.0", maintainers: ["a"] }
  });
  writeEntries(entries, []);
  writeFileSync(path.join(entries, "mod-app.json"), JSON.stringify(mod));
  const revocations = path.join(dir, "revocations.json");
  const revoke = (version) =>
    writeFileSync(
      revocations,
      JSON.stringify({ revoked: [{ id: "mod-app", versions: [version], reason: "r" }] })
    );
  const publish = () =>
    tools.publish({
      entriesDir: entries,
      siteDir: site,
      now: NOW,
      ...signers,
      revocationsPath: revocations
    });
  revoke("2.0.0");
  await publish();
  assert.deepEqual(Object.keys((await refresh(site)).targets), ["revocations.json"]);
  revoke("1.0.0");
  await publish();
  assert.ok("mod-app.json" in (await refresh(site)).targets);
});

test("a signer whose bundle does not verify for the catalog's workflow writes nothing", async () => {
  const { dir, site } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const scan =
    "https://github.com/tizenshelf/tizenshelf-catalog/.github/workflows/scan.yml@refs/heads/main";
  const wrong = (data) => Promise.resolve(sigstore.sign(data, { identity: scan }));
  await assert.rejects(
    tools.publish({
      entriesDir: entries,
      siteDir: site,
      now: NOW,
      signer: wrong,
      trust: sigstore.trust
    }),
    { code: "WRONG_SIGNER" }
  );
  assert.deepEqual(
    readdirSync(site).filter((name) => name.endsWith(".json")),
    []
  );
});

test("old targets behind a newly signed timestamp are not signed over", async () => {
  const { site, entries, signers } = await publishedSite();
  await tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers });
  // Point the timestamp (validly signed, as a hijacked workflow could) at targets 1 with a high version.
  const targets1 = readFileSync(path.join(site, "1.targets.json"));
  const forged = await tools.buildTimestamp(
    { version: 50, now: NOW, targetsVersion: 1, targetsData: targets1 },
    signers.signer,
    signers.trust
  );
  writeFileSync(path.join(site, "timestamp.json"), tools.serialize(forged));
  const result = await tools.resign({ siteDir: site, now: NOW, ...signers });
  // What was verified is what is signed on: version 51, over targets 1 as the site really holds it.
  assert.deepEqual(result, { timestamp: 51 });
  assert.equal(readJson(site, "timestamp.json").signed.meta["targets.json"].version, 1);
});

test("the rollout stamp is written by publish, never taken from the entry", async () => {
  const { dir, site, signers } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const file = path.join(entries, "alpha-app.json");
  const proposed = JSON.parse(readFileSync(file, "utf8"));
  proposed.rollout = { approvedBy: "human", mergedAt: "2001-01-01T00:00:00Z" };
  writeFileSync(file, JSON.stringify(proposed));
  const stamp = { "alpha-app": { approvedBy: "auto", mergedAt: "2026-12-01T09:00:00Z" } };
  await tools.publish({ entriesDir: entries, siteDir: site, now: NOW, ...signers, rollout: stamp });
  const published = readdirSync(path.join(site, "targets")).find((name) =>
    name.endsWith(".alpha-app.json")
  );
  const entryOut = JSON.parse(readFileSync(path.join(site, "targets", published), "utf8"));
  assert.deepEqual(entryOut.rollout, stamp["alpha-app"]);
  await assert.rejects(
    tools.publish({
      entriesDir: entries,
      siteDir: path.join(dir, "again"),
      now: NOW,
      ...signers,
      rollout: {}
    }),
    /no rollout stamp/
  );
});

// A catalog repository with one entry, and commits by a person or the bot at a given time.
async function rolloutRepo() {
  const { execFileSync } = await import("node:child_process");
  const repo = tempDir();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" };
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"], { env });
  writeEntries(path.join(repo, "apps"), ["some-app"]);
  const file = path.join(repo, "apps", "some-app.json");
  const commit = (who, date, change) => {
    if (change) writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, "utf8")))));
    const [name, email] =
      who === "bot"
        ? ["catalog-bot", "1+catalog-bot@users.noreply.github.com"]
        : ["A Person", "person@example.invalid"];
    execFileSync("git", ["-C", repo, "add", "apps"], { env });
    execFileSync("git", ["-C", repo, "commit", "-q", "-m", "x", "--date", date], {
      env: {
        ...env,
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: name,
        GIT_COMMITTER_EMAIL: email,
        GIT_COMMITTER_DATE: date
      }
    });
    return execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  };
  const stamp = (now, approvals) =>
    tools.stampRollout({ repoDir: repo, entriesDir: "apps", bot: "catalog-bot", now, approvals })[
      "some-app"
    ];
  return { commit, stamp };
}
const bump = (tag) => (e) => ({ ...e, source: { ...e.source, tag } });
const pictures = (e) => ({
  ...e,
  description: "Better words.",
  screenshots: [{ url: "https://example.invalid/home.png", sha256: "b".repeat(64), size: 9 }]
});

test("a picture fixed on an auto-merged version keeps it auto, on its own clock", async () => {
  const { commit, stamp } = await rolloutRepo();
  commit("person", "2026-11-01T10:00:00Z");
  commit("bot", "2026-12-01T00:00:00Z", bump("v2.0.0"));
  commit("person", "2026-12-01T06:00:00Z", pictures);
  const staged = stamp(NOW);
  // still the bot's version, from the bot's merge: no TV gets it sooner
  assert.equal(staged.approvedBy, "auto");
  assert.equal(staged.mergedAt, "2026-12-01T00:00:00Z");
  // the version everyone has is the person's, shown with today's pictures and words
  assert.deepEqual(staged.settled.rollout, {
    approvedBy: "human",
    mergedAt: "2026-11-01T10:00:00Z"
  });
  assert.equal(staged.settled.entry.source.tag, "v1.0.0");
  assert.equal(staged.settled.entry.description, "Better words.");
  assert.equal(staged.settled.entry.screenshots[0].sha256, "b".repeat(64));
  // a picture taken away is gone from the earlier version too
  commit("person", "2026-12-01T07:00:00Z", (e) => {
    delete e.screenshots;
    return e;
  });
  assert.equal(stamp(NOW).settled.entry.screenshots, undefined);
  assert.equal(stamp(NOW).mergedAt, "2026-12-01T00:00:00Z");
  // three days after the bot's merge it has reached everyone, picture fixes or not
  assert.equal(stamp(new Date("2026-12-04T00:00:00Z")).settled, undefined);
});

test("a person's version bump or permission change is a new approval; the bot's picture change is not", async () => {
  const { commit, stamp } = await rolloutRepo();
  commit("person", "2026-11-01T10:00:00Z");
  commit("bot", "2026-11-02T00:00:00Z", pictures);
  assert.deepEqual(stamp(NOW), { approvedBy: "human", mergedAt: "2026-11-01T10:00:00Z" });
  commit("person", "2026-11-03T00:00:00Z", bump("v3.0.0"));
  assert.deepEqual(stamp(NOW), { approvedBy: "human", mergedAt: "2026-11-03T00:00:00Z" });
  commit("bot", "2026-11-04T00:00:00Z", bump("v4.0.0"));
  commit("person", "2026-11-05T00:00:00Z", (e) => ({ ...e, hosts: ["example.org"] }));
  assert.deepEqual(stamp(NOW), { approvedBy: "human", mergedAt: "2026-11-05T00:00:00Z" });
  // the split itself: what the store shows, the catalog's bookkeeping, and the rest
  const one = entry("some-app");
  assert.deepEqual(Object.keys(core.installedPart(pictures({ ...one, staged: one }))).sort(), [
    "artifact",
    "author",
    "badge",
    "debugStart",
    "hosts",
    "id",
    "kind",
    "minTizen",
    "privileges",
    "source"
  ]);
});

test("a version the owner approved reaches everyone at once, whoever wrote it; any other waits", async () => {
  const { commit, stamp } = await rolloutRepo();
  const bump = (n) => (e) => ({ ...e, source: { ...e.source, tag: `v${n}.0.0` } });
  const human = { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" };
  const auto = { ...human, approvedBy: "auto" };
  commit("person", "2026-11-01T10:00:00Z");
  // published before approvals were read: keeps its stamp, and no list changes it
  const since = commit("bot", "2026-12-01T00:00:00Z", bump(2));
  for (const commits of [[], [since]])
    assert.equal(stamp(NOW, { since, commits }).approvedBy, "auto");
  const first = { since, commits: [] };
  // the bot's, merged by the owner
  const byBot = commit("bot", "2026-12-01T00:00:00Z", bump(3));
  assert.deepEqual(stamp(NOW, { since, commits: [byBot] }), human);
  // the same with nobody's approval, or somebody else's
  const { settled, ...waits } = stamp(NOW, first);
  assert.deepEqual(waits, auto);
  assert.equal(settled.entry.source.tag, entry("some-app").source.tag);
  assert.equal(stamp(NOW, { since, commits: ["f".repeat(40)] }).approvedBy, "auto");
  // what the commit says about itself approves nothing: a person's name as author and committer
  const forged = commit("person", "2026-12-01T00:00:00Z", (e) => ({
    ...bump(4)(e),
    rollout: human
  }));
  assert.equal(stamp(NOW, { since, commits: [byBot] }).approvedBy, "auto");
  assert.equal(stamp(NOW, { since, commits: [byBot] }).settled.entry.source.tag, "v3.0.0");
  assert.equal(stamp(NOW, { since, commits: [forged] }).approvedBy, "human");
  // nor do the effects the tools found in the same version
  const effects = commit("person", "2026-12-01T00:00:00Z", (e) => ({ ...e, effects: ["service"] }));
  assert.equal(stamp(NOW, { since, commits: [byBot, effects] }).approvedBy, "auto");
  // an approved picture does not approve the version under it
  const picture = commit("person", "2026-12-01T00:00:00Z", (e) => ({ ...e, summary: "Shown." }));
  assert.equal(stamp(NOW, { since, commits: [byBot, picture] }).approvedBy, "auto");
  assert.throws(() => stamp(NOW, { since: "f".repeat(40), commits: [] }));
});

test("stampRollout reads the merge time and the bot from git history", async () => {
  const { execFileSync } = await import("node:child_process");
  const repo = tempDir();
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], {
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" }
    });
  git("init", "-q", "-b", "main");
  writeEntries(path.join(repo, "apps"), ["human-app", "bot-app"]);
  const commit = (name, email, date, ...files) => {
    git("add", ...files);
    execFileSync(
      "git",
      [
        "-C",
        repo,
        "-c",
        `user.name=${name}`,
        "-c",
        `user.email=${email}`,
        "commit",
        "-q",
        "-m",
        "x",
        "--date",
        date
      ],
      {
        // The author env of whoever runs the tests would win over user.name: set it here.
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: name,
          GIT_AUTHOR_EMAIL: email,
          GIT_COMMITTER_DATE: date,
          GIT_CONFIG_GLOBAL: "/dev/null"
        }
      }
    );
  };
  commit("A Person", "person@example.invalid", "2026-11-01T10:00:00Z", "apps/human-app.json");
  commit(
    "catalog-bot",
    "1+catalog-bot@users.noreply.github.com",
    "2026-11-20T08:30:00Z",
    "apps/bot-app.json"
  );
  // A file that is not an entry has no rollout.
  writeFileSync(path.join(repo, "apps", "README.md"), "notes");
  const stamps = tools.stampRollout({ repoDir: repo, entriesDir: "apps", bot: "catalog-bot" });
  assert.deepEqual(stamps, {
    "bot-app": { approvedBy: "auto", mergedAt: "2026-11-20T08:30:00Z" },
    "human-app": { approvedBy: "human", mergedAt: "2026-11-01T10:00:00Z" }
  });
  writeFileSync(path.join(repo, "apps", "new-app.json"), "{}");
  assert.throws(
    () => tools.stampRollout({ repoDir: repo, entriesDir: "apps", bot: "catalog-bot" }),
    /no commit/
  );
  rmSync(path.join(repo, "apps", "new-app.json"));
  // The bot updates the human-approved app: until that reaches every TV, the earlier version
  // stays listed and the update is staged.
  const before = readFileSync(path.join(repo, "apps", "human-app.json"), "utf8");
  const updated = {
    ...JSON.parse(before),
    source: { ...JSON.parse(before).source, tag: "v2.0.0" }
  };
  writeFileSync(path.join(repo, "apps", "human-app.json"), JSON.stringify(updated));
  commit(
    "catalog-bot",
    "1+catalog-bot@users.noreply.github.com",
    "2026-12-01T00:00:00Z",
    "apps/human-app.json"
  );
  const staged = tools.stampRollout({
    repoDir: repo,
    entriesDir: "apps",
    bot: "catalog-bot",
    now: NOW
  });
  assert.deepEqual(staged["human-app"], {
    approvedBy: "auto",
    mergedAt: "2026-12-01T00:00:00Z",
    settled: {
      entry: JSON.parse(before),
      rollout: { approvedBy: "human", mergedAt: "2026-11-01T10:00:00Z" }
    }
  });
  // three days on, the update has reached everyone: nothing is staged
  const out = tools.stampRollout({
    repoDir: repo,
    entriesDir: "apps",
    bot: "catalog-bot",
    now: new Date("2026-12-04T00:00:00Z")
  });
  assert.equal(out["human-app"].settled, undefined);
  // publish lists the earlier version at the top, the update as its staged version
  const { dir, site, signers } = await newSite();
  await tools.publish({
    entriesDir: path.join(repo, "apps"),
    siteDir: site,
    now: NOW,
    ...signers,
    rollout: staged
  });
  const listed = core.validateEntry(JSON.parse(await target(site, "human-app.json")));
  assert.equal(listed.source.tag, "v1.0.0");
  assert.deepEqual(listed.rollout, { approvedBy: "human", mergedAt: "2026-11-01T10:00:00Z" });
  assert.equal(listed.staged.source.tag, "v2.0.0");
  assert.equal(listed.staged.rollout.approvedBy, "auto");
  // a revoked earlier version is not listed again: the update stands alone, held back
  const revocations = path.join(dir, "revocations.json");
  writeFileSync(
    revocations,
    JSON.stringify({ revoked: [{ id: "human-app", versions: ["v1.0.0"], reason: "broken" }] })
  );
  await tools.publish({
    entriesDir: path.join(repo, "apps"),
    siteDir: site,
    now: NOW,
    ...signers,
    rollout: staged,
    revocationsPath: revocations
  });
  const alone = core.validateEntry(JSON.parse(await target(site, "human-app.json")));
  assert.equal(alone.source.tag, "v2.0.0");
  assert.equal(alone.staged, undefined);
  // a revoked update is not listed: the version everyone has stays, whichever list names it
  const update = path.join(repo, "apps", "human-app.json");
  const publishWith = (list, own) => {
    writeFileSync(revocations, JSON.stringify({ revoked: list }));
    writeFileSync(update, JSON.stringify({ ...updated, ...own }));
    return tools.publish({
      entriesDir: path.join(repo, "apps"),
      siteDir: site,
      now: NOW,
      ...signers,
      rollout: staged,
      revocationsPath: revocations
    });
  };
  const versions = ["v2.0.0"];
  for (const given of [
    [[{ id: "human-app", versions, reason: "bad" }], {}],
    [[], { revoked: { versions, reason: "bad" } }]
  ]) {
    await publishWith(...given);
    const kept = core.validateEntry(JSON.parse(await target(site, "human-app.json")));
    assert.equal(kept.source.tag, "v1.0.0");
    assert.equal(kept.staged, undefined);
    // the signed list names it, so a TV that has it says so
    const list = core.readRevocations(await target(site, "revocations.json"));
    assert.equal(core.revocationReason({ id: "human-app" }, "v2.0.0", list), "bad");
  }
});

test("revocations.json is published as a signed target, the client reads it, and a revoked version is left out", async () => {
  const { dir, site, signers } = await newSite();
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const revocations = path.join(dir, "revocations.json");
  writeFileSync(
    revocations,
    JSON.stringify({ revoked: [{ id: "alpha-app", versions: ["v0.9.0"], reason: "stole data" }] })
  );
  await tools.publish({
    entriesDir: entries,
    siteDir: site,
    now: NOW,
    ...signers,
    revocationsPath: revocations
  });
  const catalog = await refresh(site);
  assert.ok("revocations.json" in catalog.targets);
  const data = await core.fetchTarget({
    mirrors: ["https://m.example/", "https://m.example/"],
    fetch: fetchFromDir(site),
    catalog,
    path: "revocations.json"
  });
  const list = core.readRevocations(data);
  const alpha = core.validateEntry(
    JSON.parse(readFileSync(path.join(entries, "alpha-app.json"), "utf8"))
  );
  assert.equal(core.isRevoked(alpha, "v0.9.0", list), true);
  assert.equal(core.isRevoked(alpha, "v1.0.0", list), false);
  // A revoked version stops no publish: its entry is left out, and the list says why.
  writeFileSync(
    revocations,
    JSON.stringify({ revoked: [{ id: "alpha-app", versions: ["v1.0.0"], reason: "r" }] })
  );
  await tools.publish({
    entriesDir: entries,
    siteDir: site,
    now: NOW,
    ...signers,
    revocationsPath: revocations
  });
  assert.deepEqual(Object.keys((await refresh(site)).targets), ["revocations.json"]);
  writeFileSync(revocations, "not json");
  await assert.rejects(
    tools.publish({
      entriesDir: entries,
      siteDir: site,
      now: NOW,
      ...signers,
      revocationsPath: revocations
    }),
    { code: "REVOCATIONS_INVALID" }
  );
  writeFileSync(revocations, '{"revoked":[]}');
  writeFileSync(
    path.join(entries, "alpha-app.json"),
    JSON.stringify({
      ...JSON.parse(readFileSync(path.join(entries, "alpha-app.json"), "utf8")),
      revoked: { versions: ["v1.0.0"], reason: "r" }
    })
  );
  await tools.publish({
    entriesDir: entries,
    siteDir: site,
    now: NOW,
    ...signers,
    revocationsPath: revocations
  });
  assert.deepEqual(Object.keys((await refresh(site)).targets), ["revocations.json"]);
});

test("resign keeps the catalog from expiring: timestamp every time, targets when they run low", async () => {
  const { site, signers } = await publishedSite();
  const at = (days, hours = 0) => new Date(NOW.getTime() + days * 86400000 + hours * 3600000);
  const sign = (when) => tools.resign({ siteDir: site, now: when, ...signers });
  assert.deepEqual(await sign(at(0, 12)), { timestamp: 2 });
  assert.deepEqual(await sign(at(1)), { timestamp: 3 });
  // The targets (90 days) have fewer than 30 left from day 60: they are re-signed.
  assert.deepEqual(await sign(at(61)), { timestamp: 4, targets: 2 });
  assert.deepEqual(await sign(at(62)), { timestamp: 5 });
  // After a long outage, with every expiry in the past, the site is still signed on.
  assert.deepEqual(await sign(at(300)), { timestamp: 6, targets: 3 });
  const catalog = await core.refreshCatalog({
    mirrors: ["https://m.example/", "https://m.example/"],
    fetch: fetchFromDir(site),
    trust: sigstore.trust,
    state: { timestampVersion: 0, targetsVersion: 0 },
    now: at(300)
  });
  assert.deepEqual(Object.keys(catalog.targets), ["alpha-app.json"]);
  assert.equal(catalog.state.targetsVersion, 3);
  await assert.rejects(
    tools.resign({ siteDir: path.join(tempDir(), "empty"), now: NOW, ...signers }),
    /nothing published/
  );
});
