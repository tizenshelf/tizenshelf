// release.sh: `green` passes a commit only when ci finished green on main for exactly it, with
// every screen swept;
// `version` names the version a commit of main releases, a merge commit's too; `waits` tells a
// release that still waits for ci from one that waits for nothing.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("release.sh", import.meta.url));

/** A repository with one commit, and a stand-in for gh that answers with `runs`. */
function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const who = { NAME: "t", EMAIL: "t@example.invalid" };
  const env = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    GITHUB_REPOSITORY: "o/r",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: who.NAME,
    GIT_AUTHOR_EMAIL: who.EMAIL,
    GIT_COMMITTER_NAME: who.NAME,
    GIT_COMMITTER_EMAIL: who.EMAIL
  };
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env }).trim();
  const commit = (...message) => {
    git("commit", "-q", "--allow-empty", ...message.flatMap((m) => ["-m", m]));
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const first = commit("feat(repo): start");
  const runs = path.join(dir, "runs.json");
  writeFileSync(path.join(dir, "gh"), `#!/bin/sh\ncat "${runs}"\n`);
  chmodSync(path.join(dir, "gh"), 0o755);
  const sh = (args, extra) =>
    spawnSync("bash", [script, ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...env, ...extra }
    });
  return {
    git,
    commit,
    first,
    version: (sha) => sh(["version", sha]).stdout.trim(),
    waits: (head, list, version = "v1.2.0") => {
      writeFileSync(runs, JSON.stringify({ workflow_runs: list }));
      return sh(["waits", version, first + "..HEAD"], { GITHUB_SHA: head });
    },
    green: (sha, list) => {
      writeFileSync(runs, JSON.stringify({ workflow_runs: list }));
      return sh(["green", sha]);
    }
  };
}

const run = (head_sha, fields) => ({
  head_sha,
  event: "push",
  head_branch: "main",
  status: "completed",
  conclusion: "success",
  ...fields
});

test("a release commit's subject names its version, and nothing else does", (t) => {
  const { commit, version } = setup(t);
  assert.equal(version(commit("chore(release): v1.2.0")), "v1.2.0");
  assert.equal(version(commit("chore(release): v1.2.0-rc.1 (#12)")), "v1.2.0-rc.1");
  assert.equal(version(commit("fix(store): x", "chore(release): v9.9.9")), "");
  assert.equal(version(commit("chore(release): v9.9.9 and more")), "");
  assert.equal(version(commit("docs(repo): after a release")), "");
});

test("a merge commit releases what it merged, not what main had", (t) => {
  const { git, commit, version } = setup(t);
  git("checkout", "-q", "-b", "release-next");
  commit("chore(release): v1.2.0");
  git("checkout", "-q", "main");
  commit("fix(store): meanwhile");
  git("merge", "-q", "--no-ff", "release-next", "-m", "Merge pull request #9 from o/release-next");
  assert.equal(version(git("rev-parse", "HEAD")), "v1.2.0");
  // a later branch, merged after main's release came into it
  git("checkout", "-q", "-b", "topic", "HEAD^1");
  commit("fix(store): topic");
  git("merge", "-q", "main", "-m", "Merge main");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "topic", "-m", "Merge pull request #10 from o/topic");
  assert.equal(version(git("rev-parse", "HEAD")), "");
});

test("a release waits while its ci runs or is green, and for the commit just pushed", (t) => {
  const { commit, waits, first } = setup(t);
  assert.deepEqual([waits(first, []).status, waits(first, []).stdout], [0, ""], "no release");
  const release = commit("chore(release): v1.2.0 (#9)");
  assert.equal(waits(release, []).stdout.trim(), release);
  const head = commit("docs(repo): next");
  for (const fields of [{}, { status: "queued", conclusion: null }]) {
    const r = waits(head, [run(release, { conclusion: "failure" }), run(release, fields)]);
    assert.deepEqual([r.status, r.stdout.trim()], [0, release]);
  }
  assert.equal(waits(head, [], "v1.3.0").stdout, "", "another version");
});

test("a release whose ci is red, was cancelled or never ran fails loudly", (t) => {
  const { commit, waits } = setup(t);
  const release = commit("chore(release): v1.2.0 (#9)");
  const head = commit("fix(store): next");
  for (const list of [
    [],
    [run(release, { conclusion: "failure" })],
    [run(release, { conclusion: "cancelled" })],
    [run(head, {})],
    [run(release, { event: "pull_request" })]
  ]) {
    const r = waits(head, list);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, new RegExp("::error::v1.2.0 is merged as " + release));
  }
});

test("a green run on main for exactly the commit passes, nothing else does", (t) => {
  const { green, commit } = setup(t);
  const release = commit("chore(release): v1.2.0 (#9)");
  const other = "b".repeat(40);
  assert.equal(green(release, [run(release, { conclusion: "failure" }), run(release)]).status, 0);
  for (const list of [
    [],
    [run(release, { conclusion: "failure" })],
    [run(release, { conclusion: "cancelled" })],
    [run(release, { status: "in_progress", conclusion: null })],
    [run(other, {})],
    [run(release, { head_branch: "release-next" })],
    [run(release, { event: "pull_request" })],
    [run(release, { event: "workflow_dispatch" })]
  ]) {
    const r = green(release, list);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error::ci has not finished green/);
  }
  assert.equal(green("main", []).status, 2, "not a commit id");
});

test("a commit that is no release commit needs a run that swept every screen", (t) => {
  const { green, commit } = setup(t);
  const sha = commit("fix(store): x");
  for (const more of [[], [run(sha, { event: "schedule", conclusion: "failure" })]]) {
    const r = green(sha, [run(sha), ...more]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error::ci has not swept every screen/);
  }
  for (const event of ["workflow_dispatch", "schedule"])
    assert.equal(green(sha, [run(sha), run(sha, { event })]).status, 0, event);
});
