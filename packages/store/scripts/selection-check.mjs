// SPDX-License-Identifier: GPL-3.0-only
// Proves the screens check's selection safe by mutation: for a sample of the page's modules (one per
// screen, the shared kit, a module whose style reaches other screens) and a language file, it
// changes the built file so that what it draws changes (every element it creates gets an attribute,
// every style rule it adds an outline), renders every state before and after (en and it, 1920x1080,
// 100 %) and fails when a render whose output changed was not selected, that is, would
// have been skipped as passed before. A mutation that changes no render fails too (the sample
// would prove nothing). Renders that differ between five identical runs (a clock on screen) are
// left out. About four minutes; the gate runs it when the selection's code changed (scripts/gate.mjs).
//
//   node packages/store/scripts/selection-check.mjs [work-dir]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.join(root, "..", "..");
const work = path.resolve(process.argv[2] ?? path.join(tmpdir(), "tizenshelf-selection"));
mkdirSync(work, { recursive: true });
const build = path.join(root, "build", "page");

/** The sample: built modules (their output and style) and a language file. */
const SAMPLE = [
  "screens/settings/developer.js",
  "app-view.js",
  "board-row.js",
  "search-view.js",
  "screens/settings/health.js",
  "screens/first-run.js",
  "kit.js",
  "home-hero.js"
];
const LANG = path.join(root, "src", "page", "lang", "it.json");

/** Every element the module creates gets data-mut; every style rule it adds gets an outline. */
function mutateModule(text) {
  const h = /\(0, (preact_\d*)\.h\)\(/g;
  const ns = h.exec(text)?.[1];
  let out = text.replace(/"(?:[^"\\]|\\.)*"/g, (lit) =>
    /[.#a-z*\]][^"]*\{/.test(lit) && lit.includes(":")
      ? lit.replace(/\{/g, "{outline-style:dotted;")
      : lit
  );
  if (ns)
    out =
      out.replace(h, "__mutH(") +
      `\nfunction __mutH() { var v = ${ns}.h.apply(null, arguments); if (v && typeof v.type === "string") v.props["data-mut"] = "1"; return v; }\n`;
  return out;
}
const mutateLang = (text) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(JSON.parse(text)).map(([k, v]) => [k, v + " Mut"])),
    null,
    2
  );

const run = (name, args) => {
  const dir = path.join(work, name);
  try {
    execFileSync(
      "node",
      [
        path.join(root, "scripts", "verify-screens.mjs"),
        dir,
        "--no-build",
        "--no-perf",
        "--shots",
        "none",
        "--locales",
        "en,it",
        "--sizes",
        "1920",
        "--scale",
        "100",
        ...args
      ],
      { cwd: repo, stdio: "ignore" }
    );
  } catch {
    // a failed check is not this tool's business: the renders and their snapshots are
  }
  return JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8"));
};
// the digest of no snapshot: a render that threw before it was taken
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const snapshots = (report) =>
  new Map(report.filter((r) => r.check === "snapshot").map((r) => [r.render, r.detail]));
const rendered = (report) =>
  new Set(
    report
      .filter((r) => !["static", "fixtures", "perf"].includes(r.render))
      .map((r) => r.render.replace(/ \(throttled\)$/, ""))
  );

execFileSync("npm", ["run", "build", "--silent"], { cwd: repo, stdio: "inherit" });
const cache = path.join(work, "cache.json");
// the baseline, five times: its verdicts fill the cache; a render that differs between them is
// unstable (art that loads late, a clock), and a change is one no baseline run showed
writeFileSync(cache, "{}");
const a = snapshots(run("base-a", ["--full", "--snapshot", "--cache", cache]));
const seen = new Map([...a].map(([k, v]) => [k, new Set([v])]));
for (const n of [2, 3, 4, 5])
  for (const [k, v] of snapshots(
    run("base-" + n, ["--full", "--snapshot", "--cache", path.join(work, "x.json")])
  ))
    seen.get(k)?.add(v);
const unstable = new Set([...seen.keys()].filter((k) => seen.get(k).size > 1));
const broken = [...a.keys()].filter((k) => a.get(k) === EMPTY);
if (broken.length) {
  console.log("FAIL the baseline did not render: " + broken.join(", "));
  process.exit(1);
}

const results = [];
for (const target of [...SAMPLE.map((f) => path.join(build, f)), LANG]) {
  // a language file changes twice, as a build does: the source and its copy in build/page/lang
  const files = target === LANG ? [LANG, path.join(build, "lang", "it.json")] : [target];
  const originals = files.map((f) => readFileSync(f, "utf8"));
  files.forEach((f, i) =>
    writeFileSync(f, target === LANG ? mutateLang(originals[i]) : mutateModule(originals[i]))
  );
  try {
    const name = path.basename(target).replace(/\W/g, "-");
    // each sample starts from the baseline's verdicts
    const own = path.join(work, name + ".json");
    copyFileSync(cache, own);
    const selected = rendered(run(name + "-sel", ["--cache", own]));
    const after = snapshots(
      run(name + "-all", ["--full", "--snapshot", "--cache", path.join(work, "y.json")])
    );
    results.push({ target, selected, after });
  } finally {
    files.forEach((f, i) => writeFileSync(f, originals[i]));
  }
}
const changed = ({ after }) =>
  [...after.keys()].filter((k) => !unstable.has(k) && !seen.get(k)?.has(after.get(k)));
const missed = (r) => changed(r).filter((k) => !r.selected.has(k));
// A render that looks missed may only vary from run to run: three more baselines decide.
if (results.some((r) => missed(r).length))
  for (const n of [6, 7, 8])
    for (const [k, v] of snapshots(
      run("base-" + n, ["--full", "--snapshot", "--cache", path.join(work, "x.json")])
    )) {
      if (!seen.get(k)?.has(v)) unstable.add(k);
      seen.get(k)?.add(v);
    }
const problems = [];
for (const r of results) {
  console.log(
    path.relative(root, r.target).padEnd(40) +
      " changed " +
      String(changed(r).length).padStart(3) +
      ", selected " +
      String(r.selected.size).padStart(3) +
      ", missed " +
      missed(r).length
  );
  if (!changed(r).length) problems.push(r.target + ": the mutation changed no render");
  for (const m of missed(r)) problems.push(r.target + ": " + m + " changed but was not selected");
}
console.log(unstable.size + " unstable renders left out: " + [...unstable].join(", "));
for (const p of problems) console.log("FAIL " + p);
process.exit(problems.length ? 1 : 0);
