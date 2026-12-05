// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-markers.sh");

/** The script's exit status on a repository holding one file with `text`. */
function check(file, text) {
  const dir = mkdtempSync(path.join(tmpdir(), "markers-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
    spawnSync("git", ["add", "."], { cwd: dir });
    return spawnSync("bash", [script, dir], { encoding: "utf8" }).status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("planted markers fail the check", () => {
  assert.equal(check("packages/a.ts", "// " + "ponytail: later\n"), 1);
  assert.equal(check("docs/a.md", "Done in " + "Plan 5.\n"), 1);
  assert.equal(check("site/a.css", "/* " + "round 8 */\n"), 1);
  assert.equal(check("README.md", "Formerly " + "Open" + "Shelf.\n"), 1);
});

test("clean files pass", () => {
  assert.equal(check("packages/a.ts", "// A plain note.\n"), 0);
  assert.equal(check("site/a.css", "a { transition: background 200ms; }\n"), 0);
  assert.equal(check("scripts/a.mjs", "// Plan 5 outside the checked folders.\n"), 0);
});
