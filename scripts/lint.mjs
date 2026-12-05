// SPDX-License-Identifier: GPL-3.0-only
// ESLint with its cache: a file whose content did not change since a run that passed is not
// linted again. The typed rules also read what a file imports, so the cache folder is keyed by
// everything a file can see of the others: the declarations the build wrote (each package's
// exports), the hand-written .d.ts and the JSON in src, all of installer-android's src (it emits
// nothing), the tsconfigs, the lockfile and this config. Change any of them and the run starts
// from an empty cache. Run after the build (npm run build:test).
//
//   node scripts/lint.mjs [eslint arguments, default .]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const walk = (dir, keep) =>
  readdirSync(path.join(repo, dir), { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && keep(d.name))
    .map((d) => path.relative(repo, path.join(d.parentPath, d.name)));

/** The cache folder for the current types (node_modules/.cache/eslint/<sha256>). */
function cacheFolder() {
  const files = ["package-lock.json", "eslint.config.mjs", "tsconfig.build.json"];
  for (const pkg of readdirSync(path.join(repo, "packages")).sort()) {
    const dir = path.join("packages", pkg);
    files.push(path.join(dir, "tsconfig.json"));
    files.push(
      ...walk(path.join(dir, "src"), (name) =>
        pkg === "installer-android" ? true : name.endsWith(".d.ts") || name.endsWith(".json")
      )
    );
    for (const out of ["dist", "build"])
      try {
        files.push(...walk(path.join(dir, out), (name) => name.endsWith(".d.ts")));
      } catch {
        // no such output folder
      }
  }
  const hash = createHash("sha256");
  for (const f of files.sort()) hash.update(f + "\0").update(readFileSync(path.join(repo, f)));
  return path.join(repo, "node_modules", ".cache", "eslint", hash.digest("hex")) + path.sep;
}

const args = process.argv.slice(2);
const folder = cacheFolder();
// the caches of other types are spent: one folder is kept
try {
  for (const old of readdirSync(path.dirname(folder)))
    if (old !== path.basename(folder))
      rmSync(path.join(path.dirname(folder), old), { recursive: true });
} catch {
  // no cache yet
}
try {
  execFileSync(
    process.execPath,
    [
      path.join(repo, "node_modules", "eslint", "bin", "eslint.js"),
      "--cache",
      "--cache-strategy",
      "content",
      "--cache-location",
      folder,
      ...(args.length ? args : ["."])
    ],
    { cwd: repo, stdio: "inherit" }
  );
} catch (e) {
  process.exit(e.status ?? 1);
}
