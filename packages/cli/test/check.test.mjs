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
  assert.match(text, /- `eval`: 1, \*\*1 new\*\*\n {2}- \*\*new\*\* `app\.js:1`/);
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

const demoEntry = {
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
};

test("missing pictures are hints, not failures", async () => {
  const file = path.join(tempDir(), "entry.json");
  writeFileSync(file, JSON.stringify(demoEntry));
  const resolver = { resolve: async () => ({ homepage: "https://demo.invalid" }) };
  const { code, text } = await run(["check", moduleDir(), "--entry", file], { resolver });
  assert.equal(code, 0);
  assert.match(text, /should have art\.hero/);
  assert.match(text, /three screenshots or more; it has 0/);
  assert.match(text, /GitHub names the website `https:\/\/demo\.invalid`/);
  const listed = { ...demoEntry, badge: "community", links: { homepage: "https://demo.invalid" } };
  writeFileSync(file, JSON.stringify(listed));
  const bare = await run(["check", moduleDir(), "--entry", file, "--json"], { resolver });
  assert.equal(bare.code, 0);
  assert.deepEqual(JSON.parse(bare.text).hints, [
    "A listed app should have at least one screenshot."
  ]);
});

test("a new host against the current catalog entry is listed as added", async () => {
  const dir = moduleDir({ "app.js": 'fetch("https://tracker.example.com/x")' });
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
  assert.match(text, /## Hosts\n\n- Added: `tracker\.example\.com`/);
  assert.match(text, /It talks to new domains: `tracker\.example\.com`/);
});

test("not an app and a bad command", async () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "x.txt"), "x");
  const bad = await run(["check", dir]);
  assert.equal(bad.code, 2);
  assert.match(bad.errors, /Not an app/);
  assert.equal((await run(["nope"])).code, 2);
});
