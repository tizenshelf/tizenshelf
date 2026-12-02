import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { isTestBuild, publishDevtoolsPort } = require("../build/service/test-status.js");

test("a test build appends the DevTools port, a release build writes nothing", () => {
  const dir = path.join(tempDir("os-rt-status-"), "test-status");
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 33001, () => 5, false, dir),
    false
  );
  assert.equal(existsSync(dir), false);
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 33001, () => 5, true, dir),
    true
  );
  publishDevtoolsPort("TsAAAAAAAA", 33002, () => 6, true, dir);
  const lines = readFileSync(path.join(dir, "TsAAAAAAAA.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.deepEqual(lines, [
    { t: 5, e: "devtools", port: 33001 },
    { t: 6, e: "devtools", port: 33002 }
  ]);
  assert.equal(isTestBuild(), false, "this bundle is not a test build");
});

test("the status folder is never a planted link, nor the file", () => {
  const base = tempDir("os-rt-status-");
  const target = path.join(base, "private");
  mkdirSync(target);
  symlinkSync(target, path.join(base, "linked"));
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 1, () => 1, true, path.join(base, "linked")),
    false
  );
  const dir = path.join(base, "real");
  mkdirSync(dir);
  writeFileSync(path.join(base, "victim"), "keep");
  symlinkSync(path.join(base, "victim"), path.join(dir, "TsAAAAAAAA.jsonl"));
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 1, () => 1, true, dir),
    false
  );
  assert.equal(readFileSync(path.join(base, "victim"), "utf8"), "keep");
});

test("the release flag is read from the bundle's define, and the default folder is the shared one", (t) => {
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 1, () => 1),
    false,
    "a release bundle writes nothing"
  );
  globalThis.TIZENSHELF_TEST_BUILD = true;
  t.after(() => delete globalThis.TIZENSHELF_TEST_BUILD);
  assert.equal(isTestBuild(), true);
  if (existsSync("/home/owner")) return t.skip("this machine has the TV's home folder");
  // The TV's shared folder does not exist here, so the write is refused rather than going elsewhere.
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 1, () => 1),
    false
  );
});

test("a folder that cannot be made is refused", () => {
  const base = tempDir("os-rt-status-");
  writeFileSync(path.join(base, "file"), "not a folder");
  assert.equal(
    publishDevtoolsPort("TsAAAAAAAA", 1, () => 1, true, path.join(base, "file", "test-status")),
    false
  );
});
