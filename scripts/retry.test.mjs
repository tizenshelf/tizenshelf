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

test("GitHub's token service answering text instead of a token is an outside service", () => {
  const r = retry(
    "echo \"getting key from Fulcio: fetching ambient OIDC credentials: invalid character 'u' looking for beginning of value\"; exit 1"
  );
  assert.match(r.stdout, /::error title=outside service::.* failed 3 times/);
  // a workflow that may not ask for a token at all is not: it fails at once
  const none = retry('echo "error fetching ID token: no providers available"; exit 1');
  assert.doesNotMatch(none.stdout, /trying again|outside service/);
});

test("Gradle's distribution server refusing with 403 is an outside service", () => {
  const r = retry(
    'echo "Server returned HTTP response code: 403 for URL: https://services.gradle.org/distributions/gradle-9.8.2-all.zip"; exit 1'
  );
  assert.match(r.stdout, /::error title=outside service::.* failed 3 times/);
  // a 403 from anywhere else is no outside failure: a missing permission stays one
  const other = retry(
    'echo "Server returned HTTP response code: 403 for URL: https://example.test/"; exit 1'
  );
  assert.doesNotMatch(other.stdout, /trying again|outside service/);
});

test("a server error as curl and git word it is an outside service", () => {
  const r = retry('echo "curl: (22) The requested URL returned error: 503"; exit 22');
  assert.match(r.stdout, /::error title=outside service::.* failed 3 times/);
  // a 404 is a wrong address, which no wait mends
  const wrong = retry('echo "curl: (22) The requested URL returned error: 404"; exit 22');
  assert.doesNotMatch(wrong.stdout, /trying again|outside service/);
});
