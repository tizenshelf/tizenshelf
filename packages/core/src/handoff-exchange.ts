// SPDX-License-Identifier: GPL-3.0-only
// The secrets of the second handoff exchange (docs/handoff.md), worked out the same way by the installer
// and by the store on the TV from an ECDH secret that never crosses the network.

import * as crypto from "crypto";
import { fromString } from "./buffers";

/** Node's name for P-256, and the length of a public key on it (uncompressed). */
export const EXCHANGE_CURVE = "prime256v1";
export const EXCHANGE_KEY_BYTES = 65;

export interface ExchangeSecrets {
  /** The key that seals the certificate, and that signs the acknowledgement. */
  seal: Buffer;
  /** Six digits. Both sides show the same ones only when nobody sits between them. */
  number: string;
}

export function hmacSha256(key: Buffer, parts: (string | Buffer)[]): Buffer {
  const hmac = crypto.createHmac("sha256", key);
  parts.forEach(function (part) {
    hmac.update(part);
  });
  return hmac.digest();
}

/**
 * `shared` is the x coordinate of the ECDH point; `installer` and `store` are the public keys of the
 * two sides as they crossed the network.
 */
export function exchangeSecrets(
  serveId: string,
  shared: Buffer,
  installer: Buffer,
  store: Buffer
): ExchangeSecrets {
  const secret = hmacSha256(fromString(serveId, "hex"), [shared]);
  const digits = hmacSha256(secret, ["number", installer, store]).readUInt32BE(0) % 1000000;
  return {
    seal: hmacSha256(secret, ["seal", installer, store]),
    number: ("00000" + String(digits)).slice(-6)
  };
}
