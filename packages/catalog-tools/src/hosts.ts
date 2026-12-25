// SPDX-License-Identifier: GPL-3.0-only
// What kind of place a host is: this TV itself, a device on the home network, or the internet,
// and for an internet host, the domain that one owner registered.

import { getDomain } from "tldts";

const LOOPBACK = /^(?:localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/;
// Private, link-local, shared (carrier) and unspecified IPv4 addresses, private IPv6 ranges, and
// the names a home network gives its own devices.
const HOME_NETWORK =
  /^(?:10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|0\.0\.0\.0|\[?f[cd][0-9a-f]{2}:[0-9a-f:]*\]?|\[?fe80:[0-9a-f:]*\]?|[a-z0-9-]+|.+\.(?:local|lan|home\.arpa|internal))$/i;

// Kept free for examples and tests (RFC 2606): nobody can register a name under these.
const RESERVED = /\.(?:example|invalid|test)$/i;

/** A name that cannot exist on the internet, so nobody can receive what is sent to it. */
export function isReservedName(host: string): boolean {
  return RESERVED.test(host);
}

/**
 * The hosts the owner accepted for every app, from the catalog's accepted-hosts.json:
 * [{ "host", "gives", "why" }]. Each is one exact name; a wrong file is refused, not read in part.
 */
export function readAcceptedHosts(text: string): string[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("accepted-hosts.json is not a list");
  return list.map((item: unknown) => {
    const { host, gives, why } = (item ?? {}) as Record<string, unknown>;
    if (typeof host !== "string" || !/^(?:[a-z0-9-]+\.)+[a-z]+$/.test(host))
      throw new Error(`accepted-hosts.json: ${JSON.stringify(host)} is not one exact host name`);
    if (typeof gives !== "string" || !gives || typeof why !== "string" || !why)
      throw new Error(`accepted-hosts.json: ${host} needs "gives" and "why"`);
    return host;
  });
}

/** The TV itself. */
export function isLoopback(host: string): boolean {
  return LOOPBACK.test(host);
}

/** A device on the home network (or the TV's own wildcard address), never the internet. */
export function isHomeNetwork(host: string): boolean {
  return !isLoopback(host) && HOME_NETWORK.test(host);
}

/**
 * The domain one owner registered, by the public suffix list: `cdn.example.com` and
 * `api.example.com` share `example.com`, but `a.github.io` and `b.github.io` do not share
 * anything, because anyone can register under `github.io`. An address has no domain: itself.
 */
export function domainOf(host: string): string {
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}
