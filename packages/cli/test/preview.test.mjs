import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { previewCommand } from "../dist/commands/preview.js";
import { tempDir } from "./helpers.mjs";

const TV = "192.0.2.7:2792/381504";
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

/** The phone page on the TV: a code pairs once, its cookie is good until the store page closes. */
function fakeTv() {
  const calls = [];
  let open = true;
  const post = async (url, body, cookie) => {
    calls.push({ url, body, cookie });
    if (url.endsWith("/pair")) {
      return body.code === "K7QF"
        ? { status: 200, body: null, cookie: "os_phone=abc" }
        : { status: 403, body: { code: "BAD_CODE" } };
    }
    if (cookie !== "os_phone=abc") return { status: 401, body: { code: "NOT_PAIRED" } };
    return open
      ? { status: 200, body: { ok: true } }
      : { status: 403, body: { code: "DEV_CLOSED" } };
  };
  return { calls, post, close: () => (open = false) };
}

test("two previews in a row: the second needs no code", async () => {
  const dir = tempDir();
  const ENTRY = entryFile(dir);
  const tv = fakeTv();
  const deps = { post: tv.post, sessionsFile: path.join(dir, "sessions.json") };
  const lines = [];
  const out = (line) => lines.push(line);
  await assert.rejects(previewCommand([ENTRY, "--tv", TV], out, deps), /needs --code/);
  assert.equal(await previewCommand([ENTRY, "--tv", TV, "--code", "K7QF"], out, deps), 0);
  assert.equal(await previewCommand([ENTRY, "--tv", TV], out, deps), 0);
  assert.deepEqual(
    tv.calls.map((call) => call.url.slice(call.url.lastIndexOf("/381504/") + 8)),
    ["pair", "dev/preview", "dev/preview"]
  );
  assert.equal(tv.calls[2].body.entry.id, "my-app");
  assert.match(lines[1], /"My App" is on the TV/);
  tv.close();
  await assert.rejects(previewCommand([ENTRY, "--tv", TV], out, deps), /For developers/);
});

test("an entry the catalog would refuse never reaches the TV", async () => {
  const dir = tempDir();
  const file = entryFile(dir, { ...ENTRY_JSON, hosts: "x" });
  const tv = fakeTv();
  const deps = { post: tv.post, sessionsFile: path.join(dir, "sessions.json") };
  await assert.rejects(
    previewCommand([file, "--tv", TV, "--code", "K7QF"], () => {}, deps),
    /hosts/
  );
  assert.equal(tv.calls.length, 0);
});
