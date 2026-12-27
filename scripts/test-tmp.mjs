// Runs `node --test <args>` with a private TMPDIR, then fails if any test left a temporary
// file or folder behind (tests make theirs with core/test/temp-dir.mjs, which removes them),
// and removes that TMPDIR either way so a leaking test cannot fill the disk. test-guard.cjs fails a
// test file whose process is kept alive by something a test left open.
// On Linux a process may hold 4 GB: when assert.deepEqual finds two Buffers of a few megabytes
// unequal, it builds a list of the differences that takes all the memory of the computer. With the
// limit that test fails ("Array buffer allocation failed"), and the others run on.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(path.join(tmpdir(), "tizenshelf-test-"));
const guard = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-guard.cjs");
const env = {
  ...process.env,
  // each test file's process fails, naming what it left open, instead of hanging (test-guard.cjs)
  NODE_OPTIONS: [process.env.NODE_OPTIONS, "--require " + JSON.stringify(guard)]
    .filter(Boolean)
    .join(" "),
  TMPDIR: root,
  TEMP: root,
  TMP: root
};
// At least eight test files at once: most of their time is spent waiting on a browser, a socket or
// a timer, so on a four-core runner eight finish sooner than node's default of one per core but
// one. Node 18 (the TV's service) has no such flag and keeps its default.
const args = process.argv.slice(2);
if (
  Number(process.versions.node.split(".")[0]) >= 20 &&
  !args.some((a) => a.startsWith("--test-concurrency"))
)
  args.unshift("--test-concurrency=" + String(Math.max(8, availableParallelism() - 1)));
const limit = process.platform === "linux" ? ["prlimit", "--data=" + String(4 * 2 ** 30)] : [];
const [command, ...rest] = [...limit, process.execPath, "--test", ...args];
const run = spawnSync(command, rest, { env, stdio: "inherit" });
const left = readdirSync(root);
rmSync(root, { recursive: true, force: true });
if (left.length > 0) {
  console.error(`tests left ${left.length} temporary entries behind:`);
  const kinds = {};
  for (const name of left) {
    const k = name.replace(/-[^-]*$/, "");
    kinds[k] = (kinds[k] || 0) + 1;
  }
  console.error(kinds);
  process.exit(1);
}
process.exit(run.status === null ? 1 : run.status);
