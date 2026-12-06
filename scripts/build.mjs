// SPDX-License-Identifier: GPL-3.0-only
// The build: every package compiled once by `tsc -b tsconfig.build.json` (project references, so
// each package after the ones it imports), keeping tsc's incremental state in
// node_modules/.cache/tsbuild so an unchanged package is not compiled again; then the runtime's
// bundle and the store widget, which esbuild joins from the compiled files.
//
//   node scripts/build.mjs [--maps]
//
// --maps is the build the tests and coverage run on: source maps next to the compiled files, so
// c8 reports the TypeScript lines. Without it (npm run build: releases, the catalog's tools) no
// map is written and any left from a --maps build is removed, so the shipped files are the same
// whichever build ran before. The widget and the runtime bundle come out the same either way:
// esbuild drops the map comments of what it joins.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const maps = process.argv.includes("--maps");
const solution = JSON.parse(readFileSync(path.join(repo, "tsconfig.build.json"), "utf8"));
// a reference names a package's folder (its tsconfig.json) or a config file of its own
const configOf = (dir) =>
  JSON.parse(
    readFileSync(
      path.join(repo, dir.endsWith(".json") ? dir : path.join(dir, "tsconfig.json")),
      "utf8"
    )
  );
const folderOf = (dir) => (dir.endsWith(".json") ? path.dirname(dir) : dir);

const run = (cmd, args) => execFileSync(cmd, args, { cwd: repo, stdio: "inherit" });

for (const { path: dir } of solution.references) {
  const { outDir, tsBuildInfoFile } = configOf(dir).compilerOptions;
  // tsc -b trusts its state over the folder: a deleted output folder would never be rebuilt.
  if (!existsSync(path.join(repo, folderOf(dir), outDir)))
    rmSync(path.join(repo, folderOf(dir), tsBuildInfoFile), { force: true });
}
// Through node, not node_modules/.bin: on Windows that entry is a .cmd file execFile cannot start.
run(process.execPath, [
  path.join(repo, "node_modules", "typescript", "bin", "tsc"),
  "-b",
  "tsconfig.build.json",
  ...(maps ? ["--sourceMap"] : [])
]);
if (!maps) {
  for (const { path: dir } of solution.references) {
    const out = path.join(repo, folderOf(dir), configOf(dir).compilerOptions.outDir);
    for (const name of readdirSync(out, { recursive: true }))
      if (String(name).endsWith(".js.map")) rmSync(path.join(out, String(name)));
  }
}
run("node", ["packages/runtime/scripts/bundle.mjs"]);
run("node", ["packages/store/scripts/build-widget.mjs"]);
