import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "../packages/core/test/temp-dir.mjs";

const script = fileURLToPath(new URL("release-notes.sh", import.meta.url));

function notes(tag, changelog) {
  const dir = tempDir("notes-");
  writeFileSync(path.join(dir, "CHANGELOG.md"), changelog);
  return spawnSync("bash", [script, tag], { cwd: dir, encoding: "utf8" });
}

const changelog = `# Changelog

## [Unreleased]

## [0.2.0] - 2026-12-09

### Store on the TV

- Newer thing.

## [0.1.0] - 2026-12-02

- Older thing.
`;

test("the notes carry the install table and only this version's section", () => {
  const result = notes("v0.2.0", changelog);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\| Android phone \| `tizenshelf-installer-android.apk` \|/);
  assert.match(result.stdout, /\| Linux \(x64\) \| `tizenshelf-installer-linux-x64.tar.gz` \|/);
  assert.match(result.stdout, /sha256sum --check --ignore-missing SHA256SUMS/);
  assert.match(result.stdout, /## What's new\n\n### Store on the TV\n\n- Newer thing\./);
  assert.doesNotMatch(result.stdout, /Older thing/);
});

test("a version with no changelog section stops the release", () => {
  const result = notes("v0.3.0", changelog);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no section for 0\.3\.0/);
});
