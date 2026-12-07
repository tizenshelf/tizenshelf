// SPDX-License-Identifier: GPL-3.0-only
// Key art built from each app's icon, and the backdrop behind the Evening screens.
//
// An app's hero art is the picture the catalog prepared for the store (art.hero), else its own
// first kept screenshot, shown in a frame of its own beside the hero's words: scaled to fill the
// frame and centred, so a picture of another shape
// loses its edges rather than showing bars; never blurred or tinted, since some are licensed
// without derivatives. Without one nothing is invented: the icon stands on a plain field of its own
// colour carried out to the tile's edge (field.ts), so icon and tile read as one object, as a TV's
// own app screens show an app without artwork. No light is drawn into it: the only light is the
// focused tile's lift and shadow.
// The dark that keeps Home's words legible is a layer of its own over the picture (the scrim), not
// drawn into it. Each picture is drawn once per app and kind on a canvas and
// kept; a <ArtCanvas> copies the kept canvas into its own once when it mounts. Nothing is drawn
// per frame and no CSS blur runs: the soft backdrop of the app page is the hero picture scaled
// down and up again.
//
//   hero  960x540, shown full screen behind Home, scaled up, under the scrim (a dark wash of the
//         field); never a picture: words are read on it
//   frame 640x360, the hero's picture, in its own frame at the end side where the icon would be
//   lit   300x300, the hero's icon at its own size, with an edge of light
//   card  248x248, a shelf or All apps card: the icon is the card, never a picture (below)
//   soft  240x135, the app page's backdrop, blurred by the scaling: the field, or the art prepared
//         for the store (never a screenshot)
// These are the sizes shown at rest. A card is drawn at its focused size (ev.lift.card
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
import { iconSource, iconState, letterGradient } from "./kit";
import { pictureUrl } from "./app-shots";
import { artColor } from "./entry-info";
import { type Field, contrast, fieldOf, heroGround, luminance } from "./field";
import { ev, move } from "./tokens";

export type ArtKind = "hero" | "lit" | "card" | "soft" | "frame";
const SIZE: Record<ArtKind, [number, number]> = {
  hero: [960, 540],
  lit: [300, 300],
  card: [ev.card.w, ev.card.h],
  soft: [240, 135],
  frame: [640, 360]
};

/** Where the hero's icon sits on the frame. */
const LIT = { x: 1213, y: 260 };
/** The hero's picture in its frame: ending at the safe area's end edge, level with the icon. */
const FRAME = { x: 1920 - ev.safe.x - SIZE.frame[0], y: LIT.y + 150 - SIZE.frame[1] / 2 };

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
    // the hero's icon, where the drawn art has it
    ".os-bd-l .lit{left:" +
    String(LIT.x) +
    "px;top:" +
    String(LIT.y) +
    "px}" +
    // the hero's picture: in a frame of its own at the end side, never under the words
    ".os-bd-l .frm{left:" +
    String(FRAME.x) +
    "px;top:" +
    String(FRAME.y) +
    "px;border-radius:" +
    String(ev.radius.card) +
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
function drawnSize(kind: ArtKind): [number, number] {
  if (kind !== "card") return SIZE[kind];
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

/** A canvas as every TV this page runs on has it: always with a 2D context. */
interface Canvas2D {
  getContext(id: "2d"): CanvasRenderingContext2D;
}
const ctx = (el: HTMLCanvasElement): CanvasRenderingContext2D =>
  (el as unknown as Canvas2D).getContext("2d");

/** The icon on its own: the kept picture with rounded corners, or the letter tile. */
function icon(
  c: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  entry: CatalogEntry,
  x: number,
  y: number,
  size: number,
  radius = size * ev.radius.icon
): void {
  c.save();
  rounded(c, x, y, size, size, radius);
  c.clip();
  if (img) {
    c.drawImage(fitted(img, size, size), x, y, size, size);
  } else if (iconState(entry.id) === "wait") {
    // on its way: a quiet plate on the field, no letter that would turn into the icon
    c.fillStyle = ev.plate;
    c.fillRect(x, y, size, size);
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

/** The size of the copy of an icon its field is decided from. */
const SAMPLE = 48;

/** An app's field, decided once from its icon (or its letter tile) and kept. */
const fields: Record<string, Field> = {};
function fieldFor(src: Source): Field {
  const e = src.entry;
  const fieldKey = e.id + ":" + iconState(e.id);
  const known = fields[fieldKey] as Field | undefined;
  if (known) return known;
  // (a letter tile is always read: the category colour is for an icon that cannot be)
  const fallback = artColor(e).split(",").map(Number);
  let pixels: Uint8ClampedArray | null = null;
  // a picture served without CORS cannot be read: its category colour, unmeasured; an icon that
  // did not load is the letter tile, read like any icon (never the bare category colour)
  if ((!src.icon?.img || src.icon.readable) && iconState(e.id) !== "wait")
    try {
      const c = ctx(canvas(SAMPLE, SAMPLE));
      icon(c, src.icon?.img ?? null, e, 0, 0, SAMPLE);
      pixels = c.getImageData(0, 0, SAMPLE, SAMPLE).data;
    } catch {
      pixels = null;
    }
  return (fields[fieldKey] = fieldOf(pixels, SAMPLE, fallback));
}

// ---- cards: the icon is the card ----

/** The page's ground, which a card's edge must stand out from. */
const GROUND = [13, 12, 11];
/**
 * A card's rim against the ground at least: WCAG's 3:1 for graphics, with room for the JPEG and
 * for the card drawn at its lifted size being shown smaller at rest.
 */
const EDGE_RATIO = 3.6;

/**
 * How an icon fills a square card, read from its own pixels: "square" is opaque to its corners
 * (drawn edge to edge, the card's rounding taking only its corner pixels), "rounded" is opaque but
 * for rounded corners of its own (drawn edge to edge over its own corner colours, so no notch of
 * ground shows), "logo" is a shape on transparency (it stands on its field at 70 % of the card).
 * An icon is never drawn larger than the card, so none of it is cut.
 */
interface Fit {
  kind: "square" | "rounded" | "logo";
  /** The icon's rim colour near each corner: top left, top right, bottom left, bottom right. */
  corners: number[][];
}
const fits: Record<string, Fit> = {};
function fitFor(src: Source, fld: Field): Fit {
  const e = src.entry;
  const key = e.id + ":" + iconState(e.id);
  const known = fits[key] as Fit | undefined;
  if (known) return known;
  const flat = [fld.rgb, fld.rgb, fld.rgb, fld.rgb];
  const img = src.icon?.img ?? null;
  // the letter tile fills its square; a picture that cannot be read is drawn whole over its field
  if (!img) return (fits[key] = { kind: "square", corners: flat });
  let p: Uint8ClampedArray | null = null;
  if (src.icon?.readable)
    try {
      const c = ctx(canvas(SAMPLE, SAMPLE));
      c.drawImage(fitted(img, SAMPLE, SAMPLE), 0, 0, SAMPLE, SAMPLE);
      p = c.getImageData(0, 0, SAMPLE, SAMPLE).data;
    } catch {
      p = null;
    }
  if (!p) return (fits[key] = { kind: "rounded", corners: flat });
  const px = p;
  const n = SAMPLE;
  // a corner of its own reaches at most this far along each edge
  const q = Math.round(n * 0.3);
  const alpha = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= n || y >= n ? 0 : px[(y * n + x) * 4 + 3];
  const inCorner = (x: number, y: number): boolean =>
    (x < q || x >= n - q) && (y < q || y >= n - q);
  for (let y = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1)
      if (!inCorner(x, y) && alpha(x, y) < 250)
        return (fits[key] = { kind: "logo", corners: flat });
  // the rim near each corner: opaque pixels two or less from transparency
  const corners = [
    [0, 0],
    [n - q, 0],
    [0, n - q],
    [n - q, n - q]
  ].map((at, k) => {
    const sum = [0, 0, 0];
    let count = 0;
    for (let y = at[1]; y < at[1] + q; y += 1)
      for (let x = at[0]; x < at[0] + q; x += 1) {
        if (alpha(x, y) < 250) continue;
        if (Math.min(alpha(x - 2, y), alpha(x + 2, y), alpha(x, y - 2), alpha(x, y + 2)) >= 128)
          continue;
        const i = (y * n + x) * 4;
        sum[0] += px[i];
        sum[1] += px[i + 1];
        sum[2] += px[i + 2];
        count += 1;
      }
    return count ? sum.map((v) => v / count) : flat[k];
  });
  const square = [alpha(0, 0), alpha(n - 1, 0), alpha(0, n - 1), alpha(n - 1, n - 1)].every(
    (v) => v >= 250
  );
  return (fits[key] = { kind: square ? "square" : "rounded", corners: corners });
}

/**
 * A thin line just inside the card's edge, as light as the darkest side of the card's rim needs
 * to stand out from the ground by EDGE_RATIO (a dark icon would melt into it), and a faint one
 * where the rim already does.
 */
function rim(c: CanvasRenderingContext2D, s: number): void {
  const r = ev.radius.card * ev.lift.card;
  let a = 0.1;
  const d = pixelsOf(c, s, s);
  const ground = luminance(GROUND);
  if (d) {
    const p = d.data;
    const mean = (x0: number, y0: number, x1: number, y1: number): number[] => {
      const sum = [0, 0, 0];
      let count = 0;
      for (let y = y0; y < y1; y += 1)
        for (let x = x0; x < x1; x += 1) {
          const i = (y * s + x) * 4;
          sum[0] += p[i];
          sum[1] += p[i + 1];
          sum[2] += p[i + 2];
          count += 1;
        }
      return sum.map((v) => v / count);
    };
    const m = Math.round(r);
    const sides = [
      mean(m, 0, s - m, 3),
      mean(m, s - 3, s - m, s),
      mean(0, m, 3, s - m),
      mean(s - 3, m, s, s - m)
    ];
    for (const side of sides) {
      while (a < 1) {
        const lit = luminance(side.map((v) => a * 255 + (1 - a) * v));
        if (contrast(lit, ground) >= EDGE_RATIO) break;
        a += 0.02;
      }
    }
  } else a = 0.34;
  c.save();
  c.beginPath();
  const h = 1;
  c.moveTo(r, h);
  c.arcTo(s - h, h, s - h, s - h, r - h);
  c.arcTo(s - h, s - h, h, s - h, r - h);
  c.arcTo(h, s - h, h, h, r - h);
  c.arcTo(h, h, s - h, h, r - h);
  c.closePath();
  c.strokeStyle = "rgba(255,255,255," + a.toFixed(2) + ")";
  c.lineWidth = 2;
  c.stroke();
  c.restore();
}

/** A canvas's pixels, or null once a picture served without CORS has tainted it. */
function pixelsOf(c: CanvasRenderingContext2D, w: number, hh: number): ImageData | null {
  try {
    return c.getImageData(0, 0, w, hh);
  } catch {
    return null;
  }
}

/** A card, `s` pixels square: the icon as the card (see Fit), with its rim. */
function card(src: Source, s: number): { el: HTMLCanvasElement; fit: Fit["kind"] } {
  const out = canvas(s, s);
  const c = ctx(out);
  const fld = fieldFor(src);
  const fit = fitFor(src, fld);
  const img = src.icon?.img ?? null;
  if (fit.kind === "logo") {
    c.fillStyle = "rgb(" + fld.rgb.map(Math.round).join(",") + ")";
    c.fillRect(0, 0, s, s);
    // its opaque part 70 % of the card at its longer side, centred, so logos look one size
    const b = fld.box;
    const isz = Math.round((s * 0.7) / Math.max(b[2] - b[0], b[3] - b[1]));
    icon(
      c,
      img,
      src.entry,
      Math.round(s / 2 - (isz * (b[0] + b[2])) / 2),
      Math.round(s / 2 - (isz * (b[1] + b[3])) / 2),
      isz
    );
  } else {
    // under the icon, its own corner colours blended across the card: a rounded corner of the
    // icon's own shows them, never the ground
    const four = canvas(2, 2);
    const f = ctx(four);
    fit.corners.forEach((rgb, k) => {
      f.fillStyle = "rgb(" + rgb.map(Math.round).join(",") + ")";
      f.fillRect(k % 2, Math.floor(k / 2), 1, 1);
    });
    c.drawImage(four, 0, 0, s, s);
    if (img) c.drawImage(fitted(img, s, s), 0, 0, s, s);
    else icon(c, null, src.entry, 0, 0, s, 0);
  }
  rim(c, s);
  return { el: out, fit: fit.kind };
}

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
  if (kind === "lit") {
    icon(c, icon_, e, 0, 0, w);
    // an edge of light, so a dark icon still has an outline on the dark ground
    rounded(c, 1, 1, w - 2, w - 2, (w - 2) * ev.radius.icon);
    c.strokeStyle = "rgba(255,255,255,.16)";
    c.lineWidth = 2;
    c.stroke();
    return out;
  }

  const shot = src.shot?.img ?? null;
  if (shot) {
    cover(c, shot, w, hh);
    return out;
  }
  // flat, no gradient: a gradient this calm shows in 8-bit steps on a TV panel
  c.fillStyle = "rgb(" + heroGround(fieldFor(src).rgb).map(Math.round).join(",") + ")";
  c.fillRect(0, 0, w, hh);
  return out;
}

// ---- the cache and the queue ----

/**
 * A kept picture: the address of its encoded copy (shown as a plain image, which costs the
 * compositor nothing per frame), or the canvas itself when the icon's pixels may not be read back.
 */
export type Art = string | HTMLCanvasElement;
const cache: Record<string, Art> = {};
// (with the icon as the page has it: a picture drawn while the icon was on its way is drawn again
// once it is kept, or once it is known to be missing)
const keyOf = (id: string, kind: ArtKind, shot?: string): string =>
  id + ":" + kind + (shot ? ":" + shot : "") + ":" + iconState(id);

/** The frame and the soft art show a picture; the hero's ground, the lit icon and cards never do. */
const shotKey = (kind: ArtKind, shot?: string): string | undefined =>
  kind === "frame" || kind === "soft" ? shot : undefined;

/**
 * The picture's encoded copy behind a short blob: address. (A data: address is a string of a
 * hundred kilobytes the style system parses each time a box shows it: tens of ms on a TV.)
 */
function encode(el: HTMLCanvasElement, kind: ArtKind): Art {
  let data: string;
  try {
    // the icon pictures keep their transparency; the rest are opaque and smaller as JPEG
    data = kind === "lit" ? el.toDataURL("image/png") : el.toDataURL("image/jpeg", 0.9);
  } catch {
    return el;
  }
  const bytes = atob(data.slice(data.indexOf(",") + 1));
  const raw = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) raw[i] = bytes.charCodeAt(i);
  return URL.createObjectURL(new Blob([raw], { type: data.slice(5, data.indexOf(";")) }));
}

/** How each card drew its icon (Fit), for the screen check: a card is never a picture. */
const fitOf: Record<string, string> = {};

function kept(kind: ArtKind, src: Source): Art {
  const key = keyOf(src.entry.id, kind, shotKey(kind, src.shotId));
  const known = cache[key] as Art | undefined;
  if (known) return known;
  let drawn: HTMLCanvasElement;
  if (kind === "card") {
    const made = card(src, drawnSize(kind)[0]);
    fitOf[key] = made.fit;
    drawn = made.el;
  } else if (kind === "soft") {
    // (the soft one is the hero drawn at its own small size: a sixteenth of the work)
    drawn = soften(draw("hero", src, SIZE.soft));
  } else drawn = draw(kind, src, drawnSize(kind));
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
      const key = keyOf(props.entry.id, props.kind, shotKey(props.kind, props.shot));
      const fit = fitOf[key] as string | undefined;
      const on = cls + " on" + (sync ? " now" : "") + (fit ? " fld" : "");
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
      if (fit) el.setAttribute("data-fit", fit);
      el.style.width = String(size[0]) + "px";
      el.style.height = String(size[1]) + "px";
      while (box.firstChild) box.removeChild(box.firstChild);
      box.appendChild(el);
    });
    sync = false;
    return () => {
      live = false;
    };
  }, [props.entry.id, props.kind, props.shot, iconState(props.entry.id)]);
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
              shot={l.kind === "soft" ? l.shot : undefined}
              class={l.kind === "soft" && l.shot ? "bg" : "bg own"}
            />
          ) : null}
          {/* the hero's ground is its calm wash; a picture stands in its own frame beside the
              words (as an app's page on tvOS shows it), else the icon, lit */}
          {l?.kind === "hero" ? (
            l.shot ? (
              <ArtCanvas entry={l.entry} kind="frame" shot={l.shot} class="frm" />
            ) : (
              <ArtCanvas entry={l.entry} kind="lit" class="lit" />
            )
          ) : null}
        </div>
      ))}
      <i class={"os-bd-s" + (slots.some((l) => l?.key === on && l.kind === "hero") ? " on" : "")} />
    </div>
  );
}
