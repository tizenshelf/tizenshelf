// The process a widget's service runs in, without a browser.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);

test(
  "a service sees no process but its own, its CPU time counts, and it can stop",
  { skip: process.platform !== "linux" && "needs Linux" },
  async () => {
    const {
      serviceCpuMs,
      startServiceProcess,
      stopServiceProcess
    } = require("../dist/service-process.js");
    const { SERVICE_RUNNER } = require("../dist/stubs/service.js");
    const dir = mkdtempSync(join(tmpdir(), "service-process-"));
    let child;
    try {
      writeFileSync(join(dir, "runner.cjs"), SERVICE_RUNNER);
      const file = join(dir, "service.js");
      writeFileSync(
        file,
        `module.exports.onStart = function () {
          var seen = require("fs").readdirSync("/proc").filter(function (n) { return /^\\d+$/.test(n); });
          var signal = "sent";
          try { process.kill(${String(process.pid)}, 0); } catch (e) { signal = e.code; }
          for (var used = 0; used < 300000; used = process.cpuUsage().user) {}
          console.log(JSON.stringify({ seen: seen, signal: signal }));
          setInterval(function () {}, 1000);
        };
        module.exports.onStop = function () { console.log("stopped"); };`
      );
      child = startServiceProcess(join(dir, "runner.cjs"), { file });
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk) => (output += chunk));
      const closed = once(child, "close");
      await Promise.race([once(child.stdout, "data"), closed]);
      assert.deepEqual(JSON.parse(output), { seen: ["1"], signal: "ESRCH" });
      assert.ok(serviceCpuMs(child) >= 200);
      await stopServiceProcess(child);
      await closed;
      assert.equal(child.exitCode, 0);
      assert.match(output, /stopped/);
    } finally {
      child?.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
