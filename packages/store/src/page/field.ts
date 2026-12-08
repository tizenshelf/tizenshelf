// SPDX-License-Identifier: GPL-3.0-only
// The field an app's icon stands on when the app has no picture of its own (art.tsx): the icon's
// own colour carried out to the tile's edge, as a TV's own app screens do, moved lighter or darker
// until the icon's outline stands out from it by at least 3:1 (WCAG's contrast for graphics).
// Decided once per icon from a small copy of it, then kept: nothing here runs per frame.

/** The contrast the field keeps, with room for the surface shade and the picture's encoding. */
export const FIELD_CONTRAST = 3.3;
/** The field's lightness when the contrast allows it: no tile shouts, none sinks into the ground. */
export const FIELD_BAND = [0.22, 0.46];
/** No field is darker than this lightness while a lighter one reaches the contrast. */
export const FIELD_FLOOR = 0.12;
/** Its saturation at most. */
const FIELD_SAT = 0.55;

/**
 * The ground behind Home for an app's field: the same hue, a low dark wash (the page stays dark;
 * white words on it read at 4.5:1 or more wherever the scrim has faded).
 */
export function heroGround(rgb: number[]): number[] {
  const c = toHsl(rgb[0], rgb[1], rgb[2]);
  return fromHsl(c[0], Math.min(c[1], 0.4), Math.min(c[2], 0.16));
}

/**
 * The colour under a hero's icon for the app's field: the field's hue, moved lighter or darker until
 * its luminance is in HERO_LUM. Below the top, white and muted words on it read at 4.5:1 or more and
 * no hero shouts; above the bottom, each still shows its colour.
 */
export const HERO_LUM = [0.025, 0.04];
export function heroColor(rgb: number[]): number[] {
  const c = toHsl(rgb[0], rgb[1], rgb[2]);
  const at = (l: number): number[] => fromHsl(c[0], c[1], l);
  let l = c[2];
  while (luminance(at(l)) > HERO_LUM[1]) l -= 0.01;
  while (luminance(at(l)) < HERO_LUM[0]) l += 0.01;
  return at(l);
}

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
  const opaque = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < n && y < n && pixels[(y * n + x) * 4 + 3] > 200;
  // the outline: a band from 2 to 4 % of the icon's size in from its silhouette (past the seam
  // where the icon blends into what is around it, at any size; the screen check measures the same)
  const near = Math.max(1, Math.round(n / 48));
  const reach = Math.max(near + 1, Math.round(n / 24));
  const line = [0, 0, 0];
  let lines = 0;
  // the strong colour: the icon's pixels weighed by their chroma (a grey pixel weighs nothing)
  const strong = [0, 0, 0];
  let weight = 0;
  const all = [0, 0, 0];
  let count = 0;
  const box = [n, n, 0, 0];
  for (let y = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1) {
      const i = (y * n + x) * 4;
      const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
      if (!opaque(x, y)) continue;
      count += 1;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x + 1);
      box[3] = Math.max(box[3], y + 1);
      for (let k = 0; k < 3; k += 1) all[k] += rgb[k];
      const w = (Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])) / 255;
      weight += w;
      for (let k = 0; k < 3; k += 1) strong[k] += rgb[k] * w;
      // on the outline: the nearest transparency, or the frame, from `near` to `reach` away
      let depth = reach + 1;
      for (let dy = -reach; dy <= reach; dy += 1)
        for (let dx = -reach; dx <= reach; dx += 1)
          if (!opaque(x + dx, y + dy))
            depth = Math.min(depth, Math.max(Math.abs(dx), Math.abs(dy)));
      if (depth >= near && depth <= reach) {
        for (let k = 0; k < 3; k += 1) line[k] += rgb[k];
        lines += 1;
      }
    }
  if (count === 0 || lines === 0) return { rgb: fallback, ratio: 0, box: whole };
  const shares = box.map((v) => v / n);
  const outline = luminance(line.map((v) => v / lines));
  // the hue: the strong colour, so a shelf of dark plates still reads as many colours; a grey
  // icon has none to carry (its mean, nearly grey)
  const coloured = weight > count * 0.04;
  const base = coloured ? strong.map((v) => v / weight) : all.map((v) => v / count);
  const hsl = toHsl(base[0], base[1], base[2]);
  const sat = Math.min(hsl[1], FIELD_SAT);
  // the lightness starts at the strong colour's, inside the band
  const start = Math.max(FIELD_BAND[0], Math.min(FIELD_BAND[1], hsl[2]));
  const at = (l: number): number[] => fromHsl(hsl[0], sat, l);
  const ratioAt = (l: number): number => contrast(outline, luminance(at(l)));
  const ok = (l: number): boolean => l >= 0 && l <= 1 && ratioAt(l) >= FIELD_CONTRAST;
  const field = (l: number): Field => ({ rgb: at(l), ratio: ratioAt(l), box: shares });
  // the least move that reaches the contrast, in steps of a point of lightness, inside the band
  for (let step = 0; step <= 100; step += 1)
    for (const dir of [-1, 1]) {
      const l = start + (dir * step) / 100;
      if (l >= FIELD_BAND[0] && l <= FIELD_BAND[1] && ok(l)) return field(l);
    }
  // past it, the least move again, but never darker than FIELD_FLOOR (a letter tile or a dark
  // plate would sink into a field near black): then lighter, or darker for an outline too light
  for (let step = 0; step <= 100; step += 1)
    for (const dir of [-1, 1]) {
      const l = start + (dir * step) / 100;
      if (l >= FIELD_FLOOR && ok(l)) return field(l);
    }
  for (let step = 0; step <= 100; step += 1)
    if (ok(start - step / 100)) return field(start - step / 100);
  return field(0);
}
