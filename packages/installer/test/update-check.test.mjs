import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  checkForUpdate,
  isNewer,
  newerRelease,
  RELEASES_URL,
  VERSION
} = require("../build/update-check.js");
const pkg = require("../package.json");

const release = {
  tag_name: "v1.2.0",
  html_url: "https://github.com/tizenshelf/tizenshelf/releases/tag/v1.2.0"
};

test("the version in the program is the package's", () => {
  assert.equal(VERSION, pkg.version);
});

test("versions compare by number, with or without the v", () => {
  assert.ok(isNewer("v1.10.0", "1.9.9"));
  assert.ok(!isNewer("1.2.0", "v1.2.0"));
  assert.ok(!isNewer("0.9", "1.0.0"));
});

test("only a newer release that links to github.com counts", () => {
  assert.deepEqual(newerRelease(release, "1.0.0"), { version: "v1.2.0", url: release.html_url });
  assert.equal(newerRelease(release, "1.2.0"), null);
  assert.equal(newerRelease({ ...release, html_url: "https://evil.example/x" }, "1.0.0"), null);
  assert.equal(newerRelease(null, "1.0.0"), null);
  assert.equal(newerRelease({ tag_name: 5 }, "1.0.0"), null);
});

test("the answer is kept for a day, and a failing network is no news", async () => {
  const cacheFile = path.join(tempDir("update è "), "u.json");
  let asked = 0;
  let clock = 1_000_000;
  const options = {
    cacheFile,
    current: "1.0.0",
    now: () => clock,
    fetchJson: (url) => {
      assert.equal(url, RELEASES_URL);
      asked += 1;
      return Promise.resolve(release);
    }
  };
  assert.equal((await checkForUpdate(options)).version, "v1.2.0");
  clock += 60 * 60 * 1000;
  assert.equal((await checkForUpdate(options)).version, "v1.2.0");
  assert.equal(asked, 1);
  clock += 24 * 60 * 60 * 1000;
  assert.equal(
    await checkForUpdate({ ...options, fetchJson: () => Promise.reject(new Error("offline")) }),
    null
  );
  assert.equal((await checkForUpdate(options)).version, "v1.2.0");
  assert.equal(asked, 2);
});

test("a build without a release version (0.0.x) is offered no release", async () => {
  const cacheFile = path.join(tempDir("update-dev"), "u.json");
  for (const current of ["0.0.0", "0.0.1"]) {
    const found = await checkForUpdate({
      cacheFile,
      current,
      now: () => 1_000_000,
      fetchJson: () => Promise.resolve(release)
    });
    assert.equal(found, null, current);
  }
});
