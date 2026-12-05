// SPDX-License-Identifier: GPL-3.0-only
// Our folder inside /home/owner/share, which every app of this user can write.

import * as fs from "fs";
import * as path from "path";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";

const MODE_755 = 493;

/**
 * Makes sure `dir` is a real folder (not a link someone planted, which would send our writes and
 * our chmod somewhere else). Only a folder created by this call gets chmod 0755. False when it is
 * a link or not a folder.
 */
export function prepareShareDir(dir: string): boolean {
  let created = false;
  try {
    fs.lstatSync(dir);
  } catch {
    makeFolders(path.dirname(dir));
    try {
      fs.mkdirSync(dir);
      created = true;
    } catch {
      // Someone else made it first: the check below looks at what is there.
    }
  }
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
    if (created) fs.chmodSync(dir, MODE_755);
    return true;
  } catch {
    return false;
  }
}
