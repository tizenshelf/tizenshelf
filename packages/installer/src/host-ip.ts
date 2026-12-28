// SPDX-License-Identifier: GPL-3.0-only
// Which of this computer's addresses the TV can reach (pure, so a phone can use it too).

export interface Interface {
  family: string;
  internal: boolean;
  address: string;
  netmask: string;
}

/**
 * The names that containers, virtual machines and VPNs give their adapters: Docker, Podman, libvirt,
 * VirtualBox, VMware, Hyper-V and WSL, WireGuard, Tailscale, ZeroTier, OpenVPN and the VPNs of macOS.
 * They have a home-network address with no TV behind it. A Hyper-V switch on the real adapter is named
 * by the person who made it, and stays.
 */
const NOT_HOME =
  /^(docker|br-[0-9a-f]{12}$|podman|cni|veth[0-9a-f]{6}|virbr|vboxnet|vmnet|bridge1\d\d$|utun|tun|tap|wg|tailscale|zt|vEthernet \((WSL|Default Switch|nat)|VMware|VirtualBox|OpenVPN)/i;

/** The addresses on networks that a TV can be on. A host that names no adapter left the others out. */
export function homeAddresses(entries: (Interface & { name?: string })[]): string[] {
  return entries
    .filter(({ internal, name }) => !internal && !NOT_HOME.test(name ?? ""))
    .map(({ address }) => address);
}

function toNumber(ip: string): number {
  return ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
}

/**
 * This computer's IPv4 address on the network the TV is on, or null. When more than one network
 * covers the TV's address (a VPN, a second adapter), the narrowest is the one the TV is on, as
 * routing picks it.
 */
export function hostIpFor(
  tvIp: string,
  interfaces: Record<string, Interface[] | undefined>
): string | null {
  let best: { address: string; mask: number } | null = null;
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      const mask = toNumber(entry.netmask);
      // JavaScript's bit operators work on 32 signed bits; the comparison is on both sides alike.
      if ((toNumber(entry.address) & mask) !== (toNumber(tvIp) & mask)) continue;
      if (!best || mask > best.mask) best = { address: entry.address, mask };
    }
  }
  return best ? best.address : null;
}
