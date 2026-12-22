import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { previewCommand } from "../dist/commands/preview.js";
import { fakeTv } from "./fake-tv.mjs";
import { tempDir } from "./helpers.mjs";

const ENTRY_JSON = {
  id: "my-app",
  name: "My App",
  summary: "A test app.",
  category: "tools",
  kind: "wgt",
  source: {
    type: "github-release",
    repo: "me/my-app",
    ownerId: 1,
    tag: "v1.0.0",
    asset: "MyApp.wgt"
  },
  artifact: {
    url: "https://github.com/me/my-app/releases/download/v1.0.0/MyApp.wgt",
    sha256: "a".repeat(64),
    size: 1000
  },
  author: { name: "me", confirmed: false },
  badge: "community",
  privileges: [],
  hosts: [],
  minTizen: "3.0",
  debugStart: false,
  rollout: { approvedBy: "auto", mergedAt: "2026-12-12T00:00:00Z" }
};

function entryFile(dir, entry = ENTRY_JSON) {
  const file = path.join(dir, "entry.json");
  writeFileSync(file, JSON.stringify(entry));
  return file;
}

test("two previews in a row: the TV asks once", async () => {
  const file = entryFile(tempDir());
  const tv = await fakeTv();
  const lines = [];
  const run = () => previewCommand([file, "--tv", tv.address], (l) => lines.push(l), tv.deps);
  try {
    assert.equal(await run(), 0);
    assert.equal(await run(), 0);
    assert.equal(tv.bodies("POST /computer").length, 1);
    assert.equal(tv.bodies("POST /computer/preview")[1].entry.id, "my-app");
    assert.match(lines.at(-1), /"My App" is on the TV/);
  } finally {
    tv.close();
  }
});

test("an entry the catalog would refuse never reaches the TV", async () => {
  const file = entryFile(tempDir(), { ...ENTRY_JSON, hosts: "x" });
  const tv = await fakeTv();
  try {
    await assert.rejects(
      previewCommand([file, "--tv", tv.address], () => {}, tv.deps),
      /hosts/
    );
    assert.equal(tv.seen.length, 0);
  } finally {
    tv.close();
  }
});
