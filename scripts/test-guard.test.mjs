import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const guard = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-guard.cjs");
const run = (code, context = "child") =>
  spawnSync(process.execPath, ["--require", guard, "-e", code], {
    env: { ...process.env, NODE_TEST_CONTEXT: context, TEST_GUARD_MS: "300" },
    encoding: "utf8",
    timeout: 20000
  });

test("a test process kept alive fails fast, naming what is open", () => {
  const out = run("require('node:http').createServer().listen(0, '127.0.0.1');");
  assert.equal(out.status, 1);
  assert.match(out.stderr, /made no progress for 0\.3 s; open: Server 127\.0\.0\.1:\d+/);
});

test("a loop with no handle is named as such, and a process that ends is left alone", () => {
  const loop = run("(function again() { setImmediate(again); })();");
  assert.equal(loop.status, 1);
  assert.match(loop.stderr, /open: no handle/);
  assert.equal(run("setTimeout(function () {}, 100);").status, 0);
  // a slow file that keeps reporting is progress, however long it takes in all
  const slow = run(
    "var n = 0; var t = setInterval(function () { process.stdout.write('ok\\n'); if (++n === 8) clearInterval(t); }, 100);"
  );
  assert.equal(slow.status, 0, slow.stderr);
  // the runner itself is not guarded
  assert.equal(run("setTimeout(function () {}, 600);", "").status, 0);
});
