// SPDX-License-Identifier: GPL-3.0-only
// SHA-256 helpers for checking downloads against pinned hashes.

import * as crypto from "crypto";
import { codedError } from "./errors";

export function sha256Hex(data: Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/**
 * Throws `HASH_MISMATCH` unless `data` hashes to `expectedHex` (upper or lower
 * case). The comparison reads every character, so its time does not depend on
 * where the first difference is.
 */
export function verifySha256(data: Buffer, expectedHex: string): void {
  const actual = sha256Hex(data);
  const expected = expectedHex.toLowerCase();
  let difference = actual.length === expected.length ? 0 : 1;
  for (let i = 0; i < actual.length; i += 1) {
    difference |= actual.charCodeAt(i) ^ (expected.charCodeAt(i) || 0);
  }
  if (difference !== 0) {
    throw codedError("HASH_MISMATCH", "The download does not match its pinned hash");
  }
}
