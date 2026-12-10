// The TV page's floor is checked by the lint: an API Chromium 47 lacks fails it.
import assert from "node:assert/strict";
import test from "node:test";
import { ESLint } from "eslint";
import config from "../eslint.config.mjs";

test("the page's lint fails an API Chromium 47 does not have, and passes one it has", async () => {
  const floor = config.find((block) => block.plugins?.compat);
  assert.ok(floor.files.some((glob) => glob.startsWith("packages/store/src/page/")));
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: [{ ...floor, files: ["**/*.js"] }]
  });
  const lint = async (code) =>
    (await eslint.lintText(code, { filePath: "page.js" }))[0].messages.map((m) => m.ruleId);
  assert.deepEqual(await lint("export const v = Object.values({ a: 1 });"), ["compat/compat"]);
  assert.deepEqual(await lint("export const k = Object.keys({ a: 1 });"), []);
});
