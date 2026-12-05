// SPDX-License-Identifier: GPL-3.0-only
// Runs shell commands side by side, each one's output kept and shown when it ends, and fails when
// any of them failed. npm run check uses it for the checks that do not wait on each other.
//
//   node scripts/parallel.mjs "command one" "command two" ...
import { spawn } from "node:child_process";

const results = await Promise.all(
  process.argv.slice(2).map(
    (command) =>
      new Promise((resolve) => {
        const started = Date.now();
        const child = spawn(command, { shell: true });
        let text = "";
        child.stdout.on("data", (d) => (text += d));
        child.stderr.on("data", (d) => (text += d));
        child.on("close", (status) => {
          const s = ((Date.now() - started) / 1000).toFixed(1);
          process.stdout.write(status === 0 ? "" : text);
          console.log((status === 0 ? "ok   " : "FAIL ") + command + "  " + s + " s");
          resolve(status === 0);
        });
      })
  )
);
process.exit(results.every(Boolean) ? 0 : 1);
