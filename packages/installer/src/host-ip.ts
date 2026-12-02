// Which of this computer's addresses the TV can reach (pure, so a phone can use it too).
// Written for TizenShelf (GPL-3.0).

export interface Interface {
  family: string;
  internal: boolean;
  address: string;
  netmask: string;
}

function toNumber(ip: string): number {
  return ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
}

/** This computer's IPv4 address on the network the TV is on, or null. */
export function hostIpFor(
  tvIp: string,
  interfaces: Record<string, Interface[] | undefined>
): string | null {
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      const mask = toNumber(entry.netmask);
      // JavaScript's bit operators work on 32 signed bits; the comparison is on both sides alike.
      if ((toNumber(entry.address) & mask) === (toNumber(tvIp) & mask)) return entry.address;
    }
  }
  return null;
}
