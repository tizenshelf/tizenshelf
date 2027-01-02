import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { sigstore, tempDir, writeEntries } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { discover, validateCommunity, idFor, liveFinder } = require("../dist/index.js");
const { main } = require("../dist/cli.js");

const NOW = new Date("2026-12-01T12:00:00Z");
const AT = "2026-12-01T00:00:00Z";
const npm = (name, version) => ({ type: "npm", package: name, version, maintainers: [] });
const cand = (id, version = "1.0.0") => ({ id, name: id, summary: "s", source: npm(id, version) });

function deps(candidates, { latest = {}, scans = {} } = {}) {
  const log = [];
  return {
    log,
    finder: { search: async () => candidates },
    resolver: {
      resolve: async () => ({}),
      latest: async (e, file) => {
        assert.equal(file, "any widget");
        const id = e.source.package;
        if (latest[id] instanceof Error) throw latest[id];
        return {
          source: npm(id, latest[id] ?? "1.0.0"),
          artifactUrl: `https://example.invalid/${id}.tgz`
        };
      }
    },
    download: async () => Buffer.from("file"),
    unpack: async () => new Map([["index.js", Buffer.from(scans.code ?? "var a = 1;")]]),
    logLine: (l) => log.push(l)
  };
}
const run = (previous, listed, d) =>
  discover(previous, new Set(listed), NOW, { ...d, log: d.logLine });

test("a new candidate is scanned and listed, without a badge", async () => {
  const { list, added } = await run(undefined, [], deps([cand("alpha-app")]));
  assert.deepEqual(added, ["alpha-app"]);
  assert.equal(list.entries[0].artifact.size, 4);
  assert.equal(list.entries[0].scan.findings, 0);
  validateCommunity(JSON.parse(JSON.stringify(list)));
  assert.equal("badge" in list.entries[0], false);
});

test("a denied id, GitHub repository or npm package is never listed, even when listed before", async () => {
  const first = (await run(undefined, [], deps([cand("alpha-app"), cand("beta-app")]))).list;
  const d = { ...deps([cand("alpha-app"), cand("beta-app")]), denied: new Set(["alpha-app"]) };
  const { list, removed } = await run(first, [], d);
  assert.deepEqual(
    list.entries.map((e) => e.id),
    ["beta-app"]
  );
  assert.deepEqual(removed, ["alpha-app"]);
  const byPackage = { ...deps([cand("beta-app")]), denied: new Set([npm("beta-app").package]) };
  assert.deepEqual((await run(undefined, [], byPackage)).list.entries, []);
});

test("an unchanged version is not downloaded or scanned again; a new one is", async () => {
  const first = (await run(undefined, [], deps([cand("alpha-app")]))).list;
  let downloads = 0;
  const d = deps([cand("alpha-app")]);
  d.download = async () => ((downloads += 1), Buffer.from("x"));
  assert.deepEqual((await run(first, [], d)).changed, []);
  assert.equal(downloads, 0);
  const moved = await run(first, [], {
    ...d,
    resolver: deps([], { latest: { "alpha-app": "2.0.0" } }).resolver
  });
  assert.deepEqual(moved.changed, ["alpha-app"]);
  assert.equal(downloads, 1);
});

test("an upstream that answers 404 or leaves the search is dropped; another failure keeps the row", async () => {
  const first = (
    await run(undefined, [], deps([cand("alpha-app"), cand("beta-app"), cand("gamma-app")]))
  ).list;
  const d = deps([cand("alpha-app"), cand("beta-app")], {
    latest: {
      "alpha-app": new Error("https://x answered 404"),
      "beta-app": new Error("timeout")
    }
  });
  const next = await run(first, [], d);
  assert.deepEqual(next.removed.sort(), ["alpha-app", "gamma-app"]);
  assert.deepEqual(
    next.list.entries.map((e) => e.id),
    ["beta-app"]
  );
});

test("a list that did not change keeps its date", async () => {
  const first = (await run(undefined, [], deps([cand("alpha-app")]))).list;
  const later = await discover(first, new Set(), new Date("2027-01-01T00:00:00Z"), {
    ...deps([cand("alpha-app")]),
    log: () => {}
  });
  assert.equal(later.list.generatedAt, first.generatedAt);
});

test("an app the catalog lists is not a community app", async () => {
  const { list } = await run(undefined, ["alpha-app"], deps([cand("alpha-app")]));
  assert.deepEqual(list.entries, []);
});

test("findings are summarised and ids are made from names", async () => {
  const { list } = await run(
    undefined,
    [],
    deps([cand("alpha-app")], { scans: { code: "eval(atob('x'))" } })
  );
  assert.ok(list.entries[0].scan.findings > 0);
  assert.equal(idFor("@Scope/My_App"), "scope-my-app");
  assert.equal(idFor("x"), undefined);
  assert.equal(idFor("--My--App--"), "my-app");
  assert.equal(idFor("a".repeat(38) + "-b"), "a".repeat(38));
});

test("validateCommunity refuses a badge and a plain http address", () => {
  const ok = {
    id: "alpha-app",
    name: "a",
    summary: "s",
    artifact: { url: "https://a/b", sha256: "a".repeat(64), size: 1 },
    scan: { privileges: [] }
  };
  validateCommunity({ version: 1, entries: [ok] });
  assert.throws(() => validateCommunity({ version: 1, entries: [{ ...ok, badge: "reviewed" }] }));
  assert.throws(() =>
    validateCommunity({
      version: 1,
      entries: [{ ...ok, artifact: { ...ok.artifact, url: "http://a" } }]
    })
  );
});

test("publish signs community.json", async () => {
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
  const community = path.join(dir, "community.json");
  const list = (await run(undefined, [], deps([cand("gamma-app")]))).list;
  writeFileSync(community, JSON.stringify(list));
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
  let result = await publish("--community", community);
  assert.equal(result.code, 0, result.errors.join());
  assert.ok(targets(1)["community.json"]);
});

test("the live finder proposes repositories by topic and npm packages by keyword", async () => {
  const asked = [];
  const repo = (full_name, extra = {}) => ({
    full_name,
    name: full_name.split("/")[1],
    description: "d".repeat(200),
    owner: { id: 5 },
    ...extra
  });
  const finder = liveFinder(async (url) => {
    asked.push(url);
    if (url.includes("topic:tizenbrew-module")) {
      return {
        items: [
          repo("me/good-app"),
          repo("me/forked-app", { fork: true }),
          repo("me/old-app", { archived: true }),
          repo("me/orphan-app", { owner: null }),
          repo("_/_"),
          repo("me/plain-app", { description: null })
        ]
      };
    }
    if (url.includes("topic:")) return {};
    return {
      objects: [
        { package: { name: "@me/mod-one", version: "1.2.3", description: 7 } },
        { package: { name: "!", version: "1.0.0" } }
      ]
    };
  });
  const found = await finder.search();
  assert.deepEqual(asked, [
    "https://api.github.com/search/repositories?q=topic:tizenbrew-module&per_page=100",
    "https://api.github.com/search/repositories?q=topic:tizen-tv-app&per_page=100",
    "https://registry.npmjs.org/-/v1/search?text=keywords:tizenbrew&size=250"
  ]);
  assert.deepEqual(
    found.map((item) => item.id),
    ["me-good-app", "me-plain-app", "me-mod-one"]
  );
  // Text a repository writes about itself is cut short; what is not text becomes nothing.
  assert.equal(found[0].summary, "d".repeat(120));
  assert.equal(found[1].summary, "");
  assert.equal(found[2].summary, "");
  assert.deepEqual(found[0].source, {
    type: "github-release",
    repo: "me/good-app",
    ownerId: 5,
    tag: "v0",
    asset: "app.wgt"
  });
  assert.deepEqual(found[2].source, {
    type: "npm",
    package: "@me/mod-one",
    version: "1.2.3",
    maintainers: []
  });
  assert.deepEqual(await liveFinder(async () => ({})).search(), []);
});

test("a download that does not match GitHub's digest or npm's integrity is not listed", async () => {
  const gh = (id, tag) => ({
    id,
    name: id,
    summary: "s",
    source: { type: "github-release", repo: "me/" + id, ownerId: 1, tag, asset: "a.wgt" }
  });
  const sha = createHash("sha256").update("file").digest("hex");
  const integrity = "sha256-" + createHash("sha256").update("file").digest("base64");
  const answers = {
    "zeta-app": { sha256: sha },
    "alpha-app": { sha256: "0".repeat(64) },
    "beta-app": { integrity: "sha256-AAAA" },
    "delta-app": { integrity }
  };
  const d = deps([
    gh("zeta-app", "v1"),
    gh("alpha-app", "v1"),
    gh("beta-app", "v1"),
    gh("delta-app", "v1")
  ]);
  d.resolver = {
    latest: async (e) => {
      const id = e.source.repo.slice(3);
      if (id === "gamma-app") throw "rate limited";
      return { source: e.source, artifactUrl: "https://d/" + id, ...answers[id] };
    }
  };
  const first = await run(undefined, [], d);
  assert.deepEqual(first.added, ["zeta-app", "delta-app"]);
  // Sorted by id whatever order the search gave.
  assert.deepEqual(
    first.list.entries.map((item) => item.id),
    ["delta-app", "zeta-app"]
  );
  assert.deepEqual(d.log, [
    "alpha-app: the download does not match the digest GitHub lists",
    "beta-app: the download does not match npm's integrity string"
  ]);
  // A GitHub source is compared by its tag; a failure that is not an Error is still logged.
  const again = deps([gh("zeta-app", "v1"), gh("gamma-app", "v1")]);
  again.resolver = d.resolver;
  const second = await run(first.list, [], again);
  assert.deepEqual(second.changed, []);
  assert.deepEqual(second.removed, ["delta-app"]);
  assert.deepEqual(again.log, ["gamma-app: rate limited"]);
});

test("the discover command needs only the network: search, resolve, download, unpack, scan", async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, "package"));
  writeFileSync(path.join(dir, "package", "package.json"), '{"name":"mod-one"}');
  writeFileSync(path.join(dir, "package", "index.js"), "fetch('https://api.example.com/x');");
  const tgz = path.join(dir, "mod.tgz");
  execFileSync("tar", ["-czf", tgz, "-C", dir, "package"]);
  const tarball = readFileSync(tgz);
  const integrity = "sha512-" + createHash("sha512").update(tarball).digest("base64");
  const pages = {
    "https://registry.npmjs.org/-/v1/search?text=keywords:tizenbrew&size=250": {
      objects: [
        { package: { name: "mod-one", version: "1.0.0" } },
        { package: { name: "mod-gone", version: "1.0.0" } }
      ]
    },
    "https://registry.npmjs.org/mod-one/latest": {
      version: "1.0.0",
      dist: { tarball: "https://registry.npmjs.org/mod-one/-/mod-one-1.0.0.tgz", integrity }
    }
  };
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url === "https://registry.npmjs.org/mod-one/-/mod-one-1.0.0.tgz")
      return new Response(tarball);
    if (new URL(String(url)).host === "api.github.com") return new Response('{"items":[]}');
    if (pages[url]) return new Response(JSON.stringify(pages[url]));
    return new Response("", { status: 404 });
  };
  const entries = writeEntries(path.join(dir, "apps"), ["alpha-app"]);
  const previous = path.join(dir, "previous.json");
  writeFileSync(previous, JSON.stringify({ version: 1, generatedAt: AT, entries: [] }));
  const out = path.join(dir, "community.json");
  const lines = [];
  const errors = [];
  const error = console.error;
  console.error = (line) => errors.push(line);
  try {
    const args = ["discover", "--entries", entries, "--previous", previous, "--out", out];
    assert.equal(await main([...args, "--now", NOW.toISOString()], (l) => lines.push(l)), 0);
    assert.equal(
      await main(["discover", "--entries", entries, "--previous", out, "--out", out], (l) =>
        lines.push(l)
      ),
      0
    );
    assert.equal(await main(["discover", "--entries", entries, "--out", out], () => {}), 0);
    const deny = path.join(dir, "deny.json");
    writeFileSync(deny, JSON.stringify(["mod-one"]));
    const denied = path.join(dir, "denied.json");
    assert.equal(
      await main(["discover", "--entries", entries, "--deny", deny, "--out", denied], () => {}),
      0
    );
    assert.deepEqual(JSON.parse(readFileSync(denied, "utf8")).entries, []);
    assert.equal(await main(["discover", "--entries", entries], () => {}), 1);
  } finally {
    globalThis.fetch = original;
    console.error = error;
  }
  assert.deepEqual(lines, [
    "community: 1 listed, added mod-one, changed -, removed -",
    "community: 1 listed, added -, changed -, removed -"
  ]);
  const list = validateCommunity(JSON.parse(readFileSync(out, "utf8")));
  // The scan ran on the files inside the downloaded tarball.
  assert.deepEqual(list.entries[0].scan.hosts, ["api.example.com"]);
  assert.equal(list.entries[0].artifact.sha256, createHash("sha256").update(tarball).digest("hex"));
  assert.match(
    errors[0],
    /^mod-gone: https:\/\/registry\.npmjs\.org\/mod-gone\/latest answered 404$/
  );
  assert.deepEqual(errors.slice(-1), ["Give --out exactly once"]);
});

test("validateCommunity refuses what is not a version 1 list", () => {
  for (const bad of [null, {}, { version: 2, entries: [] }, { version: 1, entries: {} }]) {
    assert.throws(() => validateCommunity(bad), /not a version 1 list/);
  }
});
