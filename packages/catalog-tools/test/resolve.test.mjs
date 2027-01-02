// The live sources: the JSON GET, git ls-remote and the resolver's refusal of answers it cannot read.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { entry, githubAt, tagRepo, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { httpJson, gitLsRemote, liveResolver } = require("../dist/index.js");

/** Runs `body` with `fetch` answering from `answer(url, init)`; returns every request it saw. */
async function withFetch(answer, body) {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    return answer(String(url), init);
  };
  try {
    await body();
  } finally {
    globalThis.fetch = original;
  }
  return seen;
}

test("httpJson reads JSON, sends the token to the GitHub API only, and refuses errors and floods", async () => {
  process.env.GITHUB_TOKEN = "secret";
  try {
    const seen = await withFetch(
      (url) => {
        if (url.endsWith("/missing")) return new Response("no", { status: 404 });
        if (url.endsWith("/huge")) return new Response(Buffer.alloc(4 * 1024 * 1024 + 1, 32));
        return new Response('{"ok":true}');
      },
      async () => {
        assert.deepEqual(await httpJson("https://api.github.com/repos/a/b"), { ok: true });
        assert.deepEqual(await httpJson("https://registry.npmjs.org/x"), { ok: true });
        await assert.rejects(
          httpJson("https://api.github.com/missing"),
          /^Error: https:\/\/api\.github\.com\/missing answered 404$/
        );
        await assert.rejects(httpJson("https://registry.npmjs.org/huge"), /sent too much/);
      }
    );
    assert.equal(seen[0].init.headers.authorization, "Bearer secret");
    assert.equal(seen[1].init.headers.authorization, undefined);
    assert.ok(seen.every((request) => request.init.signal instanceof AbortSignal));
  } finally {
    delete process.env.GITHUB_TOKEN;
  }
  const seen = await withFetch(
    () => new Response("[]"),
    () => httpJson("https://api.github.com/x")
  );
  assert.equal(seen[0].init.headers.authorization, undefined);
});

test("git ls-remote gives the peeled commit of an annotated tag, the commit of a plain one", () => {
  const base = tempDir();
  const repo = tagRepo(base);
  githubAt(base);
  assert.notEqual(repo.annotated, repo.head);
  assert.equal(gitLsRemote("owner/name", "v1"), repo.head);
  assert.equal(gitLsRemote("owner/name", "v2"), repo.head);
  assert.equal(gitLsRemote("owner/name", "v3"), undefined);
});

test("the default resolver asks over HTTP and git", async () => {
  const base = tempDir();
  const repo = tagRepo(base);
  githubAt(base);
  const source = { type: "github-tag", repo: "owner/name", ownerId: 7, tag: "v2", commit: "x" };
  await withFetch(
    () => new Response('{"owner":{"id":7}}'),
    async () => {
      assert.deepEqual(await liveResolver().resolve(entry("tag-app", { source })), {
        ownerId: 7,
        commit: repo.head
      });
    }
  );
});

test("the resolver refuses answers it cannot read and leaves out facts that are not given", async () => {
  const answers = new Map();
  const resolver = liveResolver({
    get: async (url) => {
      if (!answers.has(url)) throw new Error("unexpected " + url);
      return answers.get(url);
    },
    lsRemote: () => undefined
  });
  const github = entry("demo-app");
  const npm = entry("npm-app", {
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "npm-app", version: "1.0.0", maintainers: [] }
  });
  const tag = entry("tag-app", {
    source: { type: "github-tag", repo: "example/tag-app", ownerId: 1, tag: "v1", commit: "c" }
  });
  const repoUrl = "https://api.github.com/repos/example/demo-app";
  const releaseUrl = `${repoUrl}/releases/tags/v1.0.0`;
  const latestUrl = `${repoUrl}/releases/latest`;

  answers.set(repoUrl, []);
  await assert.rejects(resolver.resolve(github), /the repository is not what was expected/);
  answers.set(repoUrl, { owner: null });
  await assert.rejects(resolver.resolve(github), /the owner is not what was expected/);
  answers.set(repoUrl, { owner: { id: "1234" } });
  await assert.rejects(resolver.resolve(github), /the owner id is missing/);
  answers.set(repoUrl, { owner: { id: 1234 } });

  answers.set(releaseUrl, { assets: "none" });
  await assert.rejects(resolver.resolve(github), /has no file demo-app\.wgt/);
  answers.set(releaseUrl, { assets: [{ name: "demo-app.wgt" }] });
  await assert.rejects(resolver.resolve(github), /browser_download_url is missing/);
  // A digest GitHub writes in another form, and a size that is not a number, are not facts.
  answers.set(releaseUrl, {
    assets: [
      { name: "demo-app.wgt", browser_download_url: "https://d/a", digest: "md5:x", size: "1" }
    ]
  });
  assert.deepEqual(await resolver.resolve(github), { ownerId: 1234, assetUrl: "https://d/a" });

  // npm without a maintainers list has none; a maintainer without a name is refused.
  const versionUrl = "https://registry.npmjs.org/npm-app/1.0.0";
  answers.set(versionUrl, { dist: { tarball: "https://t", integrity: "sha512-x" } });
  assert.deepEqual(await resolver.resolve(npm), {
    tarballUrl: "https://t",
    integrity: "sha512-x",
    maintainers: []
  });
  answers.set(versionUrl, { dist: { tarball: "https://t", integrity: "i" }, maintainers: [{}] });
  await assert.rejects(resolver.resolve(npm), /a maintainer name is missing/);

  const npmLatest = "https://registry.npmjs.org/npm-app/latest";
  answers.set(npmLatest, { version: "2.0.0", dist: { tarball: "https://t2", integrity: "i2" } });
  assert.deepEqual((await resolver.latest(npm)).source.maintainers, []);

  answers.set("https://api.github.com/repos/example/tag-app", { owner: { id: 1 } });
  const tagsUrl = "https://api.github.com/repos/example/tag-app/tags?per_page=1";
  answers.set(tagsUrl, { message: "Not Found" });
  await assert.rejects(resolver.latest(tag), /the newest tag is not what was expected/);
  answers.set(tagsUrl, []);
  await assert.rejects(resolver.latest(tag), /the newest tag is not what was expected/);

  // A latest release with no list of files has nothing to offer; a missing digest is left out.
  answers.set(latestUrl, { tag_name: "v2.0.0" });
  await assert.rejects(
    resolver.latest(github),
    /the latest release `v2\.0\.0` has no file `demo-app\.wgt`\. Its files: none\./
  );
  const bare = entry("demo-app", {
    source: { ...github.source, tag: "v1.0.0", asset: "demo-app" }
  });
  answers.set(latestUrl, {
    tag_name: "v2.0.0",
    assets: [
      { name: "notes.txt", browser_download_url: "https://d/notes" },
      { name: "demo-app", browser_download_url: "https://d/bin" }
    ]
  });
  const latest = await resolver.latest(bare);
  assert.deepEqual(latest, {
    source: {
      type: "github-release",
      repo: "example/demo-app",
      ownerId: 1234,
      tag: "v2.0.0",
      asset: "demo-app"
    },
    artifactUrl: "https://d/bin"
  });
});

test("a release without the expected file is an error that names its files, not another file", async () => {
  const files = (...names) =>
    liveResolver({
      get: async (url) =>
        url.endsWith("/releases/latest")
          ? {
              tag_name: "v2.0.0",
              assets: names.map((name) => ({ name, browser_download_url: `https://d/${name}` }))
            }
          : { owner: { id: 1234 } }
    });
  const github = entry("demo-app", {
    source: { ...entry("demo-app").source, tag: "v1.0.0", asset: "Demo-1.0.0.wgt" }
  });
  assert.equal(
    (await files("Demo-kids-2.0.0.wgt", "Demo-2.0.0.wgt").latest(github)).source.asset,
    "Demo-2.0.0.wgt"
  );
  await assert.rejects(files("Demo-kids-2.0.0.wgt", "Demo-beta.wgt").latest(github), {
    message:
      "the latest release `v2.0.0` has no file `Demo-2.0.0.wgt`. " +
      "Its files: `Demo-kids-2.0.0.wgt`, `Demo-beta.wgt`."
  });
  // File names are another project's text: one line, and not all of a long list.
  await assert.rejects(files("a\n::error::b", "c", "d", "e", "f", "g", "h").latest(github), {
    message:
      "the latest release `v2.0.0` has no file `Demo-2.0.0.wgt`. " +
      "Its files: `a ::error::b`, `c`, `d`, `e`, `f` and 2 more."
  });
  // A project that is not listed yet has no name to expect: its first widget is taken.
  const first = await files("notes.txt", "Demo-beta.wgt").latest(github, "any widget");
  assert.equal(first.source.asset, "Demo-beta.wgt");
  await assert.rejects(files("notes.txt").latest(github, "any widget"), /has no \.wgt file/);
});
