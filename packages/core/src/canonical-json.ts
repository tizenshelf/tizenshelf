// SPDX-License-Identifier: GPL-3.0-only
// Canonical JSON as TUF signs it (OLPC canonical JSON, as securesystemslib writes it).

// Keys sorted by code point, no whitespace, only backslash and double quote
// escaped inside strings (everything else, even a newline, goes out raw as
// UTF-8), integers only. Signatures cover exactly these bytes.

import { codedError } from "./errors";

function codePoints(text: string): number[] {
  const points: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    const next = text.charCodeAt(i + 1);
    if (unit >= 0xd800 && unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      points.push((unit - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000);
      i += 1;
    } else {
      points.push(unit);
    }
  }
  return points;
}

// Python sorts keys by code point; JavaScript's default sorts by UTF-16 unit,
// which differs for characters above U+FFFF.
function compareKeys(a: string, b: string): number {
  const left = codePoints(a);
  const right = codePoints(b);
  for (let i = 0; i < left.length && i < right.length; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return left.length - right.length;
}

function encode(value: unknown): string {
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "string") {
    return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  }
  if (typeof value === "number") {
    if (!isFinite(value) || Math.floor(value) !== value) {
      throw codedError("CANONICAL_UNSUPPORTED", "Canonical JSON has no floating point numbers");
    }
    // Past 2^53 JavaScript and Python no longer agree on the digits.
    if (Math.abs(value) > 9007199254740991) {
      throw codedError("CANONICAL_UNSUPPORTED", "Canonical JSON integers stop at 2^53 - 1");
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    return "[" + (value as unknown[]).map(encode).join(",") + "]";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(record)
        .sort(compareKeys)
        .map(function (key) {
          return encode(key) + ":" + encode(record[key]);
        })
        .join(",") +
      "}"
    );
  }
  throw codedError("CANONICAL_UNSUPPORTED", "Canonical JSON cannot hold a " + typeof value);
}

/** The canonical JSON text of `value`; throws `CANONICAL_UNSUPPORTED` for floats and non-JSON values. */
export function canonicalJson(value: unknown): string {
  return encode(value);
}
