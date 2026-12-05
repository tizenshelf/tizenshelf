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

### New

- Newer thing.

### Fixed

- Mended thing.

## [0.1.0] - 2026-12-02

- Older thing.
`;

const download = "https://github.com/tizenshelf/tizenshelf/releases/download/v0.2.0/";

test("notes follow the outline: new, fixed, install, then checks", () => {
  const result = notes("v0.2.0", changelog);
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  assert.match(out, /^## New\n\n- Newer thing\.\n\n## Fixed\n\n- Mended thing\.\n\n## Install\n/);
  for (const file of [
    "tizenshelf-installer-android.apk",
    "tizenshelf-installer-windows-x64.exe",
    "tizenshelf-installer-windows-arm64.exe",
    "tizenshelf-installer-macos-arm64.tar.gz",
    "tizenshelf-installer-macos-x64.tar.gz",
    "tizenshelf-installer-linux-x64.tar.gz",
    "tizenshelf-installer-linux-arm64.tar.gz"
  ]) {
    assert.ok(out.includes("](" + download + file + ")"), file);
  }
  // Plain names a person picks from, the same as on the website; the file names stay in the links.
  assert.match(out, /- \*\*Android phone\*\*: \[Download\]\(/);
  assert.match(out, /- \*\*Windows\*\*: \[Most PCs\]\(.*\) or \[Arm\]\(/);
  assert.match(out, /- \*\*Mac\*\*: \[Apple silicon\]\(.*\) or \[Intel\]\(/);
  assert.match(out, /- \*\*Linux\*\*: \[Most PCs\]\(.*\) or \[Arm\]\(/);
  assert.match(out, /Already have TizenShelf\? It updates itself on the TV\./);
  assert.doesNotMatch(out, /Older thing/);
  // Everything a verifier needs, after what a person needs and folded away.
  const checks = out.indexOf("<summary>Check the files");
  assert.ok(checks > out.indexOf("## Install"));
  assert.match(out, /sha256sum --check --ignore-missing SHA256SUMS/);
  assert.match(out, /gh attestation verify <file> --repo tizenshelf\/tizenshelf/);
  assert.match(out, /sha=\$\(git rev-parse 'v0\.2\.0\^\{commit\}'\)/);
  assert.match(out, /--certificate-github-workflow-sha "\$sha"/);
  assert.match(out, /<\/details>\n$/);
});

test("a list outside the outline stops the release", () => {
  const result = notes("v0.2.0", changelog.replace("### Fixed", "### Store on the TV"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /only the lists New, Fixed and Known problems/);
});

test("text before the first list stops the release", () => {
  const result = notes("v0.2.0", changelog.replace("### New", "A calmer store.\n\n### New"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /only the lists New, Fixed and Known problems/);
});

test("an empty section stops the release", () => {
  const result = notes("v0.2.0", changelog.replace(/### New[\s\S]*?(?=## \[0\.1\.0\])/, ""));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no section for 0\.2\.0/);
});

test("a version with no changelog section stops the release", () => {
  const result = notes("v0.3.0", changelog);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no section for 0\.3\.0/);
});
