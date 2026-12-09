// SPDX-License-Identifier: GPL-3.0-only
// Safe file access for the service: private folders for the app's own state, and a few small reads and writes in the shared folder.

import * as constants from "constants";
import * as fs from "fs";
import * as path from "path";
import { alloc } from "@tizenshelf/core/dist/buffers";

export const SHARED_DIR = "/home/owner/share/tizenshelf";
const MAX_READ_BYTES = 64 * 1024;
const NOFOLLOW = constants.O_NOFOLLOW;

// Node 4 has no recursive mkdir.
export function makeFolders(dir: string): void {
  try {
    if (fs.existsSync(dir)) return;
    makeFolders(path.dirname(dir));
    fs.mkdirSync(dir);
  } catch {
    // A missing folder shows up as a failed write by the caller.
  }
}

/** Whether `file` is a regular file or does not exist: a link planted there is refused. */
export function isPlainOrMissing(file: string): boolean {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return true;
  }
}

/** Appends a line to a file we own in a folder others may write to, never following a link there. */
export function appendSafely(file: string, line: string): boolean {
  if (!isPlainOrMissing(file)) return false;
  try {
    const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | NOFOLLOW;
    const fd = fs.openSync(file, flags, 0o600);
    try {
      fs.writeSync(fd, line);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch {
    return false;
  }
}

/** Replaces a file's content, never following a link; false when it could not be done. */
export function writeSafely(file: string, text: string): boolean {
  if (!isPlainOrMissing(file)) return false;
  try {
    const flags = constants.O_WRONLY | constants.O_TRUNC | constants.O_CREAT | NOFOLLOW;
    const fd = fs.openSync(file, flags, 0o600);
    try {
      fs.writeSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * A small text file, or null when it is missing, large, or not a plain file. A link is refused,
 * and a FIFO is opened without waiting for a writer and then refused.
 */
export function readSmallFile(file: string): string | null {
  let fd = -1;
  try {
    fd = fs.openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
    const data = alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const got = fs.readSync(fd, data, read, stat.size - read, null);
      if (got === 0) break;
      read += got;
    }
    return data.toString("utf8", 0, read);
  } catch {
    return null;
  } finally {
    if (fd >= 0) fs.closeSync(fd);
  }
}
