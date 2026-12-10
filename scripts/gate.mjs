// SPDX-License-Identifier: GPL-3.0-only
// The gate: for the files changed since the base (default origin/main, or --base <ref>), every
// check CI's `required` job and the commits workflow run on them, in the order that keeps the
// machine busy. The pre-push hook (.githooks/pre-push) runs it; `npm ci` installs the hook.
//
//   npm run gate -- [--base origin/main] [--list] [--all-languages] [--bench]
//
// 1. format, docs, secrets (gitleaks on the range), markers, commits, workflows, audit; the build
// 2. lint and the tests under c8 (check-changed.mjs), the fuzzers, the TV's Node 18.18.2 and
//    4.4.3, the Android installer's screenshots
// 3. the affected screens (verify-screens.mjs, whose verdict cache skips every render whose
//    inputs passed before), alone: they use every core, and a starved render times out. Here in
//    STRESS_LANGUAGES and any language whose strings changed; CI and --all-languages run all 29;
//    and the packed runtime on the tv-harness (runtime/scripts/harness-check.mjs)
// 4. the bench, alone, since it times things; its Chromium parts (page, module) only with --bench
// 5. when the screen selection itself changed: its mutation check (it rewrites build/)
// 6. when a screen the pictures show changed: the pictures still match (docs/screens/pictures.mjs);
//    when the page, the service or what measures it changed: the smooth.* budgets (smooth.mjs)
// CI-only steps (CI_ONLY) cannot run here; gate.test.mjs fails when a workflow gains a step this
// file does not know. --list prints what would run and why.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { changedFiles } from "./check-changed.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// What a pull request of text alone may change, as ci.yml's changes job reads it.
const TEXT = new RegExp(
  readFileSync(path.join(repo, "scripts", "text-only.txt"), "utf8")
    .trim()
    .split("\n")
    .join("|")
);
const GITLEAKS = {
  version: "8.30.1",
  sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"
};

// Each check: the workflow steps it stands for (gate.test.mjs), when it runs, its phase.
export const CHECKS = {
  format: { ci: ["npm run format:check"], phase: 1 },
  docs: { ci: ["npm run docs"], phase: 1, when: (f) => f.some((x) => TEXT.test(x)) },
  gitleaks: { ci: ["gitleaks"], phase: 1 },
  markers: { ci: ["markers"], phase: 1 },
  commits: {
    ci: ['npx commitlint --from "$BASE" --to "$HEAD"'],
    phase: 1
  },
  workflows: {
    ci: ["actionlint", "zizmor"],
    phase: 1,
    when: (f) => f.some((x) => x.startsWith(".github/"))
  },
  audit: {
    ci: ["npm audit --omit=dev --audit-level=moderate"],
    phase: 1,
    when: (f) => f.includes("package-lock.json")
  },
  build: {
    ci: ["npm run typecheck", "npm run build"],
    phase: 1,
    when: (f) => code(f)
  },
  tests: { ci: ["npm run lint", "npm run coverage"], phase: 2, when: (f) => code(f) },
  // What the screens render is the store's page, built from store, runtime and core (and the
  // dependencies); CI renders on every code change, its verdict cache skipping what passed.
  screens: {
    ci: ["screens"],
    phase: 3,
    when: (f) => pkgs(f, /^(core|runtime|store)$/) || f.includes("package-lock.json")
  },
  // The packed runtime on the tv-harness, under the TV's rules (runtime/scripts/harness-check.mjs).
  harness: {
    ci: ["runtime on the harness"],
    phase: 3,
    when: (f) => pkgs(f, /^(core|runtime)$/) || f.includes("package-lock.json")
  },
  selection: {
    ci: [],
    phase: 5,
    when: (f) => f.some((x) => /^packages\/store\/scripts\/(screen-keys|selection-check)/.test(x))
  },
  fuzz: { ci: ["fuzz"], phase: 2, when: (f) => code(f) },
  compat: {
    ci: ["release compatibility"],
    phase: 2,
    when: (f) =>
      pkgs(f, /^(core|catalog-tools|runtime|store)$/) ||
      /scripts\/(catalog|state)-compat\.mjs$/.test(f)
  },
  "tv-node": { ci: ["tv-node"], phase: 2, when: (f) => pkgs(f, /^(core|runtime|store)$/) },
  legacy: { ci: ["legacy"], phase: 2, when: (f) => code(f) },
  android: {
    ci: [
      "npm run build",
      "bash scripts/retry.sh npm run build:installer-android",
      "bash ../../../scripts/retry.sh ./gradlew robolectricSdk compileDebugUnitTestSources",
      "./gradlew verifyRoborazziDebug"
    ],
    phase: 2,
    when: (f) => pkgs(f, /^installer-android$/)
  },
  bench: { ci: ["bench"], phase: 4, when: (f) => benchParts(f).length > 0 },
  // The pictures of the site and the READMEs still match the renders they are made from.
  pictures: {
    ci: ["pictures"],
    phase: 6,
    when: (f) => f.some((x) => PICTURED.test(x))
  },
  // How smooth the page is on the TV profile, against the smooth.* budgets.
  smooth: {
    ci: ["smooth"],
    phase: 6,
    when: (f) => f.some((x) => SMOOTHED.test(x))
  }
};

// Workflow steps that are not checks, or that cannot run here, and why.
export const CI_ONLY = {
  setup: [
    "actions/checkout",
    "actions/setup-node",
    "actions/setup-java",
    "actions/cache",
    "actions/cache/restore",
    "actions/cache/save",
    "actions/upload-artifact",
    "actions/download-artifact",
    "bash scripts/retry.sh npm ci --ignore-scripts",
    "bash scripts/browser.sh",
    "bash ../scripts/browser.sh",
    "sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0",
    `{ echo "version=$(jq -r '.packages["node_modules/playwright-core"].version' package-lock.json)"; echo "image=$ImageOS-$ImageVersion"; } >> "$GITHUB_OUTPUT"`,
    `{ echo "version=$(node -p "require('playwright-core/package.json').version")"; echo "image=$ImageOS-$ImageVersion"; } >> "$GITHUB_OUTPUT"`,
    "paths",
    "harness",
    "mode",
    "sweep key",
    "release tags",
    "verdicts",
    "required",
    'echo "::notice title=screens skipped::this sweep already passed on the same page, fixtures, tools, tv-harness and languages ($KEY)"',
    'mkdir screens-passed && echo "$KEY" > screens-passed/key',
    '# A first push or a force push has no usable "before" commit.'
  ],
  "a second checkout in another folder and time zone": ["reproducible"],
  "GitHub's auto-merge for Dependabot's pull requests (merges nothing itself)": [
    'gh pr merge --auto --rebase "$PR_URL"'
  ],
  "the release bot's identity, main's history and the pull request's labels": [
    "actions/create-github-app-token",
    "orhun/git-cliff-action",
    "Decide what to do",
    "Open or update the release pull request",
    "Close a release pull request with nothing left to release",
    "Find the version to tag",
    "Tag a green release commit",
    "Read the tv-pass label"
  ],
  "this run's OIDC identity": ["sigstore/cosign-installer", "sigstore", "sigstore on 4.4.3"],
  "Windows, macOS and Linux runners": [
    "node scripts/build-sea.mjs out",
    "foreach ($file in Get-Item out\\tizenshelf-installer-*.exe) {",
    'for file in out/tizenshelf-installer-*; do "./$file" --self-check; done',
    "cd out",
    'echo "macOS arm64 did not build. The run goes on without it; re-run this job to add it." >> "$GITHUB_STEP_SUMMARY"'
  ],
  "the release sweep (screens.yml --full)": [
    'node packages/store/scripts/frames.mjs "$RUNNER_TEMP/frames" --runs 3 --budget'
  ],
  "GitHub's CodeQL service": ["github/codeql-action/init", "github/codeql-action/analyze"]
};

const PICTURED =
  /^(docs\/screens\/|packages\/store\/src\/page\/|packages\/store\/scripts\/verify-screens\.mjs$|packages\/installer-android\/android-src\/screenshots\/|site\/assets\/(screens\/|og\.jpg$))/;
const SMOOTHED =
  /^(packages\/store\/src\/|packages\/store\/scripts\/(smooth|smooth-probe|bench-store)\.mjs$|scripts\/bench-budgets\.json$)/;
const code = (files) => files.some((f) => !TEXT.test(f));
const pkgs = (files, re) => files.some((f) => re.test(/^packages\/([^/]+)\//.exec(f)?.[1] ?? ""));

// The parts of the bench a change can move (bench.mjs --only); CI runs every part.
const BENCH = [
  [/^packages\/store\/src\/page\//, ["size", "page"]],
  [/^packages\/store\/src\/service\//, ["size", "service", "install"]],
  [/^packages\/runtime\/(src|assets)\//, ["size", "module"]],
  [/^packages\/store\/(src|scripts|widget)\//, ["size", "service", "page", "module", "install"]],
  [/^packages\/tizen-emulator\//, ["page", "module"]],
  [
    /^packages\/core\/|^scripts\/(bench|calibrate)/,
    ["size", "service", "page", "module", "install"]
  ]
];
export const benchParts = (files) => {
  const parts = new Set();
  for (const f of files) {
    const hit = BENCH.find(([re]) => re.test(f));
    if (hit) hit[1].forEach((p) => parts.add(p));
  }
  return ["size", "service", "page", "module", "install"].filter((p) => parts.has(p));
};

const bin = (name) => path.join(repo, "node_modules", ".bin", name);
const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();

// gitleaks: the release CI uses, checked by sha256 and kept in node_modules/.cache
async function gitleaks() {
  const dir = path.join(
    repo,
    "node_modules",
    ".cache",
    "tizenshelf",
    "gitleaks-" + GITLEAKS.version
  );
  const exe = path.join(dir, "gitleaks");
  if (existsSync(exe)) return exe;
  const tarball = "gitleaks_" + GITLEAKS.version + "_linux_x64.tar.gz";
  const res = await fetch(
    "https://github.com/gitleaks/gitleaks/releases/download/v" + GITLEAKS.version + "/" + tarball
  );
  const bytes = Buffer.from(await res.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== GITLEAKS.sha256)
    throw new Error("gitleaks " + tarball + ": sha256 does not match");
  mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xz", "-C", dir, "gitleaks"], { input: bytes });
  return exe;
}

/** The commands of each check that runs for these files, in its phase. */
// The languages that break a layout first, at both widths and all three text sizes: English, the
// pseudo-language (every string made longer), Arabic (right to left), and from the strings
// themselves Greek (longest on average, 1.33 times English, and the longest of all in 84 of 332
// keys), Finnish (the longest unbreakable words) and Catalan (1.26 times English); all three
// were among the layout failures of 2026-12-04 (with lt, pt-PT, cs and nl).
export const STRESS_LANGUAGES = ["en", "xl", "ar", "el", "fi", "ca"];

/** The languages the gate renders: the stress set and any whose strings changed (all: null). */
export function screenLanguages(files, all) {
  if (all) return null;
  const index = readFileSync(path.join(repo, "packages/store/src/page/lang/index.ts"), "utf8");
  const codes = new Map(
    [...index.matchAll(/code: "([^"]+)",\s*file: "([^"]+)"/g)].map((m) => [m[2], m[1]])
  );
  const changed = files
    .map((f) => /^packages\/store\/src\/page\/lang\/(.+)\.json$/.exec(f)?.[1])
    .filter((f) => codes.has(f))
    .map((f) => codes.get(f));
  return [...new Set([...STRESS_LANGUAGES, ...changed])];
}

export function plan(files, { since, harness, allLanguages }) {
  const langs = screenLanguages(files, allLanguages);
  const node18 = ["volta", "run", "--node", "18.18.2", "node"];
  const range = since + "..HEAD";
  const cmds = {
    format: [[bin("prettier"), "--check", "--ignore-unknown", ...files]],
    docs: [["npm", "run", "--silent", "docs"]],
    gitleaks: [
      [
        "GITLEAKS",
        "git",
        "--redact",
        "--exit-code",
        "1",
        "--log-opts=--no-merges --first-parent " + range,
        "."
      ]
    ],
    markers: [["bash", "scripts/check-markers.sh"]],
    commits: [
      [bin("commitlint"), "--from", since, "--to", "HEAD"],
      ["bash", "scripts/check-authors.sh", since, "HEAD"]
    ],
    workflows: [["actionlint"], ["zizmor", "--persona", "pedantic", "--no-progress", "."]],
    audit: [["npm", "audit", "--omit=dev", "--audit-level=moderate"]],
    build: [
      ["npm", "run", "--silent", "build:test"],
      [bin("tsc"), "-p", "packages/installer-android", "--noEmit"]
    ],
    tests: [["node", "scripts/check-changed.mjs", "--built", "--base", since]],
    screens: [
      [
        "node",
        "packages/store/scripts/verify-screens.mjs",
        "SCRATCH",
        "--no-build",
        ...(langs ? ["--locales", langs.join(",")] : [])
      ]
    ],
    harness: [["node", "packages/runtime/scripts/harness-check.mjs"]],
    selection: [["node", "packages/store/scripts/selection-check.mjs", "SCRATCH"]],
    fuzz: [["node", "--test", "fuzz/parsers.js"]],
    compat: [
      ["node", "scripts/catalog-compat.mjs"],
      ["node", "scripts/state-compat.mjs"]
    ],
    "tv-node": [
      [
        ...node18,
        "scripts/test-tmp.mjs",
        ...["core", "runtime", "store"].flatMap((p) =>
          readdirTests(path.join("packages", p, "test"))
        )
      ]
    ],
    legacy: [["volta", "run", "--node", "4.4.3", "node", "scripts/legacy-node.cjs"]],
    android: [
      ["npm", "run", "--silent", "build:installer-android"],
      // The Android project is made by the step before: Gradle is pointed at it, not started in it.
      [
        "packages/installer-android/android/gradlew",
        "-p",
        "packages/installer-android/android",
        "verifyRoborazziDebug"
      ]
    ],
    bench: [["node", "scripts/bench.mjs", "--only", benchParts(files).join(",")]],
    pictures: [["node", "docs/screens/pictures.mjs", "--check"]],
    smooth: [
      [
        "node",
        "packages/store/scripts/smooth.mjs",
        "SCRATCH",
        "--art",
        "showcase",
        "--runs",
        "3",
        "--budget"
      ]
    ]
  };
  const env = { fuzz: { FUZZ_RUNS: "2000" }, screens: { TV_HARNESS: harness } };
  env.selection = env.screens;
  env.harness = env.screens;
  env.pictures = env.screens;
  env.smooth = env.screens;
  return Object.entries(CHECKS)
    .filter(([, c]) => !c.when || c.when(files))
    .map(([name, c]) => ({
      name,
      phase: c.phase,
      cmds: cmds[name],
      env: env[name]
    }));
}

function readdirTests(dir) {
  return execFileSync("git", ["ls-files", dir + "/*.test.mjs"], { cwd: repo, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
}

// One check: its commands one after the other, the output kept and shown when it fails.
function runCheck(check, scratch, leaks) {
  const started = Date.now();
  return check.cmds
    .reduce(
      (prev, cmd) =>
        prev.then(
          (out) =>
            new Promise((resolve, reject) => {
              const argv = cmd.map((a) =>
                a === "SCRATCH" ? scratch : a === "GITLEAKS" ? leaks : a
              );
              const p = spawn(argv[0], argv.slice(1), {
                cwd: repo,
                env: { ...process.env, ...check.env }
              });
              let text = out + "> " + argv.join(" ") + "\n";
              p.stdout.on("data", (d) => (text += d));
              p.stderr.on("data", (d) => (text += d));
              p.on("error", (e) => reject(Object.assign(e, { text: text + e.message })));
              p.on("close", (status) =>
                status === 0 ? resolve(text) : reject(Object.assign(new Error(), { text }))
              );
            })
        ),
      Promise.resolve("")
    )
    .then(
      (text) => ({ ...check, ok: true, text, s: (Date.now() - started) / 1000 }),
      (e) => ({ ...check, ok: false, text: e.text, s: (Date.now() - started) / 1000 })
    );
}

async function main(args) {
  const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "origin/main";
  const files = changedFiles(base);
  const since = git("merge-base", base, "HEAD");
  const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
  const planned = plan(files, { since, harness, allLanguages: args.includes("--all-languages") });
  // The bench's page and module parts time Chromium for a minute; here they wait for --bench
  // (CI runs every part). The size, service and install budgets take seconds and stay.
  const slow = args.includes("--bench") ? [] : ["page", "module"];
  const parts = benchParts(files).filter((p) => !slow.includes(p));
  const checks = planned
    .filter((c) => c.name !== "bench" || parts.length)
    .map((c) =>
      c.name === "bench"
        ? { ...c, cmds: [["node", "scripts/bench.mjs", "--only", parts.join(",")]] }
        : c
    );
  const unchanged = Object.keys(CHECKS).filter((name) => !planned.some((c) => c.name === name));
  const waiting = benchParts(files).filter((p) => slow.includes(p));
  if (args.includes("--list")) {
    for (const c of checks) console.log(c.phase + " " + c.name);
    return;
  }
  if (!files.length) return console.log("nothing changed since " + base);
  // the screens refuse a shots folder inside the repo; one folder per checkout, so the gates of
  // two worktrees never write into each other's
  const scratch = path.join(
    tmpdir(),
    "tizenshelf-gate-" + createHash("sha256").update(repo).digest("hex").slice(0, 8)
  );
  const leaks = await gitleaks();
  const started = Date.now();
  let failed = false;
  for (const phase of [1, 2, 3, 4, 5, 6]) {
    const now = checks.filter((c) => c.phase === phase);
    await Promise.all(
      now.map((c) =>
        runCheck(c, path.join(scratch, c.name), leaks).then((r) => {
          if (!r.ok) process.stdout.write(r.text);
          // the screens' own count: how many renders ran and how many the cache skipped
          const said = c.name === "screens" ? (/\d+ renders, .*/.exec(r.text)?.[0] ?? "") : "";
          console.log(
            (r.ok ? "ok   " : "FAIL ") + c.name.padEnd(10) + r.s.toFixed(1) + " s " + said
          );
          failed ||= !r.ok;
        })
      )
    );
    if (failed) break;
  }
  if (unchanged.length) console.log("skipped, nothing they check changed: " + unchanged.join(", "));
  if (waiting.length) console.log("skipped, --bench runs them: bench " + waiting.join(", "));
  console.log(
    "CI runs every check on the pull request, with all languages, and the steps only CI can" +
      " run: the second reproducible build, Sigstore, the other systems' installers, CodeQL"
  );
  console.log(
    (failed ? "gate failed" : "gate passed") +
      " in " +
      ((Date.now() - started) / 1000).toFixed(1) +
      " s"
  );
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
