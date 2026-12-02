// The store's private data folder and the token the page needs to talk to the service.
// Ported from the NuvioTVSmart fork (GPL-3.0).

// The folder no other package can open (they get EACCES), which an update
// keeps and an uninstall wipes. The service writes it; the page reads the
// same folder as tizen.filesystem's "wgt-private" root. Tizen 7 and later
// reach it through /home/owner; older TVs keep it under /opt/usr/home/owner,
// so both are tried.

import * as crypto from "crypto";
import * as fs from "fs";
import { readSmallFile } from "@tizenshelf/runtime/build/service/files";
import { writeFileAtomic } from "./state";

export const PACKAGE_ID = "TizenShelf";
export const TOKEN_FILE = "token";
const DATA_ROOTS = ["/home/owner/apps_rw", "/opt/usr/home/owner/apps_rw"];
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export interface FindOptions {
  /** Tests only: the folders that hold `<package>/data`. */
  roots?: string[];
  packageId?: string;
}

/** The first data folder the service can write, or null. */
export function findDataDir(options?: FindOptions): string | null {
  const roots = options?.roots ?? DATA_ROOTS;
  const packageId = options?.packageId ?? PACKAGE_ID;
  for (let i = 0; i < roots.length; i += 1) {
    const dir = roots[i] + "/" + packageId + "/data";
    try {
      if (fs.statSync(dir).isDirectory()) {
        fs.accessSync(dir, 2); // W_OK
        return dir;
      }
    } catch {
      // Not this TV's layout.
    }
  }
  return null;
}

/** A new 32-byte token, written where only the store's page can read it. */
export function createToken(dir: string): string {
  const token = crypto.randomBytes(32).toString("hex");
  writeFileAtomic(dir + "/" + TOKEN_FILE, token);
  return token;
}

/**
 * The token in the folder; a missing, unreadable or malformed file gets a
 * fresh one (never a fallback to "no token"), and the page reads the file again.
 */
export function loadToken(dir: string): string {
  const text = readSmallFile(dir + "/" + TOKEN_FILE);
  return text !== null && TOKEN_PATTERN.test(text) ? text : createToken(dir);
}
