// SPDX-License-Identifier: GPL-3.0-only
// The picture of a site mod's launch screen: the TV draws it from the app's first instant until the
// app's page is ready (config.xml tizen:launch_screen). It is the start screen without its words:
// the background of start-screen.ts startBackground and the icon at the place start.css gives it,
// so the hand-over from the picture to the page shows only the words coming.

import * as zlib from "zlib";
import { alloc, fromBytes } from "./buffers";
import { type Png } from "./start-colours";
import { crc32 } from "./zip";

/** The TV's picture is drawn at this size, full screen. */
export const LAUNCH_WIDTH = 1920;
export const LAUNCH_HEIGHT = 1080;
// start.css: the icon is 176 px with a 39 px radius, its top at 360 px, centred across, and has a
// hairline of white at 8 % on its inner edge.
const ICON_SIZE = 176;
const ICON_LEFT = (LAUNCH_WIDTH - ICON_SIZE) / 2;
const ICON_TOP = 360;
const RADIUS = 39;
const HAIRLINE = 0.08;
/** start.css: the background without the icon's colours. */
const DARK: [number, number, number] = [0x0d, 0x0c, 0x0b];
/** Each pixel of the icon's edge is cut 4 x 4 times, so the round corners are smooth. */
const EDGE_SAMPLES = 4;

function rgbOf(hex: string): [number, number, number] {
  return [1, 3, 5].map(function (at) {
    return parseInt(hex.slice(at, at + 2), 16);
  }) as [number, number, number];
}

// How much of the pixel at (x, y) of the icon's box lies inside a box of `size` px set `inset` px
// in, with corners of radius `radius`: 0 to 1.
function cover(x: number, y: number, inset: number, radius: number): number {
  let inside = 0;
  const near = inset + radius;
  const far = ICON_SIZE - inset - radius;
  for (let i = 0; i < EDGE_SAMPLES; i += 1) {
    for (let j = 0; j < EDGE_SAMPLES; j += 1) {
      const px = x + (i + 0.5) / EDGE_SAMPLES;
      const py = y + (j + 0.5) / EDGE_SAMPLES;
      if (px < inset || py < inset || px > ICON_SIZE - inset || py > ICON_SIZE - inset) continue;
      const dx = px < near ? near - px : px > far ? px - far : 0;
      const dy = py < near ? near - py : py > far ? py - far : 0;
      if (dx * dx + dy * dy <= radius * radius) inside += 1;
    }
  }
  return inside / (EDGE_SAMPLES * EDGE_SAMPLES);
}

// The icon at 176 x 176 as RGBA (0 to 1, alpha not multiplied in): each pixel the mean of the
// icon's pixels under it, weighted by their alpha.
function iconPixels(png: Png): Float64Array {
  const out = new Float64Array(ICON_SIZE * ICON_SIZE * 4);
  for (let oy = 0; oy < ICON_SIZE; oy += 1) {
    const y0 = Math.floor((oy * png.height) / ICON_SIZE);
    const y1 = Math.max(y0 + 1, Math.floor(((oy + 1) * png.height) / ICON_SIZE));
    for (let ox = 0; ox < ICON_SIZE; ox += 1) {
      const x0 = Math.floor((ox * png.width) / ICON_SIZE);
      const x1 = Math.max(x0 + 1, Math.floor(((ox + 1) * png.width) / ICON_SIZE));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const at = (y * png.width + x) * png.depth;
          const alpha = png.depth === 4 ? png.data[at + 3] / 255 : 1;
          r += png.data[at] * alpha;
          g += png.data[at + 1] * alpha;
          b += png.data[at + 2] * alpha;
          a += alpha;
        }
      }
      const to = (oy * ICON_SIZE + ox) * 4;
      const count = (y1 - y0) * (x1 - x0);
      out[to] = a ? r / a / 255 : 0;
      out[to + 1] = a ? g / a / 255 : 0;
      out[to + 2] = a ? b / a / 255 : 0;
      out[to + 3] = a / count;
    }
  }
  return out;
}

// Puts the icon (iconPixels) on the rows `raw` with its round corners and hairline.
function drawIcon(raw: Buffer, row: number, pixels: Float64Array): void {
  const inner = RADIUS + 1;
  for (let iy = 0; iy < ICON_SIZE; iy += 1) {
    for (let ix = 0; ix < ICON_SIZE; ix += 1) {
      // away from the corners and the outer pixel: wholly inside, no hairline
      const plain =
        ix > 0 &&
        iy > 0 &&
        ix < ICON_SIZE - 1 &&
        iy < ICON_SIZE - 1 &&
        ((ix >= inner && ix < ICON_SIZE - inner) || (iy >= inner && iy < ICON_SIZE - inner));
      const edge = plain ? 1 : cover(ix, iy, 0, RADIUS);
      const line = plain ? 0 : HAIRLINE * (edge - cover(ix, iy, 1, RADIUS - 1));
      const from = (iy * ICON_SIZE + ix) * 4;
      const a = pixels[from + 3] * edge;
      const at = (ICON_TOP + iy) * row + 1 + (ICON_LEFT + ix) * 3;
      for (let c = 0; c < 3; c += 1) {
        const under = raw[at + c] + (pixels[from + c] * 255 - raw[at + c]) * a;
        raw[at + c] = Math.round(under + (255 - under) * line);
      }
    }
  }
}

function chunk(type: string, data: Buffer): Buffer {
  const head = alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, "ascii");
  const body = Buffer.concat([head.slice(4), data]);
  const tail = alloc(4);
  tail.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.slice(0, 4), body, tail]);
}

/**
 * The launch screen's picture as an RGB PNG of 1920 x 1080: the gradient of `colours` (as
 * startColours gives them) or the dark background, with the icon (as readPng gives it) where the
 * start screen draws it. Without one (none, or a PNG readPng does not read) the start screen
 * brings the icon.
 */
export function launchImage(colours: [string, string] | null, png: Png | null): Buffer {
  const from = colours ? rgbOf(colours[0]) : DARK;
  const to = colours ? rgbOf(colours[1]) : DARK;
  const row = LAUNCH_WIDTH * 3 + 1;
  const raw = alloc(row * LAUNCH_HEIGHT);
  // CSS linear-gradient(135deg): along the diagonal to the bottom right, over the length that
  // puts the first colour in the top left corner and the second in the bottom right one. A pixel's
  // colour depends on x + y only, so each row is a slice of one diagonal of colours.
  const length = (LAUNCH_WIDTH + LAUNCH_HEIGHT) * Math.SQRT1_2;
  const diagonal = alloc((LAUNCH_WIDTH + LAUNCH_HEIGHT) * 3);
  for (let sum = 0; sum < LAUNCH_WIDTH + LAUNCH_HEIGHT; sum += 1) {
    const t = 0.5 + ((sum + 1 - (LAUNCH_WIDTH + LAUNCH_HEIGHT) / 2) * Math.SQRT1_2) / length;
    for (let c = 0; c < 3; c += 1)
      diagonal[sum * 3 + c] = Math.round(from[c] + (to[c] - from[c]) * t);
  }
  for (let y = 0; y < LAUNCH_HEIGHT; y += 1)
    diagonal.copy(raw, y * row + 1, y * 3, (y + LAUNCH_WIDTH) * 3);
  if (png) drawIcon(raw, row, iconPixels(png));
  const header = alloc(13);
  header.writeUInt32BE(LAUNCH_WIDTH, 0);
  header.writeUInt32BE(LAUNCH_HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    fromBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    // the fastest level: the TV packs this, and the picture is 70 KB at it
    chunk("IDAT", zlib.deflateSync(raw, { level: 1 })),
    chunk("IEND", alloc(0))
  ]);
}
