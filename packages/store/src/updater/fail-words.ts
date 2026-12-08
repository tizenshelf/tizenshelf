// SPDX-License-Identifier: GPL-3.0-only
// The sentence for an update that failed: the page's own words for an install's codes.

import { say, type Words } from "@tizenshelf/runtime/build/page/words";

/** Codes that share one sentence. */
const SAME: Record<string, string | undefined> = {
  FETCH_FAILED: "fail.download",
  FETCH_TIMEOUT: "fail.download",
  NOT_FOUND: "fail.download",
  HASH_MISMATCH: "fail.integrity",
  LENGTH_MISMATCH: "fail.integrity",
  TOO_LARGE: "fail.integrity",
  DAMAGED_PACKAGE: "fail.integrity",
  // the TV's sdbd takes connections only from the address in its Developer mode settings
  SDB_UNREACHABLE: "tv.title",
  SDB_CLOSED: "tv.title"
};

/** `self`: the store's own update, where "delete it, then install it here" would be wrong. */
export function failWords(words: Words, code: string, self: boolean): string {
  const own = self && code === "INSTALL_REFUSED_AUTHOR" ? "INSTALL_REFUSED_CERT" : code;
  return say(words, SAME[own] ?? "fail." + own) || say(words, "notice.failed");
}
