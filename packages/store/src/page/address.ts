// SPDX-License-Identifier: GPL-3.0-only
// Where the page finds the store service.

export const BASE = "http://127.0.0.1:2790";
export const SERVICE_ID = "TizenShelf.Svc";

/** A fresh random nonce of 32 hex digits. */
export function freshNonce(): string {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  let out = "";
  // Two hex digits per byte, without a branch on the random value (ES5: no padStart).
  for (let i = 0; i < bytes.length; i += 1) out += ("0" + bytes[i].toString(16)).slice(-2);
  return out;
}
