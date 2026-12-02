// The upstream watch: what counts as a change, and that an outage is not one.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry, tempDir, writeEntries } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { upstreamChanges, watchEntries } = require("../dist/index.js");
const { main } = require("../dist/cli.js");

const release = entry("rel-app");
const tag = entry("tag-app", {
  source: {
    type: "github-tag",
    repo: "example/tag-app",
    ownerId: 7,
    tag: "v1",
    commit: "e".repeat(40)
  }
});
const npm = entry("npm-app", {
  source: { type: "npm", package: "p", version: "1.0.0", maintainers: ["a", "b"] },
  artifact: { url: "https://registry.example.invalid/p.tgz", sha256: "a".repeat(64), size: 1 }
});

const sameRelease = {
  ownerId: 1234,
  assetUrl: release.artifact.url,
  assetSha256: release.artifact.sha256
};
const sameTag = { ownerId: 7, commit: "e".repeat(40) };
const sameNpm = { tarballUrl: npm.artifact.url, maintainers: ["b", "a"] };

test("facts that still match are no change, whatever the order of maintainers", () => {
  assert.deepEqual(upstreamChanges(release, sameRelease), []);
  assert.deepEqual(upstreamChanges(tag, sameTag), []);
  assert.deepEqual(upstreamChanges(npm, sameNpm), []);
  // No digest listed by GitHub: nothing to compare.
  assert.deepEqual(upstreamChanges(release, { ...sameRelease, assetSha256: undefined }), []);
});

test("a repository moved to a new owner is a change, for every GitHub source", () => {
  assert.deepEqual(upstreamChanges(release, { ...sameRelease, ownerId: 99 }), [
    "The repository owner id was 1234, now 99"
  ]);
  assert.deepEqual(upstreamChanges(tag, { ...sameTag, ownerId: 99 }), [
    "The repository owner id was 7, now 99"
  ]);
});

test("a moved tag, a replaced release file and a new npm maintainer are changes", () => {
  assert.match(
    upstreamChanges(tag, { ...sameTag, commit: "f".repeat(40) })[0],
    /commit of tag v1 was e+, now f+/
  );
  const replaced = upstreamChanges(release, { ...sameRelease, assetSha256: "b".repeat(64) });
  assert.match(replaced[0], /release file digest was a+, now b+/);
  assert.deepEqual(upstreamChanges(npm, { ...sameNpm, maintainers: ["a", "b", "mallory"] }), [
    "The npm maintainers were a, b, now a, b, mallory"
  ]);
  assert.equal(upstreamChanges(npm, { maintainers: ["a", "b"] }).length, 1);
});

test("a fact the registry or GitHub no longer gives is a change to unknown", () => {
  assert.deepEqual(upstreamChanges(npm, {}), [
    "The npm tarball address was https://registry.example.invalid/p.tgz, now unknown",
    "The npm maintainers were a, b, now "
  ]);
  assert.deepEqual(upstreamChanges(tag, { ownerId: 7 }), [
    `The commit of tag v1 was ${"e".repeat(40)}, now unknown`
  ]);
});

test("an outage is reported as unreachable, never as a change", async () => {
  const resolver = {
    async resolve(item) {
      if (item.id === "tag-app") throw new Error("503");
      return item.id === "npm-app" ? { ...sameNpm, maintainers: ["x"] } : sameRelease;
    }
  };
  const report = await watchEntries([release, tag, npm], resolver);
  assert.deepEqual(report.unreachable, ["tag-app"]);
  assert.deepEqual(
    report.changed.map((item) => item.id),
    ["npm-app"]
  );
});

test("the watch command writes the report and changes nothing else", async () => {
  const dir = tempDir();
  const apps = writeEntries(path.join(dir, "apps"), ["alpha-app", "beta-app"]);
  const before = readFileSync(path.join(apps, "alpha-app.json"), "utf8");
  const resolver = {
    async resolve(item) {
      const same = {
        ownerId: 1234,
        assetUrl: item.artifact.url,
        assetSha256: item.artifact.sha256
      };
      return item.id === "beta-app" ? { ...same, ownerId: 5 } : same;
    }
  };
  const lines = [];
  const out = path.join(dir, "watch.json");
  const code = await main(["watch", "--entries", apps, "--out", out], (line) => lines.push(line), {
    resolver
  });
  assert.equal(code, 0);
  assert.deepEqual(lines, ["1 changed, 0 unreachable"]);
  assert.deepEqual(JSON.parse(readFileSync(out, "utf8")).changed[0].id, "beta-app");
  assert.equal(readFileSync(path.join(apps, "alpha-app.json"), "utf8"), before);
  writeFileSync(path.join(apps, "broken.json"), "{}");
  assert.equal(await main(["watch", "--entries", apps, "--out", out], () => {}, { resolver }), 1);
});
