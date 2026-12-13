// SPDX-License-Identifier: GPL-3.0-only
// The sentence for an update that failed: the page's own words for an install's codes.

import { say, type Words } from "@tizenshelf/runtime/build/page/words";
import { SAME } from "../page/fail-codes";

// the TV's sdbd takes connections only from the address in its Developer mode settings
const TV = ["SDB_UNREACHABLE", "SDB_CLOSED"];

/** `self`: the store's own update, where "delete it, then install it here" would be wrong. */
export function failWords(words: Words, code: string, self: boolean): string {
  const own = self && code === "INSTALL_REFUSED_AUTHOR" ? "INSTALL_REFUSED_CERT" : code;
  const key = TV.includes(own) ? "tv.title" : "fail." + (SAME[own] ?? own);
  return say(words, key) || say(words, "notice.failed");
}
