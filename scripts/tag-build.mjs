// SPDX-License-Identifier: GPL-3.0-only
// The store of each release tag (its own core, runtime and store, each resolving the others
// there), for catalog-compat.mjs and state-compat.mjs. A tag never changes, so its build is kept
// in $TAG_BUILDS (CI keeps it between runs) or a folder of the system's temporary one for this
// checkout, named by the tag's commit and a hash of the lockfile (the compiler and the types it
// builds with) and of this file. Not under node_modules: the compiler does not emit the JSON a
// module there imports. A missing build is made side by side with the others, a compiler per core.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cache =
  process.env.TAG_BUILDS ||
  path.join(
    tmpdir(),
    "tizenshelf-tags-" + createHash("sha256").update(repo).digest("hex").slice(0, 8)
  );
const PACKAGES = ["core", "runtime", "store"];

/** The release tags here, oldest first by name, as `git tag` lists them. */
export function releaseTags() {
  const tags = execFileSync("git", ["-C", repo, "tag", "-l", "v*"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  if (!tags.length) throw new Error("No release tags here: check out with fetch-depth 0");
  return tags;
}

/** A promise per tag, in order, of the folder its packages/{core,runtime,store} are built in. */
export function builtTags(tags) {
  const salt = createHash("sha256")
    .update(readFileSync(path.join(repo, "package-lock.json")))
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest("hex")
    .slice(0, 16);
  const names = tags.map((tag) => {
    const commit = execFileSync("git", ["-C", repo, "rev-parse", tag + "^{commit}"], {
      encoding: "utf8"
    });
    return tag + "-" + commit.trim().slice(0, 12) + "-" + salt;
  });
  // keep only what this run reads, so the folder does not grow with every lockfile
  mkdirSync(cache, { recursive: true });
  for (const name of readdirSync(cache))
    if (!names.includes(name)) rmSync(path.join(cache, name), { recursive: true, force: true });
  return inParallel(tags, (tag, i) => {
    const dir = path.join(cache, names[i]);
    return existsSync(path.join(dir, "built")) ? dir : build(tag, dir);
  });
}

async function build(tag, dir) {
  rmSync(dir, { recursive: true, force: true });
  const top = execFileSync("git", ["-C", repo, "ls-tree", "--name-only", tag], { encoding: "utf8" })
    .split("\n")
    .filter((f) => /^tsconfig.*\.json$/.test(f) || f === "package.json");
  const archive = execFileSync(
    "git",
    ["-C", repo, "archive", tag, ...PACKAGES.map((p) => "packages/" + p), ...top],
    { maxBuffer: 1 << 30 }
  );
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  // the repository's dependencies, but the tag's own workspace packages
  const modules = path.join(dir, "node_modules");
  mkdirSync(path.join(modules, "@tizenshelf"), { recursive: true });
  for (const name of readdirSync(path.join(repo, "node_modules"))) {
    // not the dot folders: .cache holds this checkout's build state, which would tell the
    // compiler that the tag's packages are already built (and take the tag's state in turn)
    if (name !== "@tizenshelf" && !name.startsWith("."))
      symlinkSync(path.join(repo, "node_modules", name), path.join(modules, name));
  }
  for (const p of PACKAGES)
    symlinkSync(path.join(dir, "packages", p), path.join(modules, "@tizenshelf", p));
  // Build mode, so a tag whose packages reference each other builds them in order; started
  // through node, since Windows has no .bin/tsc to run.
  const tsc = path.join(repo, "node_modules/typescript/bin/tsc");
  for (const p of PACKAGES)
    await promisify(execFile)(process.execPath, [tsc, "-b", path.join(dir, "packages", p)]);
  writeFileSync(path.join(dir, "built"), "");
  return dir;
}

/** `run(item, index)` over `items`, as many at once as there are cores: a promise each, in order. */
function inParallel(items, run) {
  let free = availableParallelism();
  const waiting = [];
  const slot = () =>
    free > 0 ? (free--, Promise.resolve()) : new Promise((ok) => waiting.push(ok));
  const done = () => (waiting.length ? waiting.shift()() : free++);
  return items.map((item, i) => {
    const p = slot()
      .then(() => run(item, i))
      .finally(done);
    p.catch(() => {}); // the caller reads them in order, so a later one may fail first
    return p;
  });
}
