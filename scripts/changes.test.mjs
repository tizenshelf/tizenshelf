// changes.sh decides which jobs a pull request runs: a list it misreads skips them, and `required`
// passes without them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("changes.sh", import.meta.url));

/** What changes.sh writes for a pull request that adds `files`. */
function outputs(files) {
  const cwd = mkdtempSync(path.join(tmpdir(), "changes-"));
  const written = path.join(cwd, "output");
  const env = { ...process.env, EVENT: "pull_request", GITHUB_OUTPUT: written };
  for (const who of ["AUTHOR", "COMMITTER"]) {
    env[`GIT_${who}_NAME`] = "test";
    env[`GIT_${who}_EMAIL`] = "test@example.test";
  }
  const run = (command, args, input = "") =>
    execFileSync(command, args, { cwd, env, input, encoding: "utf8" });
  try {
    run("git", ["init", "-q"]);
    const blob = run("git", ["hash-object", "-w", "--stdin"]).trim();
    run("git", ["commit", "-q", "--allow-empty", "-m", "base"]);
    run(
      "git",
      ["update-index", "--index-info"],
      files.map((file) => `100644 ${blob}\t${file}\n`).join("")
    );
    run("git", ["commit", "-q", "-m", "change"]);
    run("bash", [script]);
    return readFileSync(written, "utf8").split("\n");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("a list longer than a pipe holds still runs every job", () => {
  const name = "a-long-file-name-".repeat(6);
  const out = outputs(Array.from({ length: 1500 }, (_, i) => `packages/core/src/${name}${i}.ts`));
  for (const line of ["code=true", "installer=true", "android=true", "desktop=true"]) {
    assert.ok(out.includes(line), line);
  }
});

test("text alone runs no job but its own", () => {
  const out = outputs(["README.md", "docs/a.png", "site/index.html"]);
  assert.ok(out.includes("site=true"));
  assert.ok(!out.includes("code=true"));
  // the tests that read it need a build
  assert.ok(outputs(["docs/troubleshooting.md"]).includes("code=true"));
});

test("what every installer is built with runs every installer", () => {
  for (const file of ["scripts/build.mjs", "scripts/notices.mjs", "LICENSES/MIT.txt"]) {
    const out = outputs([file]);
    for (const kind of ["installer", "android", "desktop"]) {
      assert.ok(out.includes(kind + "=true"), `${file}: ${kind}`);
    }
  }
  assert.ok(!outputs(["packages/store/scripts/smooth.mjs"]).includes("installer=true"));
});
