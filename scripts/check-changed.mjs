// The quick local check: only what changed since the base (default origin/main, or --base <ref>),
// committed or not. Prettier and ESLint on the changed files; the build (which type-checks every
// package) and the tests of the touched packages, under c8 at the floors of .c8rc.json, for the
// changed source files.
// --all runs the full `npm run check` instead; CI always runs the full one.
//
//   npm run check:changed -- [--base origin/main] [--all]
//
// `--guard` is what `npm run check` calls first: it stops a local full check unless FULL=1 or CI.
// Written for TizenShelf (GPL-3.0).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// The compiled folder of each package c8 measures (.c8rc.json).
const COVERED = { core: "dist", "catalog-tools": "dist", runtime: "build", store: "build" };

/** What to run for these changed files (paths relative to the repo). */
export function plan(files) {
  const pkgs = [...new Set(files.map((f) => /^packages\/([^/]+)\//.exec(f)?.[1]).filter(Boolean))];
  const coverage = files.flatMap((f) => {
    const m = /^packages\/([^/]+)\/src\/(.+)\.tsx?$/.exec(f);
    return m && COVERED[m[1]] && !f.endsWith(".d.ts")
      ? ["packages/" + m[1] + "/" + COVERED[m[1]] + "/" + m[2] + ".js"]
      : [];
  });
  return {
    prettier: files,
    eslint: files.filter((f) => /\.(m|c)?js$|\.tsx?$/.test(f)),
    pkgs,
    // a package's tests; a root script's own test file (scripts/x.mjs: scripts/x.test.mjs)
    tests: pkgs
      .map((p) => "packages/" + p + "/test")
      .concat(
        files
          .filter((f) => /^scripts\/[^/]+\.mjs$/.test(f))
          .map((f) => f.replace(/(\.test)?\.mjs$/, ".test.mjs"))
      ),
    coverage
  };
}

/** The files changed since the merge base with `base`, committed or not, that still exist. */
export function changedFiles(base) {
  const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).split("\n");
  const since = git("merge-base", base, "HEAD")[0];
  return [
    ...new Set([
      ...git("diff", "--name-only", "--diff-filter=d", since),
      ...git("ls-files", "--others", "--exclude-standard")
    ])
  ].filter((f) => f && existsSync(path.join(repo, f)));
}

function run(cmd, args, env) {
  console.log("> " + [cmd, ...args].join(" "));
  const r = spawnSync(cmd, args, { cwd: repo, stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function main(args) {
  if (args.includes("--guard")) {
    if (process.env.FULL || process.env.CI) return;
    console.error("npm run check is the full check CI runs: use npm run check:changed (or FULL=1)");
    process.exit(1);
  }
  if (args.includes("--all")) return run("npm", ["run", "check"], { FULL: "1" });
  const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "origin/main";
  const files = changedFiles(base);
  if (!files.length) return console.log("nothing changed since " + base);
  const p = plan(files);
  const bin = (name) => path.join(repo, "node_modules", ".bin", name);
  // --built: the gate (gate.mjs) already ran Prettier and the build
  if (!args.includes("--built")) {
    run(bin("prettier"), ["--check", "--ignore-unknown", ...p.prettier]);
    if (p.pkgs.length)
      run("npm", ["run", "--silent", p.coverage.length ? "coverage:build" : "build"]);
  }
  if (p.pkgs.includes("installer-android"))
    run(bin("tsc"), ["-p", "packages/installer-android", "--noEmit"]);
  if (p.eslint.length) run(bin("eslint"), ["--no-warn-ignored", ...p.eslint]);
  const tests = [...new Set(p.tests)].flatMap((t) =>
    !existsSync(path.join(repo, t))
      ? []
      : t.endsWith(".mjs")
        ? [t]
        : readdirSync(path.join(repo, t))
            .filter((n) => n.endsWith(".test.mjs"))
            .map((n) => t + "/" + n)
  );
  if (!tests.length) return;
  // test-tmp.mjs: a private TMPDIR, and a failure when a test leaves something in it.
  const node = [
    "node",
    "scripts/test-tmp.mjs",
    "--test-timeout=120000",
    "--test-force-exit",
    ...tests
  ];
  if (!p.coverage.length) return run(node[0], node.slice(1));
  // .c8rc.json's thresholds and exclusions, over the changed files only.
  run(bin("c8"), [...p.coverage.flatMap((f) => ["--include", f]), "--reporter=text", ...node]);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
