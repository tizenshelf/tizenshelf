// SPDX-License-Identifier: GPL-3.0-only
// Codes of a failed job that say the same as another code (`fail.<code>`): the page's words for a
// failed install and the update screen's (updater/fail-words.ts) read them from here.

export const SAME: Record<string, string | undefined> = {
  ENOSPC: "INSTALL_STAGING_FAILED",
  STAGE_FAILED: "INSTALL_STAGING_FAILED",
  SDB_PUSH_FAILED: "INSTALL_STAGING_FAILED",
  FETCH_FAILED: "download",
  FETCH_TIMEOUT: "download",
  NOT_FOUND: "download",
  HASH_MISMATCH: "integrity",
  LENGTH_MISMATCH: "integrity",
  TOO_LARGE: "integrity",
  DAMAGED_PACKAGE: "integrity",
  BAD_SIGNATURE: "WRONG_SIGNER"
};
