// release-version.sh names the version a commit of main releases, a merge commit's too.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = (name) => fileURLToPath(new URL(name, import.meta.url));

/** A repository with one commit. */
function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "release-commit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const who = { NAME: "t", EMAIL: "t@example.invalid" };
  const env = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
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
  commit("feat(repo): start");
  const sh = (name, args, extra) =>
    spawnSync("bash", [script(name), ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...env, ...extra }
    });
  return {
    git,
    commit,
    version: (sha) => sh("release-version.sh", [sha]).stdout.trim()
  };
}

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
