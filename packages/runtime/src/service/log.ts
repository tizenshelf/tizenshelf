// SPDX-License-Identifier: GPL-3.0-only
// The app's runtime log, kept in the app's own private folder, never in the shared one.

import * as fs from "fs";
import * as path from "path";
import { appendSafely, isPlainOrMissing } from "./files";

const MAX_LOG_BYTES = 256 * 1024;
const MAX_WAITING_LINES = 200;

export type Logger = (event: string, detail?: unknown) => void;

export interface LogSink {
  log: Logger;
  /** Starts writing to `<dir>/tizenshelf.log`; what was logged before is written first. */
  attach(dir: string): void;
}

/**
 * A logger that holds its lines (at most 200) until the private folder is known,
 * then appends one JSON object per line to `<dir>/tizenshelf.log`. A file that is
 * a link is never written to; past 256 KiB the file moves to `tizenshelf.log.1`.
 * Logging never throws. Nothing secret goes in: no ports, no tokens.
 */
export function createLogSink(now: () => number): LogSink {
  let file: string | null = null;
  const waiting: string[] = [];
  const write = function (line: string): void {
    if (file === null) {
      if (waiting.length < MAX_WAITING_LINES) waiting.push(line);
      return;
    }
    try {
      if (
        fs.existsSync(file) &&
        fs.lstatSync(file).isFile() &&
        fs.statSync(file).size > MAX_LOG_BYTES
      ) {
        if (isPlainOrMissing(file + ".1")) fs.renameSync(file, file + ".1");
      }
    } catch {
      // The log is a convenience.
    }
    appendSafely(file, line);
  };
  return {
    log: function (event, detail) {
      write(JSON.stringify({ t: now(), e: event, x: detail === undefined ? null : detail }) + "\n");
    },
    attach: function (dir) {
      file = path.join(dir, "tizenshelf.log");
      waiting.splice(0).forEach(write);
    }
  };
}
