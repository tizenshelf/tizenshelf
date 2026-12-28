// SPDX-License-Identifier: GPL-3.0-only
// The picture that the TV's list shows for an app without an icon, when the store has no drawing
// of its letter tile: the tile's two colours, without a letter.

import { deflateSync } from "zlib";
import { alloc, fromBytes, fromString } from "./buffers";
import { letterGradient } from "./letter-tile";
import { crc32 } from "./zip";

const SIZE = 256;

function chunk(type: string, data: Buffer): Buffer {
  const out = alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.slice(4, data.length + 8)), data.length + 8);
  return out;
}

/** The colours of the letter tile of `entryId` as a square PNG. */
export function plainTile(entryId: string): Buffer {
  const ends = letterGradient(entryId).map(function (colour) {
    return parseInt(colour.slice(1), 16);
  });
  // (from the top left to the bottom right, the leaning line that the store draws: art.tsx icon)
  const lean = 0.6;
  const across = SIZE * (lean * lean + 1);
  const row = SIZE * 3 + 1;
  const pixels = alloc(row * SIZE);
  for (let y = 0; y < SIZE; y += 1)
    for (let x = 0; x < SIZE; x += 1) {
      const at = Math.min(1, (x * lean + y) / across);
      for (let i = 0; i < 3; i += 1) {
        const shift = 16 - 8 * i;
        const from = (ends[0] >> shift) & 255;
        const to = (ends[1] >> shift) & 255;
        pixels[y * row + 1 + x * 3 + i] = Math.round(from + (to - from) * at);
      }
    }
  const head = alloc(13);
  head.writeUInt32BE(SIZE, 0);
  head.writeUInt32BE(SIZE, 4);
  // 8 bits a colour, three colours
  head[8] = 8;
  head[9] = 2;
  return Buffer.concat([
    fromBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", fromString(""))
  ]);
}
