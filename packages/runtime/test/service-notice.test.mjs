import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { dueNotice, knownNotice, noticeFresh } = require("../build/service/notice.js");

const NOW = 1e12;

test("the service offers a version once, and tells the store so", () => {
  const dir = tempDir("os-notice-");
  const notice = path.join(dir, "updates.json");
  const write = (version, checkedAt = NOW) =>
    writeFileSync(
      notice,
      JSON.stringify({ apps: { TsAAAAAAAA: { version } }, checkedAt, language: "it" })
    );
  const due = (id = "TsAAAAAAAA", file = notice) => dueNotice(id, NOW, file);
  // An old look is not offered, and does not count as offered.
  write("1.9.0", NOW - 3600000);
  assert.deepEqual(due(), ["stale"]);
  assert.equal(noticeFresh(NOW, notice), false);
  write("1.9.0");
  assert.equal(noticeFresh(NOW, notice), true);
  assert.deepEqual(due(), ["ask", "1.9.0", "it"]);
  // the store hears that the app asks, so it does not ask too
  const asked = () => JSON.parse(readFileSync(path.join(dir, "asked-TsAAAAAAAA.json"), "utf8"));
  assert.deepEqual(asked(), { version: "1.9.0" });
  assert.deepEqual(due(), ["fresh"]);
  assert.deepEqual(knownNotice("TsAAAAAAAA", notice), { version: "1.9.0", language: "it" });
  write("1.9.1");
  assert.deepEqual(due(), ["ask", "1.9.1", "it"]);
  assert.deepEqual(asked(), { version: "1.9.1" });
  assert.deepEqual(due("TsBBBBBBBB"), ["fresh"]);
  assert.deepEqual(due("TsAAAAAAAA", path.join(dir, "missing.json")), ["stale"]);
  writeFileSync(path.join(dir, "asked-TsAAAAAAAA.json"), "not json");
  assert.deepEqual(due(), ["ask", "1.9.1", "it"]);
  write("1.9.2");
  knownNotice("TsAAAAAAAA", notice);
  assert.deepEqual(asked(), { version: "1.9.2" });
  // what cannot be remembered would be asked at every start
  rmSync(path.join(dir, "asked-TsAAAAAAAA.json"));
  symlinkSync(notice, path.join(dir, "asked-TsAAAAAAAA.json"));
  assert.deepEqual(due(), ["fresh"]);
});

test("by default the store's notice is read from the shared folder; none there, none due", (t) => {
  if (existsSync("/home/owner/share/tizenshelf/updates.json"))
    return t.skip("a TV's notice is here");
  assert.deepEqual(dueNotice("TsAAAAAAAA", NOW), ["stale"]);
});
