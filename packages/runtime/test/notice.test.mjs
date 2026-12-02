import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { pendingNotice } = require("../build/page/notice.js");

const file = (apps) => JSON.stringify({ apps });

test("a notice is due for a new version that was not shown yet", () => {
  const raw = file({ TsAAAAAAAA: { version: "1.9.0", notified: false } });
  assert.deepEqual(pendingNotice(raw, "TsAAAAAAAA", null), { version: "1.9.0" });
  assert.deepEqual(pendingNotice(raw, "TsAAAAAAAA", "1.8.0"), { version: "1.9.0" });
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
    file({ TsAAAAAAAA: { version: "x".repeat(41) } })
  ]) {
    assert.equal(pendingNotice(junk, "TsAAAAAAAA", null), null, junk);
  }
});
