// SPDX-License-Identifier: GPL-3.0-only
// Addresses and words that more than one page uses.
export const BASE = "/tizenshelf/";
export const SITE = "https://tizenshelf.github.io" + BASE;
export const REPO = "https://github.com/tizenshelf/tizenshelf";
export const CATALOG_REPO = REPO + "-catalog";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** "19 Dec", with the year when it is not this one. */
export function dayText(iso) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const text = `${String(day)} ${MONTHS[month - 1]}`;
  return year === new Date().getUTCFullYear() ? text : `${text} ${String(year)}`;
}
