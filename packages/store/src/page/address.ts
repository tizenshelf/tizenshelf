// SPDX-License-Identifier: GPL-3.0-only
// Where the page finds the store service.

export const BASE = "http://127.0.0.1:2790";
const SERVICE_ID = "TizenShelf.Svc";
const PAGE_SERVICE_IDS = ["TizenShelf.SvcA", "TizenShelf.SvcB"];
const KEPT_SERVICE = "tizenshelf.service";

interface TizenVersions {
  systeminfo: { getCapability(key: string): unknown };
  application: { getCurrentApplication(): { appInfo: { version: string } } };
}

/**
 * The id by which this page starts the service. Tizen 6.0 blocks an id that is started between half
 * a second and a second after its service ended itself, until the TV restarts, and an update of the
 * store does just that: the service of the old version ends as the new page opens. So there each
 * version starts the service by the other one of two ids than the version before it. The apps' look
 * for updates and every other TV use the one id that all versions have.
 */
export function serviceId(): string {
  let version: string;
  try {
    const tizen = (window as unknown as { tizen: TizenVersions }).tizen;
    const platform = tizen.systeminfo.getCapability("http://tizen.org/feature/platform.version");
    if (!String(platform).startsWith("6.0")) return SERVICE_ID;
    version = tizen.application.getCurrentApplication().appInfo.version;
  } catch {
    return SERVICE_ID;
  }
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT_SERVICE) ?? "{}") as Record<string, unknown>;
    const last = PAGE_SERVICE_IDS.indexOf(String(kept.id));
    if (last >= 0 && kept.version === version) return PAGE_SERVICE_IDS[last];
    const id = PAGE_SERVICE_IDS[last === 0 ? 1 : 0];
    localStorage.setItem(KEPT_SERVICE, JSON.stringify({ id: id, version: version }));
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
