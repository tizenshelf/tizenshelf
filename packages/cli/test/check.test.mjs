import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { moduleDir, run, tempDir } from "./helpers.mjs";

test("a clean package: report and exit 0", async () => {
  const { code, text } = await run(["check", moduleDir()]);
  assert.equal(code, 0);
  assert.match(text, /^## Decision/);
  assert.match(text, /## Findings\n\nNone\./);
});

test("an eval in the package: exit 1 and the finding in the report", async () => {
  const dir = moduleDir({ "app.js": "var x = eval(window.name);\n" });
  const { code, text } = await run(["check", dir]);
  assert.equal(code, 1);
  assert.match(text, /`eval` in `app\.js:1`/);
});

test("--json is one machine-readable line", async () => {
  const dir = moduleDir({ "app.js": "eval(1)" });
  const { code, text } = await run(["check", dir, "--json"]);
  const result = JSON.parse(text);
  assert.equal(code, 1);
  assert.equal(result.clean, false);
  assert.equal(result.findings[0].rule, "eval");
  assert.match(result.report, /## Decision/);
});

test("a new host against the current catalog entry is listed as added", async () => {
  const dir = moduleDir({ "app.js": 'fetch("https://tracker.example/x")' });
  const previous = path.join(tempDir(), "previous.json");
  writeFileSync(
    previous,
    JSON.stringify({
      id: "demo-app",
      name: "Demo",
      summary: "Demo",
      category: "tools",
      kind: "tizenbrew-app",
      source: { type: "npm", package: "demo-app", version: "0.9.0", maintainers: ["dev"] },
      artifact: { url: "https://registry.invalid/a.tgz", sha256: "a".repeat(64), size: 10 },
      author: { name: "dev", confirmed: true },
      badge: "reviewed",
      privileges: [],
      hosts: [],
      minTizen: "3.0",
      debugStart: false,
      rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
    })
  );
  const { code, text } = await run(["check", dir, "--previous", previous]);
  assert.equal(code, 0);
  assert.match(text, /## Hosts\n\n- Added: `tracker\.example`/);
  assert.match(text, /It talks to new hosts/);
});

test("not an app and a bad command", async () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "x.txt"), "x");
  const bad = await run(["check", dir]);
  assert.equal(bad.code, 1);
  assert.match(bad.errors, /Not an app/);
  assert.equal((await run(["nope"])).code, 2);
});
