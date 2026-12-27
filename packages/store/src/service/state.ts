// SPDX-License-Identifier: GPL-3.0-only
// Small JSON state files in the private data folder, written atomically.

import * as fs from "fs";
import * as path from "path";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";

const PRIVATE_MODE = 384; // 0600

/** The parsed file, or `fallback` when it is missing, not valid JSON, or not a list or object like it. */
export function readJson<T>(file: string, fallback: T): T {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as T | null;
    const alike =
      typeof saved === typeof fallback && Array.isArray(saved) === Array.isArray(fallback);
    return saved !== null && (fallback === null || alike) ? saved : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Writes `data` to a fresh `<file>.tmp` and renames it over `file`, so a
 * reader (or a power cut) sees the old file or the new one, never half of it.
 */
export function writeFileAtomic(file: string, data: string | Buffer): void {
  makeFolders(path.dirname(file));
  const temporary = file + ".tmp";
  try {
    fs.unlinkSync(temporary);
  } catch {
    // Nothing left over from an earlier write.
  }
  fs.writeFileSync(temporary, data, { mode: PRIVATE_MODE });
  // On disk before the rename: else a power cut soon after the first write of a file (the
  // certificate, the installed apps) can leave it empty, which reads as no file at all.
  const fd = fs.openSync(temporary, "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temporary, file);
}

export function writeJsonAtomic(file: string, value: unknown): void {
  writeFileAtomic(file, JSON.stringify(value));
}

/**
 * A file another app could have written (everything under /home/owner/share): it must be a plain
 * file, not a link, FIFO or device, and no larger than `maxBytes`. Null when it is not.
 */
export function readUntrusted(file: string, maxBytes: number): Buffer | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}
