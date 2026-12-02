import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { dueNotice } = require("../build/service/notice.js");

test("the service announces a version once, and remembers it in its private folder", () => {
  const dir = tempDir("os-notice-");
  const notice = path.join(dir, "updates.json");
  writeFileSync(
    notice,
    JSON.stringify({ apps: { TsAAAAAAAA: { version: "1.9.0", notified: false } } })
  );
  assert.equal(dueNotice("TsAAAAAAAA", dir, notice), "1.9.0");
  assert.equal(
    JSON.parse(readFileSync(path.join(dir, "notice-shown.json"), "utf8")).version,
    "1.9.0"
  );
  assert.equal(dueNotice("TsAAAAAAAA", dir, notice), null);
  writeFileSync(notice, JSON.stringify({ apps: { TsAAAAAAAA: { version: "1.9.1" } } }));
  assert.equal(dueNotice("TsAAAAAAAA", dir, notice), "1.9.1");
  assert.equal(dueNotice("TsBBBBBBBB", dir, notice), null);
  assert.equal(dueNotice("TsAAAAAAAA", dir, path.join(dir, "missing.json")), null);
  writeFileSync(path.join(dir, "notice-shown.json"), "not json");
  assert.equal(dueNotice("TsAAAAAAAA", dir, notice), "1.9.1");
});

test("by default the store's notice is read from the shared folder; none there, none due", (t) => {
  if (existsSync("/home/owner/share/tizenshelf/updates.json"))
    return t.skip("a TV's notice is here");
  const dir = tempDir("os-notice-");
  assert.equal(dueNotice("TsAAAAAAAA", dir), null);
  assert.equal(existsSync(path.join(dir, "notice-shown.json")), false);
});
