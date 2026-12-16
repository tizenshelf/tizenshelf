import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "../packages/core/test/temp-dir.mjs";
import { LIMIT, body, carry } from "./release-notes.mjs";

const script = fileURLToPath(new URL("release-notes.mjs", import.meta.url));

const changelog = `# Changelog

## [Unreleased]

## [0.2.0] - 2026-12-09

### New

- One.
- Two, on
  two lines.
- Three.
- Four.
- Five.
- Six.

### Fixed

- Mended thing.

### Known problems

- A known problem.

## [0.1.0] - 2026-12-02

- Older thing.
`;

const installers = [
  "tizenshelf-installer-android.apk",
  "tizenshelf-installer-windows-x64.exe",
  "tizenshelf-installer-windows-arm64.exe",
  "tizenshelf-installer-macos-arm64.tar.gz",
  "tizenshelf-installer-macos-x64.tar.gz",
  "tizenshelf-installer-linux-x64.tar.gz",
  "tizenshelf-installer-linux-arm64.tar.gz"
];
const download = "https://github.com/tizenshelf/tizenshelf/releases/download/v0.2.0/";

test("the packages come first, and the single files say they go", () => {
  const packages = [
    "tizenshelf-installer-windows-x64.msi",
    "tizenshelf-installer-macos-x64.dmg",
    "tizenshelf-installer-linux-x64.deb",
    "tizenshelf-installer-linux-x64.flatpak"
  ];
  const out = body("v0.2.0", changelog, [...installers, ...packages]);
  for (const file of [...installers, ...packages]) assert.ok(out.includes(download + file), file);
  assert.match(out, /\*\*Windows\*\* \| \[Most PCs\]\([^)]+\.msi\) · \[Single file, Most PCs\]\(/);
  assert.match(out, /single files are in this release for the last time/);
});

test("downloads come first, then highlights, then the rest", () => {
  const out = body("v0.2.0", changelog, [...installers, "SHA256SUMS"]);
  assert.match(out, /^## Download\n\n\| System \| Download \|\n/);
  for (const file of installers) assert.ok(out.includes("](" + download + file + ")"), file);
  for (const name of ["android", "windows", "macos", "linux", "tv"]) {
    assert.match(
      out,
      new RegExp(`<img src="[^"]+/platform/${name}\\.svg" width="20" height="20" alt="\\w`)
    );
  }
  assert.match(out, /> \*\*Windows\*\* \| \[Most PCs\]\(.*\) · \[Arm\]\(/);
  assert.match(out, /> \*\*TV\*\* \| Already have TizenShelf\? It updates itself\. \|/);
  const highlights = out.slice(out.indexOf("## Highlights"), out.indexOf("<details>"));
  assert.match(highlights, /- Two, on two lines\.\n/);
  assert.match(highlights, /- Five\.\n/);
  assert.doesNotMatch(highlights, /Six/);
  const folded = out.slice(out.indexOf("<summary>All changes"), out.indexOf("</details>"));
  assert.match(folded, /### New\n\n- One\.[\s\S]*- Six\.\n\n### Fixed\n\n- Mended thing\./);
  assert.ok(out.indexOf("## Known problems") > out.indexOf("</details>"));
  assert.doesNotMatch(out, /Older thing/);
  assert.ok(out.indexOf("<summary>Check the files") > out.indexOf("## Known problems"));
  assert.match(out, /sha=\$\(git rev-parse 'v0\.2\.0\^\{commit\}'\)/);
  assert.match(out, /<\/details>\n$/);
});

test("a file missing from the release leaves no dead link", () => {
  const out = body(
    "v0.2.0",
    changelog,
    installers.filter((f) => !/macos-arm64|android/.test(f))
  );
  assert.doesNotMatch(out, /macos-arm64\.tar\.gz|android\.apk|Android phone/);
  assert.match(out, /> \*\*Mac\*\* \| \[Intel\]\([^)]+\) \|/);
  const none = body("v0.2.0", changelog, ["SHA256SUMS"]);
  assert.doesNotMatch(none, /\| System \||\*\*TV\*\*/);
  assert.match(none, /not in this release yet/);
});

test("notes over GitHub's limit are cut at a line", () => {
  const long = changelog.replace("- Mended thing.", "- A long line of text.\n".repeat(8000));
  const out = body("v0.2.0", long, installers);
  assert.ok(out.length <= LIMIT, String(out.length));
  assert.match(
    out,
    /- A long line of text\.\n\nThe list is cut here\. \[CHANGELOG\.md\]\(https:\/\/github\.com\/tizenshelf\/tizenshelf\/blob\/v0\.2\.0\/CHANGELOG\.md\)/
  );
  assert.match(out, /## Known problems[\s\S]*<\/details>\n$/);
});

test("a list outside the outline stops the release", () => {
  assert.throws(
    () => body("v0.2.0", changelog.replace("### Fixed", "### Store on the TV"), []),
    /only the lists New, Fixed and Known problems/
  );
});

test("text before the first list stops the release", () => {
  assert.throws(
    () => body("v0.2.0", changelog.replace("### New", "A calmer store.\n\n### New"), []),
    /only the lists/
  );
});

test("an empty or missing section stops the release", () => {
  const empty = changelog.replace(/### New[\s\S]*?(?=## \[0\.1\.0\])/, "");
  assert.throws(() => body("v0.2.0", empty, []), /no section for 0\.2\.0/);
  assert.throws(() => body("v0.3.0", changelog, []), /no section for 0\.3\.0/);
});

test("the command reads asset names and the changelog", () => {
  const dir = tempDir("notes-");
  writeFileSync(path.join(dir, "CHANGELOG.md"), changelog);
  const run = (tag) =>
    spawnSync("node", [script, tag], {
      cwd: dir,
      encoding: "utf8",
      input: installers.join("\n") + "\n"
    });
  const ok = run("v0.2.0");
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes(download + "tizenshelf-installer-linux-arm64.tar.gz"));
  const bad = run("v0.3.0");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /no section for 0\.3\.0/);
  assert.equal(run("main").status, 2);
});

test("an older page keeps its own lists, folded", () => {
  const older = changelog.replace("- Older thing.", "Calmer.\n\n### Store\n\n- Older thing.");
  const out = body("v0.1.0", older, installers, true);
  assert.match(
    out,
    /## Highlights\n\nCalmer\.\n\n<details>\n<summary>All changes<\/summary>\n\n### Store\n\n- Older thing\.\n/
  );
  assert.throws(() => body("v0.1.0", older, installers), /only the lists/);
});

test("an unpublished version's lists move under Unreleased, and its section says so", () => {
  const text = `# Changelog

## [Unreleased]

### Fixed

- Late fix.

## [0.3.0] - 2026-12-16

### New

- Big thing.

### Fixed

- Old fix.

## [0.2.0] - 2026-12-09

### New

- Earlier.

[0.3.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.3.0
[0.2.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.2.0
`;
  const carried = carry(text, "0.3.0", "0.3.1");
  assert.equal(
    carried,
    `# Changelog

## [Unreleased]

### New

- Big thing.

### Fixed

- Late fix.
- Old fix.

## [0.3.0] - 2026-12-16

Not published. Its changes are part of 0.3.1.

## [0.2.0] - 2026-12-09

### New

- Earlier.

[0.3.0]: https://github.com/tizenshelf/tizenshelf/tree/v0.3.0
[0.2.0]: https://github.com/tizenshelf/tizenshelf/releases/tag/v0.2.0
`
  );
  assert.equal(carry(carried, "0.3.0", "0.3.1"), carried);
});
