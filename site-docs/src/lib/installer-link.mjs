// SPDX-License-Identifier: GPL-3.0-only
// The link that opens the installer on an Android phone: tizenshelf://tv/<the TV's address>.

const BYTE = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const HOME = new RegExp(
  `^#((?:10\\.${BYTE}|172\\.(?:1[6-9]|2\\d|3[01])|192\\.168)\\.${BYTE}\\.${BYTE})$`
);

/**
 * The TV's address after the "#", or "". Anyone can make such a link, so it is a plain address of a
 * home network and nothing else, the same rule as the installer's (packages/installer/src/engine/lan.ts).
 */
export const tvAddress = (hash) => HOME.exec(hash)?.[1] ?? "";

/** The browser opens the app itself, or `fallback` on a phone that does not have it. */
export const installerLink = (address, fallback) =>
  `intent://tv/${address}#Intent;scheme=tizenshelf;` +
  "package=io.github.tizenshelf.tizenshelf.installer;" +
  `S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
