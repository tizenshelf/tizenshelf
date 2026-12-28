// SPDX-License-Identifier: GPL-3.0-only
// The field an app's icon stands on when the app has no picture of its own (art.tsx): the icon's
// own colour carried out to the tile's edge, as a TV's own app screens do, moved lighter or darker
// until the icon's outline stands out from it by at least 3:1 (WCAG's contrast for graphics).
// Decided once per icon from a small copy of it, then kept: nothing here runs per frame.

/** The contrast the field keeps, with room for the surface shade and the picture's encoding. */
export const FIELD_CONTRAST = 3.3;
/** The field's lightness when the contrast allows it: no tile shouts, none sinks into the ground. */
const FIELD_BAND = [0.22, 0.46];
/** No field is darker than this lightness while a lighter one reaches the contrast. */
export const FIELD_FLOOR = 0.12;
/** Its saturation at most. */
const FIELD_SAT = 0.55;

/** WCAG relative luminance of an sRGB colour (channels 0-255). */
export function luminance(rgb: number[]): number {
  const f = (v: number): number => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

/** WCAG contrast ratio of two luminances, 1 to 21. */
export function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Hue (0-360), saturation and lightness (0-1) of an RGB colour. */
export function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, Math.min(1, s), l];
}

/** RGB (0-255) of a hue (0-360), saturation and lightness (0-1). */
export function fromHsl(hue: number, s: number, l: number): number[] {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const at = (t: number): number => {
    t = (t + 1) % 1;
    const v =
      t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255);
  };
  const h = hue / 360;
  return [at(h + 1 / 3), at(h), at(h - 1 / 3)];
}

export interface Field {
  /** The field's colour. */
  rgb: number[];
  /** The icon's outline against it (WCAG ratio); 0 when the icon could not be read. */
  ratio: number;
  /** The box of the icon's opaque pixels, [left, top, right, bottom] as shares of its size. */
  box: number[];
}

/** What one pass over an icon's opaque pixels finds: sums of colours, and the icon's box. */
interface IconRead {
  /** The outline's colours, summed, and how many. */
  line: number[];
  lines: number;
  /** The colours weighed by their chroma (a grey pixel weighs nothing), and the weight. */
  strong: number[];
  weight: number;
  /** All the colours, and how many. */
  all: number[];
  count: number;
  /** [left, top, right, bottom], in pixels. */
  box: number[];
}

/** How far the nearest transparency, or the frame, is from a pixel; reach + 1 when farther. */
function edgeDistance(
  opaque: (x: number, y: number) => boolean,
  x: number,
  y: number,
  reach: number
): number {
  let depth = reach + 1;
  for (let dy = -reach; dy <= reach; dy += 1)
    for (let dx = -reach; dx <= reach; dx += 1)
      if (!opaque(x + dx, y + dy)) depth = Math.min(depth, Math.max(Math.abs(dx), Math.abs(dy)));
  return depth;
}

function addPixel(read: IconRead, rgb: number[], x: number, y: number, outline: boolean): void {
  read.count += 1;
  read.box[0] = Math.min(read.box[0], x);
  read.box[1] = Math.min(read.box[1], y);
  read.box[2] = Math.max(read.box[2], x + 1);
  read.box[3] = Math.max(read.box[3], y + 1);
  for (let k = 0; k < 3; k += 1) read.all[k] += rgb[k];
  const w = (Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])) / 255;
  read.weight += w;
  for (let k = 0; k < 3; k += 1) read.strong[k] += rgb[k] * w;
  if (!outline) return;
  for (let k = 0; k < 3; k += 1) read.line[k] += rgb[k];
  read.lines += 1;
}

function readIcon(pixels: ArrayLike<number>, n: number): IconRead {
  const opaque = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < n && y < n && pixels[(y * n + x) * 4 + 3] > 200;
  // the outline: a band from 2 to 4 % of the icon's size in from its silhouette (past the seam
  // where the icon blends into what is around it, at any size; the screen check measures the same)
  const near = Math.max(1, Math.round(n / 48));
  const reach = Math.max(near + 1, Math.round(n / 24));
  const read: IconRead = {
    line: [0, 0, 0],
    lines: 0,
    strong: [0, 0, 0],
    weight: 0,
    all: [0, 0, 0],
    count: 0,
    box: [n, n, 0, 0]
  };
  for (let y = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1) {
      if (!opaque(x, y)) continue;
      const i = (y * n + x) * 4;
      const depth = edgeDistance(opaque, x, y, reach);
      addPixel(
        read,
        [pixels[i], pixels[i + 1], pixels[i + 2]],
        x,
        y,
        depth >= near && depth <= reach
      );
    }
  return read;
}

/** The strongest colour of an icon's pixels, or its mean when it is grey. */
function strongest(read: IconRead): number[] {
  return read.weight > read.count * 0.04
    ? read.strong.map((v) => v / read.weight)
    : read.all.map((v) => v / read.count);
}

/**
 * The colour of the light beside a tile (room.tsx), from its pixels: its strongest colour's hue, as
 * bright for a dark icon as for a light one, so each app's light is as strong as the next one's.
 */
export function lightOf(pixels: ArrayLike<number>, n: number, fallback: number[]): number[] {
  const read = readIcon(pixels, n);
  const rgb = read.count === 0 ? fallback : strongest(read);
  const c = toHsl(rgb[0], rgb[1], rgb[2]);
  return fromHsl(c[0], Math.min(0.8, c[1] * 1.6), 0.57);
}

/**
 * The colour of a picture's own plate: the strongest of its hues, not their mix, which is no colour
 * that the picture has. Null when there is (nearly) nothing but grey.
 */
export function hueOf(pixels: ArrayLike<number>): number[] | null {
  const hues: number[][] = [];
  let best = [(pixels.length / 4) * 1.2, 0, 0, 0];
  // (no list per pixel: thousands of them made the TV collect its garbage while cards were drawn)
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const most = Math.max(r, g, b);
    const w = (most - Math.min(r, g, b)) * (most > 50 ? 1 : 0.3);
    if (w === 0) continue;
    const sum = (hues[Math.floor(toHsl(r, g, b)[0] / 30)] ??= [0, 0, 0, 0]);
    sum[0] += w;
    sum[1] += r * w;
    sum[2] += g * w;
    sum[3] += b * w;
    if (sum[0] > best[0]) best = sum;
  }
  return best[1] + best[2] + best[3] > 0 ? best.slice(1).map((v) => v / best[0]) : null;
}

/** An almost empty picture (one colour, near enough): it says less than two letters do. */
export function isEmpty(pixels: ArrayLike<number>): boolean {
  const times: Record<number, number> = {};
  let most = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const colour = (pixels[i] >> 4) * 256 + (pixels[i + 1] >> 4) * 16 + (pixels[i + 2] >> 4);
    times[colour] = (times[colour] || 0) + 1;
    most = Math.max(most, times[colour]);
  }
  return most > (pixels.length / 4) * 0.955;
}

/** The least move of the lightness from `start`, in steps of a point, darker first, that is ok. */
function leastMove(start: number, ok: (l: number) => boolean): number | null {
  for (let step = 0; step <= 100; step += 1)
    for (const dir of [-1, 1]) {
      const l = start + (dir * step) / 100;
      if (ok(l)) return l;
    }
  return null;
}

/** The least darker lightness from `start` that is ok. */
function leastDarker(start: number, ok: (l: number) => boolean): number | null {
  for (let step = 0; step <= 100; step += 1) if (ok(start - step / 100)) return start - step / 100;
  return null;
}

/**
 * The field for an icon from its pixels: `n` x `n` RGBA, the icon drawn in its rounded shape (the
 * corners transparent). Its hue is the icon's strongest colour, its lightness that colour's inside
 * FIELD_BAND; `fallback` (the category colour) when the icon cannot be read. The
 * outline is the opaque pixels 2 to 4 % of the size in from the transparent outside or the frame; its
 * mean colour against the field must reach FIELD_CONTRAST, so the field's lightness moves by the
 * least that gets there, lighter or darker, inside the band when it can, and never below
 * FIELD_FLOOR when a lighter field gets there. One of the two always does: black reaches 3.3:1 against anything brighter
 * than 0.12 luminance, white against anything darker than 0.27.
 */
export function fieldOf(pixels: ArrayLike<number> | null, n: number, fallback: number[]): Field {
  const whole = [0, 0, 1, 1];
  if (!pixels) return { rgb: fallback, ratio: 0, box: whole };
  const read = readIcon(pixels, n);
  if (read.count === 0 || read.lines === 0) return { rgb: fallback, ratio: 0, box: whole };
  const shares = read.box.map((v) => v / n);
  const outline = luminance(read.line.map((v) => v / read.lines));
  // the hue: the strong colour, so a shelf of dark plates still reads as many colours; a grey
  // icon has none to carry (its mean, nearly grey)
  const base = strongest(read);
  const hsl = toHsl(base[0], base[1], base[2]);
  const sat = Math.min(hsl[1], FIELD_SAT);
  // the lightness starts at the strong colour's, inside the band
  const start = Math.max(FIELD_BAND[0], Math.min(FIELD_BAND[1], hsl[2]));
  const at = (l: number): number[] => fromHsl(hsl[0], sat, l);
  const ratioAt = (l: number): number => contrast(outline, luminance(at(l)));
  const ok = (l: number): boolean => l >= 0 && l <= 1 && ratioAt(l) >= FIELD_CONTRAST;
  // the least move that reaches the contrast inside the band; past it, the least move again, but
  // never darker than FIELD_FLOOR (a letter tile or a dark plate would sink into a field near
  // black); then darker, for an outline too light
  const l =
    leastMove(start, (v) => v >= FIELD_BAND[0] && v <= FIELD_BAND[1] && ok(v)) ??
    leastMove(start, (v) => v >= FIELD_FLOOR && ok(v)) ??
    leastDarker(start, ok) ??
    0;
  return { rgb: at(l), ratio: ratioAt(l), box: shares };
}

export const isBlack = (px: ArrayLike<number>, i: number): boolean =>
  px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2] < 12;
/** A rounded picture saved on black: black in its four corners, and not in the middle of a side. */
export function blackCorners(px: ArrayLike<number>, n: number): boolean {
  const mid = n >> 1;
  const last = n - 1;
  return (
    [0, last, last * n, n * n - 1].every((i) => px[i * 4 + 3] > 250 && isBlack(px, i)) &&
    ![mid, mid * n, mid * n + last, last * n + mid].some((i) => isBlack(px, i))
  );
}
