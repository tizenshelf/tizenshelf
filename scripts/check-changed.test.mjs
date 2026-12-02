import assert from "node:assert/strict";
import { test } from "node:test";
import { plan } from "./check-changed.mjs";

test("plan maps changed files to the checks to run", () => {
  const p = plan([
    "packages/core/src/hash.ts",
    "packages/store/src/page/app.tsx",
    "packages/cli/src/index.ts",
    "packages/core/src/types.d.ts",
    "scripts/check-changed.mjs",
    "docs/developers.md"
  ]);
  assert.deepEqual(p.pkgs, ["core", "store", "cli"]);
  assert.deepEqual(p.tests, [
    "packages/core/test",
    "packages/store/test",
    "packages/cli/test",
    "scripts/check-changed.test.mjs"
  ]);
  // only the packages .c8rc.json measures, in their compiled folders
  assert.deepEqual(p.coverage, ["packages/core/dist/hash.js", "packages/store/build/page/app.js"]);
  assert.deepEqual(p.eslint, p.prettier.slice(0, 5));
  assert.equal(p.prettier.length, 6);
});
