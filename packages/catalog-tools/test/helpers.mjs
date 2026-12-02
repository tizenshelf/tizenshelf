import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir as madeDir } from "../../core/test/temp-dir.mjs";

const require = createRequire(import.meta.url);
const tools = require("../dist/index.js");

export function tempDir(prefix = "tizenshelf-catalog-") {
  return madeDir(prefix);
}

// One local Sigstore for every test in a process: `signer` signs in process, `cosign`
// (test/fake-cosign.mjs) does the same from the command line, and `trustPath` is its
// trusted root for --trust.
export const sigstore = (() => {
  const local = tools.localSigstore();
  const dir = madeDir("tizenshelf-sigstore-");
  const keysPath = path.join(dir, "keys.json");
  writeFileSync(keysPath, JSON.stringify(local.keys));
  process.env.TIZENSHELF_LOCAL_SIGSTORE = keysPath;
  const trustPath = path.join(dir, "trusted-root.json");
  writeFileSync(trustPath, JSON.stringify(local.trustedRoot));
  const cosign = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-cosign.mjs");
  return { ...local, trustPath, cosign };
})();

export function entry(id, extra = {}) {
  return {
    id,
    name: id,
    summary: "A fixture entry.",
    category: "tools",
    kind: "wgt",
    source: {
      type: "github-release",
      repo: "example/" + id,
      ownerId: 1234,
      tag: "v1.0.0",
      asset: id + ".wgt"
    },
    artifact: { url: `https://example.invalid/${id}.wgt`, sha256: "a".repeat(64), size: 1024 },
    author: { name: "Example", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "3.0",
    debugStart: false,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" },
    ...extra
  };
}

export function writeEntries(dir, ids) {
  mkdirSync(dir, { recursive: true });
  for (const id of ids)
    writeFileSync(path.join(dir, id + ".json"), JSON.stringify(entry(id), null, 2));
  return dir;
}

/** Points https://github.com/ at local repositories under `base` for this process's git. */
export function githubAt(base) {
  process.env.GIT_CONFIG_COUNT = "1";
  process.env.GIT_CONFIG_KEY_0 = `url.file://${base}/.insteadOf`;
  process.env.GIT_CONFIG_VALUE_0 = "https://github.com/";
}

export const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      // The fixture repositories must not depend on the user's git settings (signing, hooks).
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t"
    }
  }).trim();

/** A repository at base/owner/name.git with a lightweight tag v1 and an annotated tag v2 on HEAD. */
export function tagRepo(base, files = {}) {
  const dir = path.join(base, "owner", "name.git");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "one");
  git(dir, "tag", "v1");
  git(dir, "tag", "-a", "v2", "-m", "two");
  return { dir, head: git(dir, "rev-parse", "HEAD"), annotated: git(dir, "rev-parse", "v2") };
}
