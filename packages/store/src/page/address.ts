// SPDX-License-Identifier: GPL-3.0-only
// Where the page finds the store service.

export const BASE = "http://127.0.0.1:2790";
const SERVICE_ID = "TizenShelf.Svc";
const PAGE_SERVICE_IDS = ["TizenShelf.SvcA", "TizenShelf.SvcB"];
const KEPT_SERVICE = "tizenshelf.service";

interface TizenInstall {
  systeminfo: { getCapability(key: string): unknown };
  application: { getCurrentApplication(): { appInfo: { installDate: Date } } };
}

/** The TV's Tizen version, without what follows the point; 0 when the TV does not say. */
export function tizenMajor(): number {
  try {
    const { systeminfo } = (window as unknown as { tizen: TizenInstall }).tizen;
    return (
      parseInt(String(systeminfo.getCapability("http://tizen.org/feature/platform.version")), 10) ||
      0
    );
  } catch {
    return 0;
  }
}

/**
 * The id by which this page starts the service. From Tizen 6.0 on every web service runs in one
 * process of the TV, which still ends the service of the old store as the page of the new one opens,
 * and goes by its id: one that is started by the same id some two seconds after that end is taken
 * for the old one and ended with it (6.0: not started at all until the TV restarts). So there each
 * install starts the service by the other one of two ids than the install before it. The apps' look
 * for updates, and TVs with a process for each service, use the one id that all versions have.
 */
export function serviceId(): string {
  let install: number;
  try {
    const tizen = (window as unknown as { tizen: TizenInstall }).tizen;
    if (tizenMajor() < 6) return SERVICE_ID;
    install = tizen.application.getCurrentApplication().appInfo.installDate.getTime();
  } catch {
    return SERVICE_ID;
  }
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT_SERVICE) ?? "{}") as Record<string, unknown>;
    const last = PAGE_SERVICE_IDS.indexOf(String(kept.id));
    if (last >= 0 && kept.install === install) return PAGE_SERVICE_IDS[last];
    const id = PAGE_SERVICE_IDS[last === 0 ? 1 : 0];
    localStorage.setItem(KEPT_SERVICE, JSON.stringify({ id: id, install: install }));
    return id;
  } catch {
    // no storage
    return PAGE_SERVICE_IDS[0];
  }
}

/** A fresh random nonce of 32 hex digits. */
export function freshNonce(): string {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  let out = "";
  // Two hex digits per byte, without a branch on the random value (ES5: no padStart).
  for (let i = 0; i < bytes.length; i += 1) out += ("0" + bytes[i].toString(16)).slice(-2);
  return out;
}
