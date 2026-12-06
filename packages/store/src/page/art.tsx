// SPDX-License-Identifier: GPL-3.0-only
// Key art built from each app's icon, and the backdrop behind the Evening screens.
//
// An app's art is the picture the catalog prepared for the store (art.hero, art.card), else its
// own first kept screenshot: scaled to fill the frame and centred, so a picture of another shape
// loses its edges rather than showing bars; never blurred or tinted, since some are licensed
// without derivatives. Without one nothing is invented: the icon stands on a calm field of two
// tones taken from the icon itself, lit softly from behind, as tvOS shows an app without artwork.
// The dark that keeps Home's words legible is a layer of its own over the picture (the scrim), not
// drawn into it. Each picture is drawn once per app and kind on a canvas and
// kept; a <ArtCanvas> copies the kept canvas into its own once when it mounts. Nothing is drawn
// per frame and no CSS blur runs: the soft backdrop of the app page is the hero picture scaled
// down and up again.
//
//   hero  960x540, shown full screen behind Home, scaled up, under the scrim (a smooth field);
//         with a screenshot it is drawn at the full 1920x1080, so the picture is never enlarged
//   lit   430x460, the hero's icon at its own size (300 px), lit, with its shadow
//   card  420x236, a shelf card
//   soft  240x135, the app page's backdrop, blurred by the scaling: the field, or the art prepared
//         for the store (never a screenshot)
//   tile  120x120, the icon (or the letter tile) of the All apps row
// These are the sizes shown at rest. A card or tile is drawn at its focused size (ev.lift.card
// larger) and shown a little smaller, so the lift never enlarges a bitmap; a big picture is drawn
// small through halvings (`fitted`), as one bilinear step from far larger skips pixels.
//
// <Backdrop> (in the Shell) crossfades between the pictures screens ask for with setBackdrop().
// Only opacity moves, and only on the pictures themselves (a fading box with children would be
// drawn off screen first). The pictures are image elements, which Chromium composites as they
// are, and they live in two fixed slots under one scrim: moving along the shelf changes what the
// layers show, never which layers there are, so nothing else on the screen is painted again.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { addCss } from "./css";
import { iconSource, letterGradient } from "./kit";
import { pictureUrl } from "./app-shots";
import { artColor } from "./entry-info";
import { ev, move } from "./tokens";

export type ArtKind = "hero" | "lit" | "card" | "soft" | "tile";
const SIZE: Record<ArtKind, [number, number]> = {
  hero: [960, 540],
  lit: [430, 460],
  card: [420, 236],
  soft: [240, 135],
  tile: [120, 120]
};

/** Where the hero's icon sits on the frame, and where it starts inside its own picture. */
const LIT = { x: 1148, y: 210, pad: 65, top: 50, size: 300 };

addCss(
  ".os-art-w{display:block}" +
    ".os-art{display:block;background-size:100% 100%;opacity:0;transition:" +
    move("opacity", ev.ms.fade, ev.fadeEase) +
    "}" +
    ".os-art.on{opacity:1}.os-art.now{transition:none}" +
    ".os-bd{position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden}" +
    // each slot is a layer of its own, shown or hidden whole: a swap only changes which one shows,
    // so neither the page under it nor the slot going away is drawn again
    ".os-bd-l{position:absolute;left:0;top:0;width:1920px;height:1080px;opacity:0;will-change:opacity}" +
    ".os-bd-l.on{opacity:1}" +
    ".os-bd-l .os-art{position:absolute;left:0;top:0}" +
    ".os-bd-l .bg{width:1920px!important;height:1080px!important}" +
    // the hero's icon, where the drawn art has it (the picture includes its shadow)
    ".os-bd-l .lit{left:" +
    String(LIT.x) +
    "px;top:" +
    String(LIT.y) +
    "px}" +
    // right to left the drawn field turns round with the words; a screenshot never does
    "html[dir=rtl] .os-bd-l .bg.own{transform:scaleX(-1)}" +
    // the scrim: dark over the start 60 %, where the words are, and into the ground over the
    // bottom 30 %, where the rows are; it fades with its layer, as the pictures do
    ".os-bd-s{position:absolute;left:0;top:0;width:1920px;height:1080px;opacity:0;will-change:opacity;background:linear-gradient(to right,rgba(0,0,0,.85),rgba(0,0,0,0) 60%),linear-gradient(to top," +
    ev.ground +
    ",rgba(13,12,11,0) 30%);transition:" +
    move("opacity", ev.ms.fade, ev.fadeEase) +
    "}" +
    ".os-bd-s.on{opacity:1}" +
    "html[dir=rtl] .os-bd-s{transform:scaleX(-1)}"
);

// ---- pictures ----

interface Image_ {
  img: HTMLImageElement | null;
  /** Its pixels can be read (served with CORS); a tainted picture still draws. */
  readable: boolean;
}
// (one picture loads at a time: the queue below draws one job after another)
const images: Record<string, Image_> = {};

/** Loads `url` once (with CORS so its colours can be read, else without); `done` gets the result. */
function loadImage(url: string, done: (loaded: Image_) => void): void {
  const known = images[url] as Image_ | undefined;
  if (known) {
    done(known);
    return;
  }
  const finish = (img: HTMLImageElement | null, readable: boolean): void => {
    images[url] = { img: img, readable: readable };
    done(images[url]);
  };
  const attempt = (cors: boolean): void => {
    const img = document.createElement("img");
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => {
      finish(img, cors);
    };
    img.onerror = () => {
      if (cors) attempt(false);
      else finish(null, false);
    };
    img.src = url;
  };
  attempt(true);
}

/** The field: its edge (the icon's main hue, dark) and its middle (its second hue, or the same),
 * and the soft light behind the icon. */
interface Palette {
  bg: [string, string];
  glow: string;
}
const hsl = (hue: number, s: number, l: number): string =>
  "hsla(" +
  String(Math.round(hue)) +
  "," +
  String(Math.round(s)) +
  "%," +
  String(Math.round(l)) +
  "%,1)";

/** Hue (0-360), saturation and lightness (0-1) of an RGB colour. */
function toHsl(r: number, g: number, b: number): [number, number, number] {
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
  return [hue * 60, s, l];
}

/**
 * The art's colours from the icon: the two strongest hues (weighted by saturation) and how
 * colourful the icon is. An icon whose pixels cannot be read, or none, uses its category colour.
 */
export function paletteOf(pixels: number[] | null, fallback: string): Palette {
  // per 30-degree bin: the weight and the weighted sum of the hues in it (the bin's own hue is
  // their mean: the icon's exact colour, not the bin's middle)
  const bins: number[] = [];
  const sums: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    bins.push(0);
    sums.push(0);
  }
  let colour = 0;
  let count = 0;
  if (pixels) {
    for (let i = 0; i + 3 < pixels.length; i += 4) {
      if (pixels[i + 3] < 200) continue;
      const c = toHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
      const weight = c[1] * (1 - Math.abs(2 * c[2] - 1));
      bins[Math.floor(c[0] / 30) % 12] += weight;
      sums[Math.floor(c[0] / 30) % 12] += weight * c[0];
      colour += weight;
      count += 1;
    }
  }
  if (count === 0 || colour / count < 0.04) {
    // grey or unreadable: the category colour, quieter when the icon was grey
    const rgb = fallback.split(",").map(Number);
    const c = toHsl(rgb[0], rgb[1], rgb[2]);
    bins[Math.floor(c[0] / 30) % 12] += 1;
    sums[Math.floor(c[0] / 30) % 12] += c[0];
    colour = count === 0 ? 0.5 : 0.12;
    count = 1;
  }
  const order = bins.map((w, i) => ({ w: w, i: i })).sort((a, b) => b.w - a.w);
  const hueOf = (bin: { w: number; i: number }): number => sums[bin.i] / bin.w;
  const h1 = hueOf(order[0]);
  // a second colour only when the icon has one (a fifth of the first's weight); else its own hue
  const h2 = order[1].w > order[0].w / 5 ? hueOf(order[1]) : h1;
  // a colourful icon gets a colourful field; a grey one a slate one
  const k = Math.max(0.25, Math.min(1, (colour / count) * 3));
  return {
    bg: [hsl(h1, 45 * k, 7), hsl(h2, 55 * k, 24)],
    glow: hsl(h2, 80 * k, 60)
  };
}

function rounded(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  hh: number,
  r: number
): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + hh, r);
  c.arcTo(x + w, y + hh, x, y + hh, r);
  c.arcTo(x, y + hh, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function canvas(w: number, hh: number): HTMLCanvasElement {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = hh;
  return el;
}

/** The pixels a kind is drawn at (see the table at the top). */
function drawnSize(kind: ArtKind, shot: boolean): [number, number] {
  if (kind === "hero" && shot) return [1920, 1080];
  if (kind !== "card" && kind !== "tile") return SIZE[kind];
  return [Math.round(SIZE[kind][0] * ev.lift.card), Math.round(SIZE[kind][1] * ev.lift.card)];
}

/**
 * A picture ready to draw at about w x h: halved until less than twice that, since one bilinear
 * step from a picture many times larger skips pixels and shimmers (imageSmoothingQuality is
 * Chromium 54 and later).
 */
function fitted(
  img: HTMLImageElement,
  w: number,
  hh: number
): HTMLImageElement | HTMLCanvasElement {
  let src: HTMLImageElement | HTMLCanvasElement = img;
  let sw = img.width;
  let sh = img.height;
  while (sw >= w * 2 && sh >= hh * 2) {
    sw = Math.ceil(sw / 2);
    sh = Math.ceil(sh / 2);
    const half = canvas(sw, sh);
    ctx(half).drawImage(src, 0, 0, sw, sh);
    src = half;
  }
  return src;
}

/**
 * Grain finer than a TV can show over the field: a dark gradient in 8 bits steps every few dozen
 * pixels, and a TV shows the steps as rings. A field that cannot be read back keeps its steps.
 */
function dither(c: CanvasRenderingContext2D, w: number, hh: number): void {
  try {
    const img = c.getImageData(0, 0, w, hh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      // triangular noise of about one and a half steps, the same on the three channels
      const n = (Math.random() + Math.random() - 1) * 1.5;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    c.putImageData(img, 0, 0);
  } catch {
    // tainted: the steps stay
  }
}

/** A canvas as every TV this page runs on has it: always with a 2D context. */
interface Canvas2D {
  getContext(id: "2d"): CanvasRenderingContext2D;
}
const ctx = (el: HTMLCanvasElement): CanvasRenderingContext2D =>
  (el as unknown as Canvas2D).getContext("2d");

function glow(c: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, colour.replace(/,1\)$/, ",.38)"));
  g.addColorStop(1, colour.replace(/,1\)$/, ",0)"));
  c.fillStyle = g;
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
}

/** The icon on its own: the kept picture with rounded corners, or the letter tile. */
function icon(
  c: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  entry: CatalogEntry,
  x: number,
  y: number,
  size: number
): void {
  c.save();
  rounded(c, x, y, size, size, size * ev.radius.icon);
  c.clip();
  if (img) {
    c.drawImage(fitted(img, size, size), x, y, size, size);
  } else {
    const g = letterGradient(entry.id);
    const fill = c.createLinearGradient(x, y, x + size * 0.6, y + size);
    fill.addColorStop(0, g[0]);
    fill.addColorStop(1, g[1]);
    c.fillStyle = fill;
    c.fillRect(x, y, size, size);
    c.fillStyle = "#fff";
    c.font = "800 " + String(Math.round(size * 0.5)) + "px " + ev.family;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(entry.name.charAt(0).toUpperCase(), x + size / 2, y + size * 0.54);
  }
  // the light from the top left
  const sheen = c.createLinearGradient(x, y, x + size * 0.6, y + size);
  sheen.addColorStop(0, "rgba(255,255,255,.30)");
  sheen.addColorStop(0.45, "rgba(255,255,255,0)");
  c.fillStyle = sheen;
  c.fillRect(x, y, size, size);
  c.restore();
}

/** The picture scaled to fill w x h and centred: a picture of another shape loses its edges. */
function cover(c: CanvasRenderingContext2D, img: HTMLImageElement, w: number, hh: number): void {
  const k = Math.max(w / img.width, hh / img.height);
  const dw = img.width * k;
  const dh = img.height * k;
  c.drawImage(fitted(img, dw, dh), (w - dw) / 2, (hh - dh) / 2, dw, dh);
}

interface Source {
  entry: CatalogEntry;
  icon: Image_ | null;
  shot: Image_ | null;
  shotId?: string;
}

/** Reads the icon's colours (a 24 px copy); null when the browser will not let it be read. */
function pixelsOf(icon: Image_ | null): number[] | null {
  if (!icon?.img || !icon.readable) return null;
  try {
    const c = ctx(canvas(24, 24));
    c.drawImage(icon.img, 0, 0, 24, 24);
    return Array.prototype.slice.call(c.getImageData(0, 0, 24, 24).data) as number[];
  } catch {
    return null;
  }
}

const palettes: Record<string, Palette> = {};

/** "#rrggbb" as "r,g,b". */
const rgbOf = (hex: string): string =>
  [1, 3, 5].map((at) => String(parseInt(hex.substr(at, 2), 16))).join(",");

/** The hero picture down to a few dozen pixels and back up: a blur nothing computes live. */
function soften(hero: HTMLCanvasElement): HTMLCanvasElement {
  const w = SIZE.soft[0];
  const hh = SIZE.soft[1];
  const out = canvas(w, hh);
  const c = ctx(out);
  const tiny = canvas(60, 34);
  ctx(tiny).drawImage(hero, 0, 0, 60, 34);
  c.drawImage(tiny, 0, 0, w, hh);
  c.fillStyle = "rgba(13,12,11,.38)";
  c.fillRect(0, 0, w, hh);
  return out;
}

/** Every kind but the soft one, which is a small hero blurred (below), at `size` pixels. */
function draw(
  kind: Exclude<ArtKind, "soft">,
  src: Source,
  size: [number, number]
): HTMLCanvasElement {
  const w = size[0];
  const hh = size[1];
  const out = canvas(w, hh);
  const c = ctx(out);
  const e = src.entry;
  const icon_ = src.icon?.img ?? null;
  if (kind === "tile") {
    icon(c, icon_, e, 0, 0, w);
    return out;
  }
  if (kind === "lit") {
    // facing the viewer, lit from the top left, with its shadow
    const s = LIT.size;
    c.translate(LIT.pad, LIT.top);
    c.save();
    c.shadowColor = "rgba(0,0,0,.5)";
    c.shadowBlur = 60;
    c.shadowOffsetY = 26;
    c.fillStyle = "#000";
    rounded(c, 4, 4, s - 8, s - 8, s * ev.radius.icon);
    c.fill();
    c.restore();
    icon(c, icon_, e, 0, 0, s);
    return out;
  }

  const hero = kind === "hero";
  const shot = src.shot?.img ?? null;
  // an app without an icon has its letter tile as its icon: the art takes the tile's colour
  const own = src.icon ? artColor(e) : rgbOf(letterGradient(e.id)[0]);
  const p = palettes[e.id] ?? (palettes[e.id] = paletteOf(pixelsOf(src.icon), own));
  if (shot) {
    cover(c, shot, w, hh);
    return out;
  }
  const cx = w * (hero ? 0.78 : 0.5);
  const cy = hh * (hero ? 0.4 : 0.45);
  const bg = c.createRadialGradient(cx, cy, 0, cx, cy, w * (hero ? 0.75 : 0.85));
  bg.addColorStop(0, p.bg[1]);
  bg.addColorStop(1, p.bg[0]);
  c.fillStyle = bg;
  c.fillRect(0, 0, w, hh);
  const ix = hero ? w * 0.71 : w * 0.5;
  const iy = hero ? hh * 0.38 : hh * 0.5;
  const isz = hero ? hh * 0.36 : hh * 0.5;
  glow(c, ix, iy, isz * 1.1, p.glow);
  if (!hero) {
    // the card's edges dimmed (the hero's dark for the words is the scrim, a layer of its own)
    const v = c.createRadialGradient(w / 2, hh * 0.45, hh * 0.4, w / 2, hh * 0.45, w * 0.62);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(0,0,0,.45)");
    c.fillStyle = v;
    c.fillRect(0, 0, w, hh);
  }
  dither(c, w, hh);
  if (!hero) {
    // the icon lifted off the field by a shadow of its own shape, then the icon itself, untouched
    // (the hero's icon is a layer of its own)
    c.save();
    c.shadowColor = "rgba(0,0,0,.5)";
    c.shadowBlur = isz * 0.22;
    c.shadowOffsetY = isz * 0.08;
    c.fillStyle = "#000";
    rounded(c, ix - isz / 2 + 2, iy - isz / 2 + 2, isz - 4, isz - 4, isz * ev.radius.icon);
    c.fill();
    c.restore();
    icon(c, icon_, e, ix - isz / 2, iy - isz / 2, isz);
  }
  return out;
}

// ---- the cache and the queue ----

/**
 * A kept picture: the address of its encoded copy (shown as a plain image, which costs the
 * compositor nothing per frame), or the canvas itself when the icon's pixels may not be read back.
 */
export type Art = string | HTMLCanvasElement;
const cache: Record<string, Art> = {};
const keyOf = (id: string, kind: ArtKind, shot?: string): string =>
  id + ":" + kind + (shot ? ":" + shot : "");

/** Hero, card and soft art differ with a picture; tiles never take one. */
const shotKey = (kind: ArtKind, shot?: string): string | undefined =>
  kind === "hero" || kind === "card" || kind === "soft" ? shot : undefined;

/**
 * The picture's encoded copy behind a short blob: address. (A data: address is a string of a
 * hundred kilobytes the style system parses each time a box shows it: tens of ms on a TV.)
 */
function encode(el: HTMLCanvasElement, kind: ArtKind): Art {
  let data: string;
  try {
    // the icon pictures keep their transparency; the rest are opaque and smaller as JPEG
    data =
      kind === "tile" || kind === "lit"
        ? el.toDataURL("image/png")
        : el.toDataURL("image/jpeg", 0.9);
  } catch {
    return el;
  }
  const bytes = atob(data.slice(data.indexOf(",") + 1));
  const raw = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) raw[i] = bytes.charCodeAt(i);
  return URL.createObjectURL(new Blob([raw], { type: data.slice(5, data.indexOf(";")) }));
}

function kept(kind: ArtKind, src: Source): Art {
  const key = keyOf(src.entry.id, kind, shotKey(kind, src.shotId));
  const known = cache[key] as Art | undefined;
  if (known) return known;
  // (the soft one is the hero drawn at its own small size: a sixteenth of the work)
  const drawn =
    kind === "soft"
      ? soften(draw("hero", src, SIZE.soft))
      : draw(kind, src, drawnSize(kind, !!src.shot));
  return (cache[key] = encode(drawn, kind));
}

interface Job {
  entry: CatalogEntry;
  kind: ArtKind;
  shot?: string;
  done: (art: Art) => void;
}
const queue: Job[] = [];
let running = false;

/** Drawing waits while the remote is in use: keys and the motion they start come first. */
// (longer than the longest move a key starts, the 520 ms crossfade: a picture never lands in one)
const QUIET_MS = 600;
let lastKey = 0;
if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    () => {
      lastKey = Date.now();
    },
    true
  );
}

/** One picture per task, so a screen full of new art never blocks a frame for long. */
function next(): void {
  const wait = lastKey + QUIET_MS - Date.now();
  if (wait > 0) {
    setTimeout(next, wait);
    return;
  }
  const job = queue.shift();
  if (!job) {
    running = false;
    return;
  }
  const iconUrl = iconSource(job.entry.id);
  const shotId = shotKey(job.kind, job.shot);
  const shotUrl = shotId ? pictureUrl(shotId) : undefined;
  let icon_: Image_ | null = null;
  let shot: Image_ | null = null;
  let left = 2;
  const ready = (): void => {
    left -= 1;
    if (left > 0) return;
    job.done(kept(job.kind, { entry: job.entry, icon: icon_, shot: shot, shotId: shotId }));
    setTimeout(next, 0);
  };
  if (iconUrl)
    loadImage(iconUrl, (loaded) => {
      icon_ = loaded;
      ready();
    });
  else ready();
  if (shotUrl)
    loadImage(shotUrl, (loaded) => {
      shot = loaded;
      // the screens that asked for it fall back to the icon
      if (!loaded.img && shotId && !failed[shotId]) {
        failed[shotId] = true;
        onFailed.forEach((f) => {
          f();
        });
      }
      ready();
    });
  else ready();
}

/** Kept pictures that would not load (a download cut short, a file gone): never shown again. */
const failed: Record<string, true | undefined> = {};
let onFailed: (() => void)[] = [];

/** `sha` names a picture to show: one there is and that has not failed to load. */
export function pictureOk(sha: string | undefined): sha is string {
  return sha !== undefined && !failed[sha];
}

/** How many pictures have failed so far: a screen that uses it draws again when one does. */
export function useFailedPictures(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const changed = (): void => {
      setN((x) => x + 1);
    };
    onFailed.push(changed);
    return () => {
      onFailed = onFailed.filter((f) => f !== changed);
    };
  }, []);
  return n;
}

/** The kept picture now, when it is drawn already. */
export function artNow(entry: CatalogEntry, kind: ArtKind, shot?: string): Art | null {
  return cache[keyOf(entry.id, kind, shotKey(kind, shot))] ?? null;
}

/** Calls `done` with the picture: at once when it is kept, else once drawn (in turn). */
export function requestArt(
  entry: CatalogEntry,
  kind: ArtKind,
  shot: string | undefined,
  done: (art: Art) => void
): void {
  const now = artNow(entry, kind, shot);
  if (now) {
    done(now);
    return;
  }
  queue.push({ entry: entry, kind: kind, shot: shot, done: done });
  if (!running) {
    running = true;
    setTimeout(next, 0);
  }
}

/** Draws pictures a screen will soon need while nothing else is happening. */
export function prefetchArt(list: CatalogEntry[], kinds: ArtKind[]): void {
  list.forEach((entry) => {
    kinds.forEach((kind) => {
      requestArt(entry, kind, undefined, () => undefined);
    });
  });
}

/**
 * The kept picture as a box's background (a canvas copy when it cannot be encoded); it fades in once it is
 * drawn and decoded, and shows at once when it already was. Preact only owns the empty wrapper.
 */
export function ArtCanvas(props: {
  entry: CatalogEntry;
  kind: ArtKind;
  shot?: string;
  class?: string;
}): VNode {
  const ref = useRef<HTMLSpanElement>(null);
  const size = SIZE[props.kind];
  const cls = "os-art" + (props.class ? " " + props.class : "");
  useLayoutEffect(() => {
    let live = true;
    let sync = true;
    const box = ref.current as HTMLElement;
    requestArt(props.entry, props.kind, props.shot, (art) => {
      if (!live) return;
      // a picture kept from before shows at once (a screen coming back), a new one fades in
      const on = cls + " on" + (sync ? " now" : "");
      let el: HTMLElement;
      if (typeof art === "string") {
        // an image element, not a box's background: Chromium composites a lone image directly,
        // as the picture it is, so it is never painted into tiles again (decorative: no alt
        // text); it shows once the picture is decoded
        const img = document.createElement("img");
        img.alt = "";
        img.className = cls;
        img.onload = () => {
          if (live) img.className = on;
        };
        img.src = art;
        el = img;
      } else {
        const copy = canvas(art.width, art.height);
        ctx(copy).drawImage(art, 0, 0);
        copy.className = on;
        el = copy;
      }
      el.style.width = String(size[0]) + "px";
      el.style.height = String(size[1]) + "px";
      while (box.firstChild) box.removeChild(box.firstChild);
      box.appendChild(el);
    });
    sync = false;
    return () => {
      live = false;
    };
  }, [props.entry.id, props.kind, props.shot]);
  return <span ref={ref} class="os-art-w" />;
}

// ---- the backdrop ----

interface Want {
  key: string;
  entry: CatalogEntry;
  kind: "hero" | "soft";
  shot?: string;
}
let wanted: Want | null = null;
let onWant: ((want: Want | null) => void) | null = null;

/** The picture behind the screen: an app's hero or soft art, or none (the plain ground). */
export function setBackdrop(
  entry: CatalogEntry | null,
  kind?: "hero" | "soft",
  shot?: string
): void {
  const k = kind ?? "hero";
  const key = entry ? keyOf(entry.id, k, shot) : "";
  if (key === (wanted ? wanted.key : "")) return;
  wanted = entry ? { key: key, entry: entry, kind: k, shot: shot } : null;
  if (onWant) onWant(wanted);
}

export function Backdrop(): VNode {
  // two fixed slots, the next picture always going into the one not shown: the screen keeps the
  // same layers while focus moves, so nothing around them is drawn again (a layer added or
  // removed redraws the whole page under it). The hidden slot is fully transparent and costs
  // nothing to draw.
  const [slots, setSlots] = useState<(Want | null)[]>([wanted, null]);
  const [on, setOn] = useState(wanted ? wanted.key : "");
  useEffect(() => {
    onWant = (want) => {
      if (want)
        setSlots((all) => {
          if (all.some((l) => l?.key === want.key)) return all;
          const shown = all.findIndex((l) => l?.key === onKey);
          return shown === 0 ? [all[0], want] : [want, all[1]];
        });
      onKey = want ? want.key : "";
      setOn(onKey);
    };
    let onKey = wanted ? wanted.key : "";
    return () => {
      onWant = null;
    };
  }, []);
  return (
    <div class="os-bd" data-layer="1">
      {slots.map((l, i) => (
        <div key={i} class={"os-bd-l" + (l?.key === on ? " on" : "")} data-layer="1">
          {l ? (
            <ArtCanvas
              entry={l.entry}
              kind={l.kind}
              shot={l.shot}
              class={l.shot ? "bg" : "bg own"}
            />
          ) : null}
          {l?.kind === "hero" && !l.shot ? (
            <ArtCanvas entry={l.entry} kind="lit" class="lit" />
          ) : null}
        </div>
      ))}
      <i class={"os-bd-s" + (slots.some((l) => l?.key === on && l.kind === "hero") ? " on" : "")} />
    </div>
  );
}
