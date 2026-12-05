// SPDX-License-Identifier: GPL-3.0-only
// Test builds only: tells a laptop which DevTools port a packed app opened.

// The app's private folder cannot be read from the dev agent, and the TV's sdb shell will not
// list sockets. A test build (the store builds the runtime with TIZENSHELF_TEST_BUILD set when it
// is itself a test build) appends {t, e: "devtools", port} to
// /home/owner/share/tizenshelf/test-status/<packageId>.jsonl. Release bundles never define the
// flag and never write it. The port is not a secret from the LAN (DevTools is open while the
// app runs, see the spikes), and nothing else goes in the line.

import * as fs from "fs";
import { appendSafely, makeFolders, SHARED_DIR } from "./files";

declare const TIZENSHELF_TEST_BUILD: boolean | undefined;

export const TEST_STATUS_DIR = SHARED_DIR + "/test-status";

export function isTestBuild(): boolean {
  return typeof TIZENSHELF_TEST_BUILD !== "undefined" && TIZENSHELF_TEST_BUILD;
}

/** Appends the port line; does nothing in a release bundle or when the folder is a planted link. */
export function publishDevtoolsPort(
  packageId: string,
  port: number,
  now: () => number,
  enabled: boolean = isTestBuild(),
  dir: string = TEST_STATUS_DIR
): boolean {
  if (!enabled) return false;
  makeFolders(dir);
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  return appendSafely(
    dir + "/" + packageId + ".jsonl",
    JSON.stringify({ t: now(), e: "devtools", port: port }) + "\n"
  );
}
