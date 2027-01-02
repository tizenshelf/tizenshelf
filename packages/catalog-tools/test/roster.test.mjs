import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  buildRoster,
  guessCategory,
  proposalBody,
  refreshEntry,
  gitBlobId,
  imageAddresses,
  linkedRepos,
  oneLine
} = require("../dist/index.js");

const NOW = new Date("2026-12-12T00:00:00Z");
const sha = (data) => createHash("sha256").update(data).digest("hex");

function png(width, height, bytes = 40) {
  const data = Buffer.alloc(bytes);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write("IHDR", 12, "ascii");
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

const config = `<?xml version="1.0"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://x.invalid/a" version="1.0.0">
  <tizen:application id="TsDemo0001.App" package="TsDemo0001" required_version="4.0"/>
  <name>Good TV</name>
  <icon src="./img/icon.png"/>
  <access origin="https://api.example.invalid" subdomains="true"/>
  <tizen:privilege name="http://tizen.org/privilege/internet"/>
</widget>`;

const repo = (name, extra = {}) => ({
  nameWithOwner: name,
  isFork: false,
  isArchived: false,
  description: "A <b>player</b> for your [own](https://x.invalid) videos\nand `more`",
  homepageUrl: null,
  stargazerCount: 7,
  owner: { databaseId: 42 },
  licenseInfo: { spdxId: "MIT" },
  releases: {
    nodes: [
      {
        tagName: "v1.0.0",
        publishedAt: "2026-12-02T00:00:00Z",
        isDraft: false,
        isPrerelease: false,
        releaseAssets: { nodes: [{ name: "app.wgt" }] }
      }
    ]
  },
  ...extra
});

test("every app the searches find gets a verdict, and a clean one an entry with its pictures", async () => {
  const icon = png(512, 512);
  const shot = png(1920, 1080);
  const facts = {
    "own/good-tv": repo("own/good-tv"),
    "own/forked": repo("own/forked", { isFork: true }),
    "own/nolicence": repo("own/nolicence", { licenseInfo: null }),
    "own/listed": repo("own/listed"),
    "own/pending": repo("own/pending"),
    "own/refused": repo("own/refused"),
    "own/a-heavy": repo("own/a-heavy"),
    "own/b-heavy": repo("own/b-heavy"),
    "own/c-heavy": repo("own/c-heavy"),
    "own/sources": repo("own/sources", { releases: { nodes: [] } }),
    "own/later": repo("own/later")
  };
  const readme =
    "![badge](https://img.shields.io/x.svg) ![home](docs/home.png) ![logo](docs/logo.png)";
  const get = async (url) => {
    if (url.includes("/search/repositories"))
      return url.includes("page=1") && url.includes("topic%3Atizen&")
        ? { items: Object.keys(facts).map((full_name) => ({ full_name })) }
        : { items: [] };
    if (url.endsWith("/repos/Apps2Samsung/tizen-community-packages/readme"))
      return { content: Buffer.from("[x](https://github.com/own/good-tv)").toString("base64") };
    if (url.endsWith("/readme") && url.includes("own/good-tv"))
      return { content: Buffer.from(readme).toString("base64"), path: "README.md" };
    if (url.endsWith("/readme")) return { content: "" };
    if (url.includes("/commits?per_page=1")) return [{ sha: "c".repeat(40) }];
    if (url.includes("/git/trees/v1.0.0"))
      return {
        tree: [{ type: "blob", path: "res/icon.png", sha: gitBlobId(icon), size: icon.length }]
      };
    if (url.includes("/-/v1/search"))
      return url.includes("from=0") && url.includes("keywords%3Atizenbrew&")
        ? { objects: [{ package: { name: "not-a-module", date: "2026-12-01" } }] }
        : { objects: [] };
    if (url.includes("registry.npmjs.org/not-a-module/latest")) return { license: "MIT" };
    throw new Error(`${url} answered 404`);
  };
  const files = {
    "own/good-tv": new Map([
      ["config.xml", Buffer.from(config)],
      ["img/icon.png", icon],
      ["index.html", Buffer.from("<html></html>")]
    ]),
    "own/a-heavy": new Map([
      ["config.xml", Buffer.from(config)],
      ["a.js", Buffer.from('require("child_process").exec("x")')]
    ])
  };
  files["own/b-heavy"] = files["own/c-heavy"] = files["own/a-heavy"];
  const pictures = {
    "https://raw.githubusercontent.com/own/good-tv/v1.0.0/res/icon.png": icon,
    [`https://raw.githubusercontent.com/own/good-tv/${"c".repeat(40)}/docs/home.png`]: shot,
    [`https://raw.githubusercontent.com/own/good-tv/${"c".repeat(40)}/docs/logo.png`]: png(600, 600)
  };
  const entries = tempDir();
  const apps = path.join(entries, "apps");
  mkdirSync(apps);
  writeFileSync(
    path.join(apps, "listed-tv.json"),
    JSON.stringify(
      entry("listed-tv", {
        source: {
          type: "github-release",
          repo: "Own/Listed",
          ownerId: 1,
          tag: "v1",
          asset: "a.wgt"
        }
      })
    )
  );
  const { roster, proposals } = await buildRoster(
    {
      entriesDir: apps,
      pulls: [{ number: 150, open: true, id: "pending", upstream: "own/pending" }],
      refused: { "own/refused": "Clone of a listed app" },
      now: NOW,
      maxProposals: 1
    },
    {
      get,
      graphql: async (query) =>
        Object.fromEntries(
          [...query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)].map(
            ([, alias, o, n]) => [alias, facts[`${o}/${n}`]]
          )
        ),
      getBytes: async (url, max) => {
        const data = url in pictures ? pictures[url] : Buffer.from(url);
        if (data.length > max) throw new Error("too large");
        return data;
      },
      resolver: {
        resolve: async () => ({}),
        latest: async ({ source }, file) => ({
          source: { ...source, ownerId: 42, tag: "v1.0.0", asset: file && "app.wgt" },
          artifactUrl: `https://github.com/${source.repo}/releases/download/v1.0.0/app.wgt`,
          released: "2026-12-02"
        })
      },
      unpack: async (data) =>
        files[data.toString().split("/").slice(3, 5).join("/")] ?? files["own/good-tv"],
      sleep: async () => {},
      log: () => {}
    }
  );
  const verdicts = Object.fromEntries(
    roster.rows.map((row) => [row.upstream, `${row.verdict}: ${row.reason}`])
  );
  assert.deepEqual(verdicts, {
    "own/forked": "no: A fork of another repository",
    "own/good-tv": "propose: Passes the rules and the static scan",
    // Apps with a finding go to a person too, at most two a run, apart from the clean ones.
    "own/a-heavy":
      "propose: The static scan found child-process: proposed for a person to read the code",
    "own/b-heavy":
      "propose: The static scan found child-process: proposed for a person to read the code",
    "own/c-heavy": "later: Waits for the next run: at most 2 a run whose code a person reads first",
    "own/later": "later: Waits for the next run: at most 1 a run",
    "own/listed": "listed: The catalog lists it",
    "own/nolicence":
      "no: No open-source licence that GitHub recognises (none); a person can read it",
    "own/pending": "open: Pull request #150",
    "own/refused": "no: Clone of a listed app"
  });
  // A repository without a .wgt and an npm package without packageType are search hits, not apps.
  assert.equal(roster.searched.hits, 12);
  const heavy = proposals.find((p) => p.entry.id === "a-heavy");
  assert.match(
    proposalBody(heavy.entry, heavy.facts),
    /\n\n\*\*Read the code first\.\*\* The static scan found `child-process`;/
  );
  const good = proposals.find((p) => p.entry.id === "good-tv").entry;
  assert.equal(good.summary, "A player for your own videos and more");
  assert.equal(good.category, "video");
  assert.equal(good.license, "MIT");
  assert.equal(good.minTizen, "4.0");
  assert.deepEqual(good.icon, {
    url: "https://raw.githubusercontent.com/own/good-tv/v1.0.0/res/icon.png",
    sha256: sha(icon),
    size: icon.length
  });
  // The badge is on another host, the square logo is not a screen: one project screenshot.
  assert.deepEqual(good.screenshots, [
    {
      url: `https://raw.githubusercontent.com/own/good-tv/${"c".repeat(40)}/docs/home.png`,
      sha256: sha(shot),
      size: shot.length,
      by: "project"
    }
  ]);
  assert.match(
    good.description,
    /^Good TV is a Tizen web app by own\. TizenShelf lists version v1\.0\.0/
  );
});

test("the daily cap takes the likeliest apps first: stars and a recent release, not the name", async () => {
  // As on 2026-12-16: a 76-star Steam Link client came after small repositories by name.
  const old = { nodes: [{ ...repo("x").releases.nodes[0], publishedAt: "2025-06-01T00:00:00Z" }] };
  const facts = {
    "aaa/tictactoe": repo("aaa/tictactoe", { stargazerCount: 0 }),
    "bbb/stale-but-starred": repo("bbb/stale-but-starred", { stargazerCount: 20, releases: old }),
    "pebeto/tizen-steam-link": repo("pebeto/tizen-steam-link", { stargazerCount: 76 })
  };
  const entries = tempDir();
  const { roster } = await buildRoster(
    { entriesDir: entries, pulls: [], refused: {}, now: NOW, maxProposals: 1 },
    {
      get: async (url) => {
        if (url.includes("/search/repositories"))
          return url.includes("page=1") && url.includes("topic%3Atizen&")
            ? { items: Object.keys(facts).map((full_name) => ({ full_name })) }
            : { items: [] };
        if (url.includes("/-/v1/search")) return { objects: [] };
        if (url.endsWith("/readme")) return {};
        throw new Error(`${url} answered 404`);
      },
      graphql: async (query) =>
        Object.fromEntries(
          [...query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)].map(
            ([, alias, o, n]) => [alias, facts[`${o}/${n}`]]
          )
        ),
      getBytes: async (url) => Buffer.from(url),
      resolver: {
        resolve: async () => ({}),
        latest: async ({ source }, file) => ({
          source: { ...source, ownerId: 42, tag: "v1.0.0", asset: file && "app.wgt" },
          artifactUrl: `https://github.com/${source.repo}/releases/download/v1.0.0/app.wgt`
        })
      },
      unpack: async () => new Map([["config.xml", Buffer.from(config)]]),
      sleep: async () => {},
      log: () => {}
    }
  );
  const verdicts = Object.fromEntries(roster.rows.map((row) => [row.upstream, row.verdict]));
  assert.deepEqual(verdicts, {
    "aaa/tictactoe": "later",
    "bbb/stale-but-starred": "later",
    "pebeto/tizen-steam-link": "propose"
  });
});

test("a game that never says the word is still a game", () => {
  // The name and summary of catalog pull request #202, which was offered as a tool.
  assert.equal(guessCategory("Tic Tac Toe TV Tic Tac Toe TV (Tizen / Samsung TV)"), "games");
});

test("image addresses resolve inside the repository at the commit read, other hosts are left out", () => {
  const c = "c".repeat(40);
  assert.deepEqual(
    imageAddresses(
      '![a](shots/one.png) <img src="../x.png"> <img width=3 src="/top.jpg"> ' +
        "![b](https://github.com/o/r/blob/main/s%201.png) ![c](https://raw.githubusercontent.com/z/y/main/p.png) " +
        "![d](https://evil.invalid/p.png) ![e](javascript:alert(1))",
      "o/r",
      c,
      "docs"
    ),
    [
      `https://raw.githubusercontent.com/o/r/${c}/docs/shots/one.png`,
      `https://raw.githubusercontent.com/o/r/${c}/s%201.png`,
      "https://raw.githubusercontent.com/z/y/main/p.png",
      `https://raw.githubusercontent.com/o/r/${c}/x.png`,
      `https://raw.githubusercontent.com/o/r/${c}/top.jpg`
    ]
  );
});

test("a repository link loses .git and the dots that end a sentence", () => {
  assert.deepEqual(
    linkedRepos("See https://github.com/own/tv-app.git and https://github.com/own/other..."),
    ["own/tv-app", "own/other"]
  );
});

test("the pull request text carries no markup from outside", () => {
  const listed = {
    ...entry("good-tv"),
    name: "**Bold** [x](https://evil.invalid)",
    summary: "`code` <img src=x> @someone",
    privileges: ["http://tizen.org/privilege/internet"],
    screenshots: [
      { url: "https://x.invalid/1.png", sha256: "d".repeat(64), size: 9, by: "tizenshelf" }
    ]
  };
  const body = proposalBody(listed, {
    upstream: "o/r",
    stars: 3,
    scanRules: ["eval", "<b>"],
    icon: "nonsense",
    summaryFromProject: true
  });
  assert.doesNotMatch(body, /evil\.invalid|<img|<b>|@someone/);
  assert.match(body, /^\*\*Bold x\*\* `good-tv`: code @ someone\n/);
  assert.match(body, /\| Privileges \| `internet` \|/);
  assert.match(body, /\| Static scan \| `eval` \|/);
  assert.match(body, /!\[1: made by TizenShelf in the emulator\]\(https:\/\/x\.invalid\/1\.png\)/);
  assert.equal(oneLine(`a${String.fromCharCode(0x2028)}b\u0000c`, 10), "a b c");
});

test("an entry the search did not find gets the table without the search's claims", () => {
  const body = proposalBody(
    entry("hand-tv", { icon: { url: "https://x.invalid/i.png", sha256: "a".repeat(64), size: 9 } }),
    {}
  );
  assert.match(body, /\| Source \| GitHub `example\/hand-tv`, `v1\.0\.0` \|/);
  assert.match(body, /\| Category \| tools \|/);
  assert.match(body, /\| Icon \| pinned in the entry \|/);
  assert.doesNotMatch(body, /Static scan|daily search|summary/);
});

test("a thin entry gets the fields the tools make; what it installs and what a person wrote stay", async () => {
  const icon = png(512, 512);
  const shots = [png(1920, 1080, 41), png(1920, 1080, 42)];
  const pkg = Buffer.from("package");
  const thin = {
    ...entry("thin-tv", {
      description: "Written by a person.",
      effects: ["home-network", "listens"]
    }),
    artifact: { url: "https://example.invalid/thin.wgt", sha256: sha(pkg), size: pkg.length },
    screenshots: [{ url: "https://example.invalid/own.png", sha256: "d".repeat(64), size: 9 }]
  };
  const withService = config.replace(
    "</widget>",
    '<tizen:service id="TsDemo0001.Svc"><tizen:content src="service.js"/></tizen:service></widget>'
  );
  const c = "c".repeat(40);
  const served = {
    [thin.artifact.url]: pkg,
    "https://raw.githubusercontent.com/example/thin-tv/v1.0.0/icon.png": icon,
    [`https://raw.githubusercontent.com/example/thin-tv/${c}/a.png`]: shots[0],
    [`https://raw.githubusercontent.com/example/thin-tv/${c}/b.png`]: shots[1]
  };
  const out = await refreshEntry(thin, {
    get: async (url) => {
      if (url.endsWith("/commits?per_page=1")) return [{ sha: c }];
      if (url.endsWith("/readme"))
        return {
          content: Buffer.from("![a](a.png) ![b](b.png)").toString("base64"),
          path: "README.md"
        };
      if (url.includes("/git/trees/"))
        return { tree: [{ type: "blob", path: "icon.png", sha: "x", size: icon.length }] };
      if (url.endsWith("/repos/example/thin-tv")) return { license: { spdx_id: "GPL-3.0" } };
      if (url.endsWith("/releases/tags/v1.0.0")) return { body: "## New\n* <b>Faster</b> start" };
      throw new Error(`${url} answered 404`);
    },
    getBytes: async (url) => served[url],
    unpack: async () => new Map([["config.xml", Buffer.from(withService)]])
  });
  assert.deepEqual(out.artifact, thin.artifact);
  // What the scan finds in the package replaces the list; only the dynamic run sees the home network.
  assert.deepEqual(out.effects, ["home-network", "service"]);
  assert.equal(out.changes, "New\n- Faster start");
  assert.equal(out.description, "Written by a person.");
  assert.equal(out.license, "GPL-3.0-only");
  assert.equal(out.icon.sha256, sha(icon));
  assert.deepEqual(
    out.screenshots.map((s) => s.url.split("/").pop()),
    ["own.png", "a.png", "b.png"]
  );
});
