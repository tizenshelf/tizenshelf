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

const download = "https://github.com/tizenshelf/tizenshelf/releases/download/v0.2.0/";

test("the notes open with a link per system, then what is new, then the checks folded away", () => {
  const result = notes("v0.2.0", changelog);
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;
  assert.match(out, /^## Download\n/);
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
  assert.match(out, /## What is new\n\n#### Store on the TV\n\n- Newer thing\./);
  assert.doesNotMatch(out, /Older thing/);
  // Everything a verifier needs, after what a person needs and folded away.
  const checks = out.indexOf("<summary>Check the files");
  assert.ok(checks > out.indexOf("## What is new"));
  assert.match(out, /sha256sum --check --ignore-missing SHA256SUMS/);
  assert.match(out, /gh attestation verify <file> --repo tizenshelf\/tizenshelf/);
  assert.match(out, /sha=\$\(git rev-parse 'v0\.2\.0\^\{commit\}'\)/);
  assert.match(out, /--certificate-github-workflow-sha "\$sha"/);
  assert.match(out, /<\/details>\n$/);
});

test("a section that opens with plain lines shows them and folds the full lists away", () => {
  const result = notes(
    "v0.2.0",
    changelog.replace("### Store on the TV", "A calmer store.\n\n### Store on the TV")
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /## What is new\n\nA calmer store\.\n\n<details>\n<summary>Every change in v0\.2\.0<\/summary>\n\n#### Store on the TV\n\n- Newer thing\.\n\n<\/details>/
  );
});

test("an empty section stops the release", () => {
  const result = notes("v0.2.0", changelog.replace("### Store on the TV\n\n- Newer thing.\n", ""));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no section for 0\.2\.0/);
});

test("a version with no changelog section stops the release", () => {
  const result = notes("v0.3.0", changelog);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no section for 0\.3\.0/);
});
