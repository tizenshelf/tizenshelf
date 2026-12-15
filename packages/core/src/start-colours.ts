// SPDX-License-Identifier: GPL-3.0-only
// The two colours of an app's start screen, from its icon: the icon's two main hues, deep enough
// that the screen's title (#f5f5f7) reads on them. Worked out once, when the app is packed.

import * as zlib from "zlib";
import { alloc } from "./buffers";

const SIGNATURE = "89504e470d0a1a0a";
/** The most pixels read along each side of the icon. */
const GRID = 64;
const BINS = 24;
/** The second hue is at least this many bins (15 degrees each) from the first. */
const APART = 3;
/** Saturation of the screen's colours at most, and their lightness before the contrast check. */
const MAX_SATURATION = 0.5;
const LIGHTNESS: [number, number] = [0.2, 0.14];
/** WCAG contrast of the title on each colour at least. */
export const START_CONTRAST = 7;
const TITLE: [number, number, number] = [0xf5, 0xf5, 0xf7];

export interface Png {
  width: number;
  height: number;
  /** Bytes per pixel: 3 (RGB) or 4 (RGBA). */
  depth: number;
  data: Buffer;
}

/** An 8-bit RGB or RGBA PNG that is not interlaced, inflated and unfiltered; else null. */
export function readPng(file: Buffer): Png | null {
  if (file.length < 33 || file.toString("hex", 0, 8) !== SIGNATURE) return null;
  if (file.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const colourType = file[25];
  if (file[24] !== 8 || (colourType !== 2 && colourType !== 6) || file[28] !== 0) return null;
  const depth = colourType === 6 ? 4 : 3;
  const parts: Buffer[] = [];
  for (let at = 8; at + 12 <= file.length;) {
    const length = file.readUInt32BE(at);
    const type = file.toString("ascii", at + 4, at + 8);
    if (type === "IDAT") parts.push(file.slice(at + 8, at + 8 + length));
    if (type === "IEND") break;
    at += 12 + length;
  }
  let raw: Buffer;
  try {
    raw = zlib.inflateSync(Buffer.concat(parts));
  } catch {
    return null;
  }
  const data = unfilter(raw, width * depth, height, depth);
  return data && { width: width, height: height, depth: depth, data: data };
}

// What a byte of the PNG filter `filter` adds to the left (a), upper (b) and upper left (c) bytes.
function predict(filter: number, a: number, b: number, c: number): number {
  if (filter === 0) return 0;
  if (filter === 1) return a;
  if (filter === 2) return b;
  if (filter === 3) return (a + b) >> 1;
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// The pixels of the inflated rows `raw` (each a filter byte and `row` bytes), or null.
function unfilter(raw: Buffer, row: number, height: number, depth: number): Buffer | null {
  if (raw.length < (row + 1) * height) return null;
  const data = alloc(row * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (row + 1)];
    if (filter > 4) return null;
    const from = y * (row + 1) + 1;
    const to = y * row;
    for (let x = 0; x < row; x += 1) {
      const a = x >= depth ? data[to + x - depth] : 0;
      const b = y > 0 ? data[to - row + x] : 0;
      const c = x >= depth && y > 0 ? data[to - row + x - depth] : 0;
      data[to + x] = (raw[from + x] + predict(filter, a, b, c)) & 0xff;
    }
  }
  return data;
}

// Hue (0 to 1), saturation and lightness of an RGB colour.
function hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function rgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const channel = function (n: number): number {
    const k = (n + h * 12) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

/** WCAG relative luminance of an RGB colour. */
function luminance(colour: [number, number, number]): number {
  const c = colour.map(function (v) {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** WCAG contrast of the start screen's title on `colour`. */
export function titleContrast(colour: [number, number, number]): number {
  return (luminance(TITLE) + 0.05) / (luminance(colour) + 0.05);
}

function hex(colour: [number, number, number]): string {
  return (
    "#" +
    colour
      .map(function (v) {
        return (v < 16 ? "0" : "") + v.toString(16);
      })
      .join("")
  );
}

/**
 * The start screen's two colours ("#rrggbb") from the app's icon (as readPng gives it), or null
 * when the icon has no clear hue or is a kind of PNG readPng does not read: the screen then stays
 * dark.
 */
export function startColours(png: Png | null): [string, string] | null {
  if (!png) return null;
  const weight: number[] = [];
  const hue: number[] = [];
  const saturation: number[] = [];
  for (let i = 0; i < BINS; i += 1) weight[i] = hue[i] = saturation[i] = 0;
  const step = Math.max(1, Math.ceil(Math.max(png.width, png.height) / GRID));
  for (let y = 0; y < png.height; y += step) {
    for (let x = 0; x < png.width; x += step) {
      const at = (y * png.width + x) * png.depth;
      if (png.depth === 4 && png.data[at + 3] < 128) continue;
      const p = hsl(png.data[at], png.data[at + 1], png.data[at + 2]);
      // near grey, near black and near white have no hue to speak of
      if (p[1] < 0.2 || p[2] < 0.15 || p[2] > 0.95) continue;
      const bin = Math.floor(p[0] * BINS) % BINS;
      weight[bin] += p[1];
      hue[bin] += p[1] * p[0];
      saturation[bin] += p[1] * p[1];
    }
  }
  // a hue's strength takes in its neighbours, so a hue on a bin's edge is not split in two
  const strength = weight.map(function (w, i) {
    return w + 0.5 * (weight[(i + 1) % BINS] + weight[(i + BINS - 1) % BINS]);
  });
  let first = -1;
  for (let i = 0; i < BINS; i += 1)
    if (weight[i] > 0 && (first < 0 || strength[i] > strength[first])) first = i;
  if (first < 0) return null;
  let second = -1;
  for (let i = 0; i < BINS; i += 1) {
    const apart = Math.min(Math.abs(i - first), BINS - Math.abs(i - first));
    if (apart >= APART && weight[i] > 0 && (second < 0 || strength[i] > strength[second]))
      second = i;
  }
  if (second < 0) second = first;
  return [first, second].map(function (bin, n) {
    let l = LIGHTNESS[n];
    const s = Math.min(saturation[bin] / weight[bin], MAX_SATURATION);
    let colour = rgb(hue[bin] / weight[bin], s, l);
    while (titleContrast(colour) < START_CONTRAST) {
      l -= 0.01;
      colour = rgb(hue[bin] / weight[bin], s, l);
    }
    return hex(colour);
  }) as [string, string];
}
