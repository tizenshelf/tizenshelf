// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { downloadIcons } from "../docs/screens/icons.mjs";

// 27 December 2026: GitHub's file server refused for a minute, and two runs said "wrong sha256".
test("an icon that the server refuses is told apart from a wrong one, and neither is kept", async (t) => {
  let status = 503;
  const server = createServer((_, answer) => answer.writeHead(status).end("not the icon"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = mkdtempSync(path.join(os.tmpdir(), "icons-"));
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true });
  });
  const url = `http://127.0.0.1:${server.address().port}/icon.png`;
  const entry = {
    id: "app",
    icon: { url, sha256: createHash("sha256").update("icon").digest("hex") }
  };

  // scripts/retry.sh asks again when it reads "HTTP 503".
  await assert.rejects(downloadIcons([entry], dir), /HTTP 503/);
  status = 200;
  await assert.rejects(downloadIcons([entry], dir), /does not match its sha256/);
  assert.deepEqual(readdirSync(dir), []);
});
