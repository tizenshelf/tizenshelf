// SPDX-License-Identifier: GPL-3.0-only
// Preloaded into every test file's process by test-tmp.mjs. A server, socket, timer or child that a
// test leaves open keeps its process alive, and Node 18 (the TV's floor) then waits for it forever.
// A file whose tests report nothing for a minute (TEST_GUARD_MS; the slowest test here takes about
// 15 s) fails instead, naming what is open (Node 18 lists timers too; newer Nodes only servers,
// sockets and children). The tests report through stdout, so any write there is progress.
"use strict";

const LIMIT_MS = Number(process.env.TEST_GUARD_MS) || 60000;

/** A handle in words: its kind and, where known, its address, callback or process. */
function describe(handle) {
  const kind = handle.constructor ? handle.constructor.name : typeof handle;
  const at = typeof handle.address === "function" ? handle.address() : null;
  if (at && at.port !== undefined) return kind + " " + at.address + ":" + at.port;
  if (kind === "Timeout")
    return (
      kind + " " + (handle._onTimeout.name || "anonymous") + " (" + handle._idleTimeout + " ms)"
    );
  if (handle.pid !== undefined) return kind + " pid " + handle.pid + " " + handle.spawnfile;
  return kind;
}

/** Fails the process with what keeps it alive; `handles` excludes the process's own streams. */
function report(file, handles) {
  const open = handles.map(describe);
  console.error(
    "test-guard: " +
      file +
      " made no progress for " +
      LIMIT_MS / 1000 +
      " s; open: " +
      (open.join(", ") || "no handle (a loop of immediates or promises)")
  );
  process.exit(1);
}

// Only the per-file processes `node --test` starts, not the runner itself.
if (process.env.NODE_TEST_CONTEXT) {
  const timer = setTimeout(() => {
    const own = [process.stdin, process.stdout, process.stderr];
    report(
      process.argv[1],
      process._getActiveHandles().filter((h) => own.indexOf(h) < 0)
    );
  }, LIMIT_MS).unref();
  const write = process.stdout.write;
  process.stdout.write = function () {
    timer.refresh();
    return write.apply(this, arguments);
  };
}
