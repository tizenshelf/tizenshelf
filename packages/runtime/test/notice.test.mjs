import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { FRESH_MS, isFresh, pendingNotice } = require("../build/page/notice.js");

const file = (apps) => JSON.stringify({ apps });

test("a notice is due for a new version that was not shown yet", () => {
  const raw = file({ TsAAAAAAAA: { version: "1.9.0", notified: false } });
  const due = { version: "1.9.0", language: "auto" };
  assert.deepEqual(pendingNotice(raw, "TsAAAAAAAA", null), due);
  assert.deepEqual(pendingNotice(raw, "TsAAAAAAAA", "1.8.0"), due);
});

test("it is shown once per version, and never when the store marked it notified", () => {
  const raw = file({ TsAAAAAAAA: { version: "1.9.0" } });
  assert.equal(pendingNotice(raw, "TsAAAAAAAA", "1.9.0"), null);
  assert.equal(
    pendingNotice(file({ TsAAAAAAAA: { version: "1.9.0", notified: true } }), "TsAAAAAAAA", null),
    null
  );
});

test("other apps, a missing file and damaged data give no notice", () => {
  const raw = file({ TsBBBBBBBB: { version: "2.0.0" } });
  assert.equal(pendingNotice(raw, "TsAAAAAAAA", null), null);
  assert.equal(pendingNotice(null, "TsAAAAAAAA", null), null);
  for (const junk of [
    "",
    "not json",
    "[]",
    "null",
    "{}",
    '{"apps":null}',
    '{"apps":{"TsAAAAAAAA":null}}',
    file({ TsAAAAAAAA: { version: 5 } }),
    file({ TsAAAAAAAA: { version: "" } }),
    file({ TsAAAAAAAA: { version: "1".repeat(41) } }),
    file({ TsAAAAAAAA: { version: "1.0 <b>" } }),
    file({ TsAAAAAAAA: { version: "Call this number" } })
  ]) {
    assert.equal(pendingNotice(junk, "TsAAAAAAAA", null), null, junk);
  }
});

test("the store's language comes along, if it looks like one", () => {
  const apps = { TsAAAAAAAA: { version: "v1.9.0" } };
  const language = (value) =>
    pendingNotice(JSON.stringify({ apps, language: value }), "TsAAAAAAAA", null).language;
  assert.deepEqual(["de", "sr-Latn", "auto"].map(language), ["de", "sr-Latn", "auto"]);
  assert.deepEqual([5, "", "<b>", "x".repeat(50), undefined].map(language), Array(5).fill("auto"));
});

test("a look counts for a quarter of an hour; a clock years off, either way, makes it old", () => {
  const now = 1e12;
  const fresh = (checkedAt) => isFresh(JSON.stringify({ checkedAt }), now);
  assert.deepEqual([now, now - FRESH_MS + 1, now + FRESH_MS - 1].map(fresh), [true, true, true]);
  assert.deepEqual(
    [now - FRESH_MS, now + FRESH_MS, 0, now * 2, "1", null].map(fresh),
    Array(6).fill(false)
  );
  assert.equal(isFresh(null, now), false);
});
