// SPDX-License-Identifier: GPL-3.0-only
// Test builds only: one status line per event in the shared folder, so a laptop can follow what the service does.

// The service's private folder cannot be read from the dev agent (EACCES across
// packages). A test build (TIZENSHELF_TEST_BUILD=1) therefore mirrors a minimal
// line per event to /home/owner/share/tizenshelf/test-status/<packageId>.jsonl,
// written with the link-safe writer. No secrets, no tokens, no debug ports.
// Release builds define the flag as false and none of this is reached.
// Every store (release or test) prunes what test builds left there: see pruneTestStatus.

import * as fs from "fs";
import { appendSafely, SHARED_DIR } from "@tizenshelf/runtime/build/service/files";
import { prepareShareDir } from "./share-dir";

declare const TIZENSHELF_TEST_BUILD: boolean | undefined;

export type StatusMirror = (
  event: string,
  detail?: Record<string, string | number | boolean | null>
) => void;

export const TEST_STATUS_DIR = SHARED_DIR + "/test-status";

/** Whether this bundle was built as a test build. */
export function isTestBuild(): boolean {
  return typeof TIZENSHELF_TEST_BUILD !== "undefined" && TIZENSHELF_TEST_BUILD;
}

/** A mirror that appends `{t, e, ...detail}` lines; a no-op unless `enabled`. */
export function createStatusMirror(
  packageId: string,
  now: () => Date,
  enabled: boolean = isTestBuild(),
  dir: string = TEST_STATUS_DIR
): StatusMirror {
  if (!enabled) {
    return function () {
      // Not a test build.
    };
  }
  return function (event, detail) {
    // A folder that is a link planted by another app is not written into.
    if (!prepareShareDir(dir)) return;
    appendSafely(
      dir + "/" + packageId + ".jsonl",
      JSON.stringify({ t: now().getTime(), e: event, ...detail }) + "\n"
    );
  };
}

// A test build's apps and store append to their log on every event; a week of silence means the
// test slot is gone (or idle long enough that its laptop check no longer needs the history).
const STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Deletes the `<packageId>.jsonl` logs in `dir` that nobody wrote to for `staleMs`, then the folder
 * when it is left empty. Only plain files directly in a real folder: a link (the folder or an entry)
 * is never followed or removed, and nothing outside `dir` is touched. Returns how many it deleted.
 */
export function pruneTestStatus(
  now: Date,
  dir: string = TEST_STATUS_DIR,
  staleMs: number = STALE_MS
): number {
  let removed = 0;
  try {
    if (!fs.lstatSync(dir).isDirectory()) return 0;
    fs.readdirSync(dir).forEach(function (name) {
      if (!/^[\w.-]+\.jsonl$/.test(name)) return;
      const file = dir + "/" + name;
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || now.getTime() - stat.mtime.getTime() < staleMs) return;
        fs.unlinkSync(file);
        removed += 1;
      } catch {
        // Gone already, or not ours to delete: the next start looks again.
      }
    });
    // Only an empty folder goes; a test app writing right now keeps it.
    fs.rmdirSync(dir);
  } catch {
    // No folder, or not empty.
  }
  return removed;
}
