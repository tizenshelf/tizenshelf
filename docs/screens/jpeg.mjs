// SPDX-License-Identifier: GPL-3.0-only
// The JPEGs the TV shows (the store's own entry: its hero and its screenshots) are written by
// Chromium, which adds an sRGB v4 ICC profile. The browser of Tizen 4.0 misreads it.

/**
 * The JPEG without its ICC profile (APP2 "ICC_PROFILE" segments). Chromium writes an sRGB v4
 * profile, which the browser of Tizen 4.0 misreads: the ground turned olive and the shelf salmon.
 * Without a profile every TV takes the picture as sRGB, which it is.
 */
export function withoutColourProfile(jpeg) {
  const parts = [jpeg.subarray(0, 2)];
  let at = 2;
  // segments up to the start of the scan (0xDA); the rest is image data
  while (jpeg[at + 1] !== 0xda) {
    const end = at + 2 + jpeg.readUInt16BE(at + 2);
    if (!(jpeg[at + 1] === 0xe2 && jpeg.toString("latin1", at + 4, at + 15) === "ICC_PROFILE")) {
      parts.push(jpeg.subarray(at, end));
    }
    at = end;
  }
  parts.push(jpeg.subarray(at));
  return Buffer.concat(parts);
}
