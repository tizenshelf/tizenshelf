import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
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

test("an unknown command names itself and the help", async () => {
  const { code, errors, text } = await run(["frobnicate"]);
  assert.equal(code, 2);
  assert.equal(errors, "tizenshelf: unknown command 'frobnicate'. Run tizenshelf --help.");
  assert.equal(text, "");
});

test("help lists the commands; each command has its own", async () => {
  const top = await run(["--help"]);
  assert.equal(top.code, 0);
  assert.match(top.text, /^ {2}check {3}Scan an app as the catalog does\.$/m);
  assert.doesNotMatch(top.text, /--entry/);
  const pack = await run(["pack", "--help"]);
  assert.equal(pack.code, 0);
  assert.match(pack.text, /--sign FILE {2}sign with a TizenBrew Installer configuration/);
  assert.equal((await run(["help", "pack"])).text, pack.text);
});

test("--version prints the newest release", async () => {
  const { code, text } = await run(["--version"]);
  assert.equal(code, 0);
  assert.match(text, /^tizenshelf \d+\.\d+\.\d+$/);
});

test("usage and input errors exit 2 and point at the help", async () => {
  const none = await run(["pack", moduleDir()]);
  assert.equal(none.code, 2);
  assert.equal(
    none.errors,
    "tizenshelf: pack needs --out FILE, the app file to write.\nRun tizenshelf pack --help."
  );
  const gone = await run(["check", path.join(tempDir(), "gone")]);
  assert.equal(gone.code, 2);
  assert.match(gone.errors, /^tizenshelf: There is no file or folder .*gone\.\nCheck the path/);
});

test("check reads a folder through a link to it", async () => {
  const link = path.join(tempDir(), "link");
  symlinkSync(moduleDir(), link);
  const { code, errors, text } = await run(["check", link]);
  assert.equal(code, 0, errors);
  assert.match(text, /## Decision/);
});
