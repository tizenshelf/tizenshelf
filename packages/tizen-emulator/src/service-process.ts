// SPDX-License-Identifier: GPL-3.0-only
// A web service's process, apart from the emulator's: what runs in it can neither see nor signal
// the process that judges it. Linux only: `unshare` gives it its own user and process namespace.

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";

const TICKS_PER_SECOND = 100;
// How long a service has to stop before it is killed.
const STOP_MS = 5000;

/** Starts `runner` (SERVICE_RUNNER as a file) and sends it its configuration. */
export function startServiceProcess(runner: string, config: object): ChildProcess {
  const own = "--user --map-user=65534 --map-group=65534 --pid --fork --kill-child --mount-proc";
  const child = spawn("unshare", [...own.split(" "), process.execPath, runner], {
    // Only PATH is in the environment; the rest is sent as a message the runner reads first.
    env: { PATH: process.env.PATH ?? "" },
    stdio: ["pipe", "pipe", "pipe", "ipc"]
  });
  // One that ended early reports its exit, not that this did not reach it.
  child.send(config, () => undefined);
  return child;
}

/** The kernel's count of the CPU time the service used so far, or 0 before it begins and once it is gone. */
export function serviceCpuMs(child: ChildProcess): number {
  const pid = String(child.pid);
  try {
    // `unshare` itself only waits; the service is its one child.
    const service = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim();
    // Not begun, or gone. Without a number the next path would be the whole machine's /proc/stat.
    if (!service) return 0;
    const stat = readFileSync(`/proc/${service}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return ((Number(fields[11]) + Number(fields[12])) * 1000) / TICKS_PER_SECOND;
  } catch {
    return 0;
  }
}

/** Lets onStop() run for a few seconds; a service whose code never yields is killed after them. */
export function stopServiceProcess(child: ChildProcess): Promise<void> {
  return new Promise((done) => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      done();
      return;
    }
    const kill = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
    child.once("exit", () => {
      clearTimeout(kill);
      done();
    });
    // A message, because `unshare` passes no signal on.
    child.send("stop", () => undefined);
  });
}
