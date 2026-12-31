// SPDX-License-Identifier: GPL-3.0-only
// Staging a package where the TV's installer can read it: a folder every app of this user can write.

// vd_appinstall needs a path in the shared folder, so the file is staged under a random
// name, created exclusively (an existing file or link is refused), checked after writing,
// and deleted the moment the install is over. No fixed name is ever used.

import * as crypto from "crypto";
import * as fs from "fs";
import { alloc } from "@tizenshelf/core/dist/buffers";
import { codedError } from "@tizenshelf/core/dist/errors";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";

const MODE_644 = 420;

/** Creates the folder if it is missing and refuses one that is a link or not a folder. */
export function ensureRealDir(dir: string): void {
  makeFolders(dir);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(dir);
  } catch {
    throw codedError("STAGE_FAILED", "The staging folder cannot be used");
  }
  if (!stat.isDirectory())
    throw codedError("STAGE_FAILED", "The staging folder is not a real folder");
}

/**
 * Writes `data` to `<dir>/<32 random hex>.<kind>`, never over anything that exists; returns the path.
 * The TV goes by the end of the name.
 */
export function stageFile(dir: string, data: Buffer, kind: "wgt" | "tpk" = "wgt"): string {
  ensureRealDir(dir);
  const file = dir + "/" + crypto.randomBytes(16).toString("hex") + "." + kind;
  let fd: number;
  try {
    fd = fs.openSync(file, "wx", MODE_644);
  } catch {
    throw codedError("STAGE_FAILED", "The package could not be staged");
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) {
      throw codedError("STAGE_FAILED", "The staged file is not a plain file");
    }
    let offset = 0;
    while (offset < data.length) {
      offset += fs.writeSync(fd, data, offset, data.length - offset, null);
    }
    fs.fchmodSync(fd, MODE_644);
  } catch (error) {
    fs.closeSync(fd);
    unstage(file);
    throw error;
  }
  fs.closeSync(fd);
  return file;
}

const PIECE_BYTES = 256 * 1024;

/** The SHA-256 of a staged file, read in pieces: the service holds the whole package already. */
export function stagedSha256(file: string): string {
  const hash = crypto.createHash("sha256");
  const piece = alloc(PIECE_BYTES);
  const fd = fs.openSync(file, "r");
  try {
    for (;;) {
      const read = fs.readSync(fd, piece, 0, PIECE_BYTES, null);
      if (read === 0) return hash.digest("hex");
      hash.update(piece.slice(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Resolves once the staged file would outlast a power cut, or the TV cannot say so. */
export function flushStaged(file: string): Promise<void> {
  return new Promise(function (resolve) {
    fs.open(file, "r", function (failed, fd) {
      if (failed) {
        resolve();
        return;
      }
      fs.fsync(fd, function () {
        fs.close(fd, function () {
          resolve();
        });
      });
    });
  });
}

/** Deletes a staged file; a missing one is fine. */
export function unstage(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
}

const STAGED_NAME = /^[0-9a-f]{32}\.(wgt|tpk)$/;

/**
 * Deletes staged packages older than `maxAgeMs`: an install cut short by the TV going off, or the
 * service being stopped, leaves its package (up to 200 MB) in a folder nothing else cleans.
 * Only plain files with a staging name are touched; a fresh one may be an install under way.
 */
export function sweepStaged(dir: string, nowMs: number, maxAgeMs: number): void {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  names.forEach(function (name) {
    if (!STAGED_NAME.test(name)) return;
    const file = dir + "/" + name;
    try {
      const stat = fs.lstatSync(file);
      if (stat.isFile() && nowMs - stat.mtime.getTime() > maxAgeMs) fs.unlinkSync(file);
    } catch {
      // Gone meanwhile.
    }
  });
}
