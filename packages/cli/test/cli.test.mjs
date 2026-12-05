import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { moduleDir, run, tempDir } from "./helpers.mjs";

const missing = async (url) => {
  throw Object.assign(new Error(`${url}: HTTP 404`), { code: "DOWNLOAD_FAILED" });
};

test("a missing repository says so and what to do", async () => {
  const { code, errors } = await run(["check", "gh/nobody/nothing"], { fetchBytes: missing });
  assert.equal(code, 2);
  assert.equal(
    errors,
    "tizenshelf: GitHub has no repository nobody/nothing (HTTP 404).\n" +
      "Check the name, or pass a folder instead."
  );
});

test("usage and input errors exit 2 and point at the help", async () => {
  const none = await run(["pack", moduleDir()]);
  assert.equal(none.code, 2);
  assert.equal(none.errors, "tizenshelf: pack needs --out FILE, the app file to write.");
  const gone = await run(["check", path.join(tempDir(), "gone")]);
  assert.equal(gone.code, 2);
  assert.match(gone.errors, /^tizenshelf: There is no file or folder .*gone\.\nCheck the path/);
});
