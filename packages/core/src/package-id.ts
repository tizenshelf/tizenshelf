// SPDX-License-Identifier: GPL-3.0-only
// Stable package ids and always-rising widget versions for packed apps.

import * as crypto from "crypto";
import { codedError } from "./errors";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const MAX_COUNTER = 65535;

/**
 * The Tizen package id of a catalog entry: "Os" and the first 8 base32
 * characters (RFC 4648 alphabet) of the SHA-256 of the entry id. Ten letters
 * and digits, stable for the life of the entry.
 */
export function packageIdFor(entryId: string): string {
  const digest = crypto.createHash("sha256").update(entryId, "utf8").digest();
  let bits = 0;
  let value = 0;
  let text = "";
  for (let i = 0; i < digest.length && text.length < 8; i += 1) {
    value = (value << 8) | digest[i];
    bits += 8;
    while (bits >= 5 && text.length < 8) {
      text += ALPHABET.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return "Ts" + text;
}

/** The package id that an entry's app has on the TV: a .tpk keeps its own. */
export function entryPackageId(entry: { id: string; package?: string }): string {
  return entry.package ?? packageIdFor(entry.id);
}

/**
 * The package id of an app that is only tried, when it may not have the name of `packageIdFor`:
 * "TsTry" and five characters of the key's hash. The lower-case letters keep it apart from every
 * name of a catalog entry.
 */
export function trialPackageIdFor(key: string): string {
  return "TsTry" + packageIdFor(key).slice(2, 7);
}

/** The Tizen id of an app that a TizenShelf installed or tried, whatever certificate it had. */
export const PACKED_APP_ID = /^Ts(?:Try[A-Z2-7]{5}|[A-Z2-7]{8})\./;

/**
 * The widget version for the store's install counter n (1, 2, ...):
 * 1.<n / 256>.<n % 256>, so every install is an upgrade to the TV whatever the
 * module's own version says. Throws VERSION_EXHAUSTED above 65,535.
 * An app that is only tried counts below 1.0.0: the approved app is always an upgrade of it, and
 * `counterOf` never takes it for an app of the catalog.
 */
export function widgetVersionFor(counter: number, trial?: boolean): string {
  if (Math.floor(counter) !== counter || counter < 1) {
    throw codedError("VERSION_INVALID", "The install counter must be a whole number from 1");
  }
  if (counter > MAX_COUNTER) {
    throw codedError("VERSION_EXHAUSTED", "A widget version cannot count past 65,535 installs");
  }
  return (trial ? "0." : "1.") + String(Math.floor(counter / 256)) + "." + String(counter % 256);
}

/**
 * The install counter a widget version came from; null for a version `widgetVersionFor` never
 * gives (with the same `trial`), which is a package the store did not make.
 */
export function counterOf(version: string, trial?: boolean): number | null {
  const match = /^[01]\.(\d{1,3})\.(\d{1,3})$/.exec(version);
  const counter = match ? Number(match[1]) * 256 + Number(match[2]) : 0;
  if (counter < 1 || counter > MAX_COUNTER) return null;
  return widgetVersionFor(counter, trial) === version ? counter : null;
}
