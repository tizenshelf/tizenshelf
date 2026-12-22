// SPDX-License-Identifier: GPL-3.0-only
// The addresses the certificate handoff may be served from: the same rule as the store's (docs/handoff.md).

/**
 * The address in the link of the code that TizenShelf shows on the TV: tizenshelf://tv/<address>. Anyone
 * can make such a link, so it is one plain address of a home network and nothing else, or null.
 */
export function linkedTv(link: string): string | null {
  const ip = /^tizenshelf:\/\/tv\/((?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3})$/.exec(link)?.[1];
  return ip && privateLan(ip) ? ip : null;
}

/** 10/8, 172.16/12 or 192.168/16 and nothing else (no link-local, no shared 100.64/10 space). */
export function privateLan(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !(n >= 0 && n <= 255))) return false;
  return (
    parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168)
  );
}
