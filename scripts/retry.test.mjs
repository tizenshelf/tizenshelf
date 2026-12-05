// retry.sh tries again only what failed as an outside service fails, and says so at the end.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("retry.sh", import.meta.url));
// The shell text is fixed; anything from outside (a path) goes in as an argument: $1, $2...
const retry = (shell, ...args) =>
  spawnSync("bash", [script, "bash", "-c", shell, "bash", ...args], {
    encoding: "utf8",
    env: { ...process.env, RETRY_WAITS: "0 0" }
  });

test("a refusal is tried three times and ends as an outside-service error", () => {
  const r = retry('echo "Received status code 429 Too Many Requests"; exit 3');
  assert.equal(r.status, 3);
  assert.equal(r.stdout.match(/^Received status code 429/gm).length, 3);
  assert.match(r.stdout, /::error title=outside service::.* failed 3 times/);
});

test("a failure of another kind is not tried again", () => {
  const r = retry('echo "error TS2322: Type string is not assignable"; exit 2');
  assert.equal(r.status, 2);
  assert.equal(r.stdout.match(/^error TS2322/gm).length, 1);
  assert.doesNotMatch(r.stdout, /outside service/);
});

test("a command that comes through on a later try passes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "retry-"));
  try {
    const mark = path.join(dir, "tried");
    const r = retry(
      '[ -e "$1" ] && exit 0; touch "$1"; echo "npm error code ETIMEDOUT"; exit 1',
      mark
    );
    assert.equal(r.status, 0);
    assert.match(r.stdout, /trying again/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
