// SPDX-License-Identifier: GPL-3.0-only
// The gate and CI cannot drift apart: every step of a workflow a pull request runs is either a
// check the gate runs (gate.mjs CHECKS) or a step it names as setup or CI-only (CI_ONLY).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { benchParts, CHECKS, CI_ONLY, plan, screenLanguages, STRESS_LANGUAGES } from "./gate.mjs";

const flows = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");

/** Each step's label: its name, else its command's first line, else the action it uses. */
export function workflowSteps(text) {
  const out = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)- (name|run|uses|if|id|env|with|working-directory)\b/.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    // the step: its first line and every line indented deeper than its dash
    const block = [lines[i].slice(indent + 2)];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (lines[j].trim() !== "" && /^\s*/.exec(lines[j])[0].length <= indent) break;
      block.push(lines[j].slice(indent + 2));
    }
    const field = (k) => {
      const at = block.findIndex((l) => l.startsWith(k + ":"));
      if (at < 0) return null;
      const v = block[at].slice(k.length + 1).trim();
      return v === "|" || v === ">" ? (block[at + 1] ?? "").trim() : v;
    };
    const run = field("run");
    const uses = field("uses");
    if (run === null && uses === null) continue;
    out.push(field("name") ?? run ?? uses.replace(/@.*$/, ""));
  }
  return out;
}

test("every step of a pull request's workflows is a gate check or named CI-only", () => {
  const known = new Set([
    ...Object.values(CHECKS).flatMap((c) => c.ci),
    ...Object.values(CI_ONLY).flat()
  ]);
  const unknown = readdirSync(flows)
    .filter((f) => /^\s+pull_request(_target)?:/m.test(readFileSync(path.join(flows, f), "utf8")))
    .flatMap((f) =>
      workflowSteps(readFileSync(path.join(flows, f), "utf8"))
        .filter((s) => !known.has(s))
        .map((s) => f + ": " + s)
    );
  assert.deepEqual(unknown, [], "add these to scripts/gate.mjs (CHECKS or CI_ONLY)");
});

test("the step parser reads names, commands and actions", () => {
  const steps = workflowSteps(
    [
      "    steps:",
      "      - uses: actions/checkout@abc # v7",
      "        with:",
      "          fetch-depth: 2",
      "      - if: always()",
      "        name: bench",
      "        run: npm run bench",
      "      - run: |",
      "          one",
      "          two"
    ].join("\n")
  );
  assert.deepEqual(steps, ["actions/checkout", "bench", "one"]);
});

test("the plan follows the changed files", () => {
  const names = (files) => plan(files, { since: "x", harness: "h" }).map((c) => c.name);
  assert.deepEqual(names(["README.md"]), ["format", "docs", "gitleaks", "markers", "commits"]);
  const store = names(["packages/store/src/page/app.tsx"]);
  for (const n of ["build", "tests", "screens", "tv-node", "bench"])
    assert.ok(store.includes(n), n);
  assert.ok(!store.includes("android") && !store.includes("workflows"));
  assert.ok(names(["packages/installer-android/src/a.ts"]).includes("android"));
  // A change the store's page is not built from renders no screens here.
  assert.ok(!names(["packages/catalog-tools/src/scan.ts"]).includes("screens"));
  assert.ok(names(["packages/core/src/zip.ts"]).includes("screens"));
  assert.ok(names([".github/workflows/ci.yml"]).includes("workflows"));
});

test("the bench runs the parts a change can move", () => {
  assert.deepEqual(benchParts(["packages/store/src/page/app.tsx"]), ["size", "page"]);
  assert.deepEqual(benchParts(["packages/store/test/x.test.mjs"]), []);
  assert.deepEqual(benchParts(["packages/store/src/shared/a.ts"]), [
    "size",
    "service",
    "page",
    "module",
    "install"
  ]);
  assert.deepEqual(benchParts(["packages/cli/src/a.ts", "README.md"]), []);
});

test("the screens run the stress languages and any whose strings changed, or all of them", () => {
  assert.deepEqual(screenLanguages(["packages/store/src/page/app.tsx"]), STRESS_LANGUAGES);
  assert.deepEqual(screenLanguages(["packages/store/src/page/lang/ar-sa.json"]), STRESS_LANGUAGES);
  assert.deepEqual(screenLanguages(["packages/store/src/page/lang/pt-pt.json"]), [
    ...STRESS_LANGUAGES,
    "pt-PT"
  ]);
  assert.equal(screenLanguages([], true), null);
  const screens = (all) =>
    plan(["packages/store/src/page/app.tsx"], { since: "x", harness: "h", allLanguages: all })
      .find((c) => c.name === "screens")
      .cmds[0].join(" ");
  assert.match(screens(false), /--locales en,xl,ar,el,fi,ca$/);
  assert.doesNotMatch(screens(true), /--locales/);
});
