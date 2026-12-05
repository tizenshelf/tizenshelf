// ci-green.sh passes a commit only when ci finished green on main for exactly that commit.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("ci-green.sh", import.meta.url));
const sha = "a".repeat(40);
const run = (fields) => ({
  head_sha: sha,
  event: "push",
  head_branch: "main",
  status: "completed",
  conclusion: "success",
  ...fields
});

// A stand-in for gh that prints the given runs as the API's answer.
const check = (runs, commit = sha) => {
  const dir = mkdtempSync(path.join(tmpdir(), "ci-green-"));
  try {
    const answer = path.join(dir, "answer.json");
    writeFileSync(answer, JSON.stringify({ workflow_runs: runs }));
    const gh = path.join(dir, "gh");
    writeFileSync(gh, `#!/bin/sh\ncat "${answer}"\n`);
    chmodSync(gh, 0o755);
    return spawnSync("bash", [script, commit], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r" }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("a green run on main for the commit passes", () => {
  const r = check([run({ conclusion: "failure" }), run({})]);
  assert.equal(r.status, 0, r.stdout);
});

test("no run, a red one or one still running fails", () => {
  for (const runs of [
    [],
    [run({ conclusion: "failure" })],
    [run({ conclusion: "cancelled" })],
    [run({ status: "in_progress", conclusion: null })]
  ]) {
    const r = check(runs);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error::ci has not finished green/);
  }
});

test("a green run of another commit, branch or event fails", () => {
  for (const fields of [
    { head_sha: "b".repeat(40) },
    { head_branch: "release-next" },
    { event: "pull_request" }
  ]) {
    assert.equal(check([run(fields)]).status, 1);
  }
});

test("something that is not a commit id is refused", () => {
  assert.equal(check([run({})], "main").status, 2);
});
