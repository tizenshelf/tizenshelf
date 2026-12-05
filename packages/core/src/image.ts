// SPDX-License-Identifier: GPL-3.0-only
// Reads the format and size of a catalog picture (PNG or JPEG) and checks it against its pin.

import { ART_MAX_BYTES, ICON_MAX_BYTES, SCREENSHOT_MAX_BYTES, type ImagePin } from "./catalog";
import { codedError } from "./errors";
import { verifySha256 } from "./hash";

export interface ImageInfo {
  format: "png" | "jpeg";
  width: number;
  height: number;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export type ImageKind = "icon" | "screenshot" | "hero" | "card";

const LIMITS: Record<ImageKind, { bytes: number; min: number; max: number; exact?: number[] }> = {
  icon: { bytes: ICON_MAX_BYTES, min: 64, max: 2048 },
  screenshot: { bytes: SCREENSHOT_MAX_BYTES, min: 320, max: 3840 },
  // Prepared art is drawn at its own size, so it must be exactly that size.
  hero: { bytes: ART_MAX_BYTES, min: 1080, max: 1920, exact: [1920, 1080] },
  card: { bytes: ART_MAX_BYTES, min: 472, max: 840, exact: [840, 472] }
};

function bad(message: string): Error {
  return codedError("IMAGE_INVALID", message);
}

function startsWith(data: Buffer, bytes: number[]): boolean {
  return bytes.every(function (byte, i) {
    return data[i] === byte;
  });
}

// The size from the first start-of-frame marker (C0 to CF, except the DHT, JPG and DAC markers).
function jpegSize(data: Buffer): { width: number; height: number } {
  let at = 2;
  while (at + 9 < data.length) {
    if (data[at] !== 0xff) throw bad("The JPEG is damaged");
    const marker = data[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const length = data.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    }
    if (length < 2) throw bad("The JPEG is damaged");
    at += 2 + length;
  }
  throw bad("The JPEG has no frame");
}

/** The format and size of a PNG or JPEG; throws `IMAGE_INVALID` for anything else. */
export function imageInfo(data: Buffer): ImageInfo {
  if (data.length >= 24 && startsWith(data, PNG) && data.toString("ascii", 12, 16) === "IHDR") {
    return { format: "png", width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    const size = jpegSize(data);
    return { format: "jpeg", width: size.width, height: size.height };
  }
  throw bad("The picture is neither a PNG nor a JPEG");
}

/**
 * Checks downloaded picture bytes against the entry's pin (size, then SHA-256) and the limits of
 * its kind, the way an artifact is checked. Returns what the picture is.
 */
export function checkImage(data: Buffer, pin: ImagePin, kind: ImageKind): ImageInfo {
  const limits = LIMITS[kind];
  if (data.length !== pin.size || data.length > limits.bytes) {
    throw codedError("LENGTH_MISMATCH", "The picture is not its pinned size");
  }
  verifySha256(data, pin.sha256);
  const info = imageInfo(data);
  // The TV's home screen takes a PNG tile icon; the store packs the same file into the app.
  if (kind === "icon" && info.format !== "png") throw bad("An icon must be a PNG");
  const exact = limits.exact;
  if (exact) {
    if (info.format !== "jpeg") throw bad("Art must be a JPEG");
    if (info.width !== exact[0] || info.height !== exact[1]) {
      throw bad(
        "The " +
          kind +
          " art is " +
          String(info.width) +
          "x" +
          String(info.height) +
          "; it must be " +
          String(exact[0]) +
          "x" +
          String(exact[1])
      );
    }
    return info;
  }
  const sides = [info.width, info.height];
  if (
    sides.some(function (side) {
      return side < limits.min || side > limits.max;
    })
  ) {
    throw bad(
      "The " +
        kind +
        " is " +
        String(info.width) +
        "x" +
        String(info.height) +
        "; each side must be " +
        String(limits.min) +
        " to " +
        String(limits.max) +
        " pixels"
    );
  }
  return info;
}

/** The content type a picture is served with. */
export function imageType(data: Buffer): string {
  return imageInfo(data).format === "png" ? "image/png" : "image/jpeg";
}
