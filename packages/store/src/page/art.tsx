// SPDX-License-Identifier: GPL-3.0-only
// Key art built from each app's icon, and the backdrop behind the Evening screens.
//
// Home's hero shows the picture the catalog prepared for the store (art.hero), over the end 60 % of the frame at full height: scaled to fill that part
// and centred, so a picture of another shape loses its edges rather than showing bars. The picture
// is the catalog's file itself in an image element, at about its own size: never copied through a
// canvas, scaled down or encoded again (the veil is computed from a small read of it). The dark that keeps the words legible and dissolves it into the page's ground
// is a layer of its own over it (the veil), dithered so its long, calm gradients show no 8-bit
// steps. An app without a picture gets its icon's colour in the same place (the cards' fields' hue),
// under the same veil, and on it the icon itself, large, without a tile: an app's screenshots are
// on its page only.
// Each picture is drawn once per app and kind on a canvas and kept; a <ArtCanvas> copies the
// kept canvas into its own once when it mounts. Nothing is drawn per frame and no CSS blur runs:
// the soft backdrop of the app page is the hero picture blurred once at its small size.
//
//   hero  960x540, shown full screen behind Home, scaled up: the page's ground, and without a
//         picture the icon's colour over its end 60 %
//   veil  576x540, over the hero's picture: toward the words, toward the rows and toward the top
//         bar it turns into the ground
//   lit   340x340, the hero's icon: the whole of it, or its drawing alone off a dark ground of its own
//   card  248x248, a shelf or All apps card: the icon is the card, never a picture (below)
//   soft  240x135, the app page's backdrop, blurred once when drawn: the field, or the art prepared
//         for the store (never a screenshot)
//   shot  560 wide, a screenshot at the size the app page's strip shows it (560x315, so pixel for
//         pixel): the whole 1920x1080 file is decoded and scaled only once, here, never at each
//         visit to the page
//   lift  the same for the focused one, which the strip shows scaled up (594 wide): 890 wide
//   icon  300x300, the app's icon as it is, for the icons beside names (160 px at most): the same
// These are the sizes shown at rest. A card is drawn at its focused size (ev.lift.card
// larger) and shown a little smaller, so the lift never enlarges a bitmap; a big picture is drawn
// small through halvings (`fitted`), as one bilinear step from far larger skips pixels.
//
// <Backdrop> (in the Shell) crossfades between the pictures screens ask for with setBackdrop().
// Only opacity moves, and only on the pictures themselves (a fading box with children would be
// drawn off screen first). The pictures are image elements, which Chromium composites as they
// are, and they live in two fixed slots: moving along the shelf changes what the layers show,
// never which layers there are, so nothing else on the screen is painted again.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { letterGradient } from "@tizenshelf/core/dist/letter-tile";
import { addCss } from "./css";
import { iconSource, iconState, letterHash, setIconSmall } from "./kit";
import { pictureUrl, whenDecoded } from "./picture";
import { artColor } from "./entry-info";
import { blurOnce } from "./blur";
import { type Field, contrast, fieldOf, heroColor, heroGround, luminance } from "./field";
import { ev, FRAME, move } from "./tokens";

export type ArtKind = "hero" | "lit" | "card" | "soft" | "veil" | "shot" | "lift" | "icon";
const SIZE: Record<ArtKind, [number, number]> = {
  hero: [960, 540],
  lit: [340, 340],
  card: [ev.card.w, ev.card.h],
  soft: [240, 135],
  veil: [576 + 4, 540],
  // (as wide as the strip's box, as high as the picture's shape makes it)
  shot: [560, 315],
  // (the focused one is scaled up and lands between pixels: drawn from a copy at its exact size
  // it came out soft, from one half again as large it is as sharp as from the whole file)
  lift: [Math.round(840 * ev.lift.button), Math.round(472 * ev.lift.button)],
  icon: [300, 300]
};

/** Where the hero's icon sits on the frame. */
const LIT = { x: 1330, y: 208 };
/** Where the hero's picture starts, as a share of the frame from the words' side. */
const PICTURE = 0.4;
/**
 * How far down the picture reaches, as a share of the frame: past where the veil has turned it
 * into the ground, so a picture of the usual 16:9 shows whole at about its own size.
 */
const PICTURE_H = 0.6;
/**
 * The veil reaches this many of its pixels past the picture's start, wholly the ground there: its
 * scaled edge blends with what is beside it, which must not be the picture's first column.
 */
const PAD = 4;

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
    // the veil over the hero's picture, at the end side (drawn for the page's direction; the
    // build adds the right-to-left twin)
    ".os-bd-l .veil{left:" +
    String(Math.round(1920 * PICTURE) - 2 * PAD) +
    "px;width:" +
    String(Math.round(1920 * (1 - PICTURE)) + 2 * PAD) +
    "px!important;height:1080px!important}" +
    // the hero's picture itself, the catalog's file as it is, filling the end 60 % at full height
    ".os-bd-l .pic{left:" +
    String(Math.round(1920 * PICTURE)) +
    "px;width:" +
    String(Math.round(1920 * (1 - PICTURE))) +
    "px;height:" +
    String(Math.round(1080 * PICTURE_H)) +
    "px;object-fit:cover}" +
    // not drawn where the veil is wholly the ground (veil() below, its `keep`): a new hero holds
    // the page's next frame until it is drawn
    ".tint,.veil,.pic{clip:rect(108px,auto,616px,auto)}" +
    // right to left the soft field turns round with the words; a picture never does
    "html[dir=rtl] .os-bd-l .bg.own{transform:scaleX(-1)}"
);

// ---- pictures ----

/** A picture to draw from: an image element, or an icon the browser decoded at a card's size. */
type Pic = HTMLImageElement | ImageBitmap;
interface Image_ {
  img: Pic | null;
  /** Its pixels can be read (served with CORS); a tainted picture still draws. */
  readable: boolean;
  sample?: Pic | HTMLCanvasElement;
}
// (one picture loads at a time: the queue below draws one job after another)
const images: Record<string, Image_> = {};

/** How wide an icon is decoded: the largest it is drawn at (a hero's, with much room around its drawing). */
const ICON_PX = 512;
/** How wide a hero's picture is decoded for drawing (the hero's part, 576 px; the veil reads it). */
const SHOT_PX = 640;

/**
 * Loads `url` once (with CORS so its colours can be read, else without); `done` gets the result.
 * A picture to draw from is decoded and scaled off the page's thread at `small` px wide where
 * the browser can (createImageBitmap with a size, Chromium 54 and later): a 1080 px icon drawn as a 278 px
 * card, or a 1920 px screenshot read for a veil, is then never decoded whole on the page's thread.
 */
function loadImage(url: string, done: (loaded: Image_) => void, small?: number): void {
  const id = url + tagOf(small);
  const known = (images[id] ?? images[url]) as Image_ | undefined;
  if (known) {
    done(known);
    return;
  }
  // (asked for again while on its way: loaded once)
  const waiting = loading[id];
  if (waiting) {
    waiting.push(done);
    return;
  }
  loading[id] = [done];
  loadOnce(
    url,
    (loaded) => {
      const all = loading[id] ?? [];
      loading[id] = undefined;
      all.forEach((f) => {
        f(loaded);
      });
    },
    small
  );
}
const loading: Record<string, ((loaded: Image_) => void)[] | undefined> = {};
/** A picture decoded small has an entry of its own; so has one decoded at the strip's width. */
const tagOf = (small?: number): string =>
  !small ? "" : small === SIZE.shot[0] || small === SIZE.lift[0] ? "#" + String(small) : "#s";
/** A screenshot's copy for the app page's strip, at rest or focused. */
const strip = (kind: ArtKind): kind is "shot" | "lift" => kind === "shot" || kind === "lift";

type MakeBitmap = (blob: Blob, options: object) => Promise<ImageBitmap>;
interface Scaling {
  blob: Blob;
  px: number;
  make: MakeBitmap;
  ok: (img: ImageBitmap) => void;
  no: (why: unknown) => void;
}
/** How long the thread that scales may take to answer for the first time. */
const SCALER_MS = 3000;
/** That thread (widget/scale.js); null where there is none, undefined before its first picture. */
let scaler: Worker | null | undefined;
let scalings: Record<string, Scaling> = {};
let lastScaling = 0;

/** No such thread after all: what it was asked for is scaled on the page's own. */
function noScaler(): void {
  if (scaler) scaler.terminate();
  scaler = null;
  const left = scalings;
  scalings = {};
  for (const n of Object.keys(left)) {
    const s = left[n];
    s.make(s.blob, { resizeWidth: s.px, resizeQuality: "high" }).then(s.ok, s.no);
  }
}

function startScaler(): Worker | null {
  if (typeof Worker === "undefined") return null;
  try {
    const w = new Worker("scale.js");
    const late = setTimeout(noScaler, SCALER_MS);
    w.onerror = () => {
      clearTimeout(late);
      noScaler();
    };
    w.onmessage = (e: MessageEvent) => {
      clearTimeout(late);
      const { n, img } = e.data as { n: number; img?: ImageBitmap };
      const s = scalings[n] as Scaling | undefined;
      if (!s) return;
      delete scalings[n];
      if (img) s.ok(img);
      else s.no(new Error("not a picture"));
    };
    return w;
  } catch {
    return null;
  }
}

/** The picture decoded at `px` wide, scaled on a thread of its own where there is one. */
function scaled(blob: Blob, px: number, make: MakeBitmap): Promise<ImageBitmap> {
  if (scaler === undefined) scaler = startScaler();
  return new Promise((ok, no) => {
    lastScaling += 1;
    scalings[lastScaling] = { blob: blob, px: px, make: make, ok: ok, no: no };
    if (scaler) scaler.postMessage({ n: lastScaling, blob: blob, px: px });
    else noScaler();
  });
}

function loadOnce(url: string, done: (loaded: Image_) => void, small?: number): void {
  // (Chromium 54 and later: undefined on the oldest TVs)
  let make: MakeBitmap | undefined;
  if (typeof window !== "undefined") make = window.createImageBitmap;
  if (small && make && typeof fetch !== "undefined") {
    fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((blob) => scaled(blob, small, make))
      .then(
        (bitmap) => {
          const id = url + tagOf(small);
          images[id] = { img: bitmap, readable: true };
          done(images[id]);
        },
        () => {
          loadImage(url, done);
        }
      );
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
function fitted(img: Pic | HTMLCanvasElement, w: number, hh: number): Pic | HTMLCanvasElement {
  let src: Pic | HTMLCanvasElement = img;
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
  getContext(id: "2d", how?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D;
}
const ctx = (el: HTMLCanvasElement): CanvasRenderingContext2D =>
  // (kept in memory, not on the graphics chip: all that is drawn is read back, for its colours or
  // to encode it, and the page's thread would wait until the chip is free, 150 ms on a TV)
  (el as unknown as Canvas2D).getContext("2d", { willReadFrequently: true });
/** A copy of a drawn picture to show: the drawn one is the cache's. */
export function copyOf(art: HTMLCanvasElement): HTMLCanvasElement {
  const copy = canvas(art.width, art.height);
  (copy as unknown as Canvas2D).getContext("2d").drawImage(art, 0, 0);
  return copy;
}

/** The icon on its own: the kept picture with rounded corners, or the letter tile. */
function icon(
  c: CanvasRenderingContext2D,
  img: Pic | HTMLCanvasElement | null,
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
function cover(c: CanvasRenderingContext2D, img: Pic, w: number, hh: number): void {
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
/** The icon halved down for SAMPLE once: its field, fit and cut-out each read it. */
const sampleOf = (image: Image_ & { img: Pic }): Pic | HTMLCanvasElement =>
  image.sample ?? (image.sample = fitted(image.img, SAMPLE, SAMPLE));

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
      icon(c, src.icon?.img ? sampleOf(src.icon as Image_ & { img: Pic }) : null, e, 0, 0, SAMPLE);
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
      c.drawImage(sampleOf(src.icon as Image_ & { img: Pic }), 0, 0, SAMPLE, SAMPLE);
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
  // (a frame drawn smaller, 1280x720 on some TVs, shrinks the line with the card: it is drawn as
  // much wider, or it would cover no pixel whole and lose the contrast it was given)
  const w = 2 / Math.min(1, FRAME.k);
  c.save();
  c.beginPath();
  const h = w / 2;
  c.moveTo(r, h);
  c.arcTo(s - h, h, s - h, s - h, r - h);
  c.arcTo(s - h, s - h, h, s - h, r - h);
  c.arcTo(h, s - h, h, h, r - h);
  c.arcTo(h, h, s - h, h, r - h);
  c.closePath();
  c.strokeStyle = "rgba(255,255,255," + a.toFixed(2) + ")";
  c.lineWidth = w;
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
    centred(c, src, s, b, Math.round((s * 0.7) / Math.max(b[2] - b[0], b[3] - b[1])));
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

// ---- the hero ----

/**
 * A 32x32 tile of blue noise (void and cluster), 64 levels, one character each from "0" ("\\"
 * left out). Blue noise has no low frequencies: on a flat area it shows no pattern of its own, where
 * a random sequence run along the pixels draws ripples.
 */
const BLUE =
  "@cOh<SEldIZOaRVoNbEQ@kL;a0^A_=1k:]2CK6_:O0Cp?4Be<6m1]8XPjEM9oOdSiJU_jWgAU_f8WcI]PXKgUGfB7WgZ4HBY4Bm7?N2In<RFLj;2l?aC;o2^lJ<Sjb8Mc<OdGoYaD4[m1ZSgG7T4_OHR>c2CK>]oH[V1^=9PiKdAO=D^McmKh@d5ZNp^fV0R9hDkKTg5X;S7i`o5AX=EX9Un:FR5:FlAa4M8AcFM@kbGVJ9Ri0Pe3jLC_f?WhO[KWpS[m2Yn_0C[4>eYH`p;]Ha1T7lJa=3g:?Ff;QC:UIQocNmD7?KTBQ>mOG[1CnTDP_0VJ`j4bh<8BU3^QhY6ld8Vg<cNY8IdmLhB7ZLG@OX_Hi;Kc1E_N3ZJD5p@Ri]4A9Slc>pVf6n1eO[k>Vn<Hi@n`XIg2F=V`H[3FQ4:[DKT@9E5Ig7ReU:Q0>S9amKf1i>MWgCjQ`=hbWpbTMAZ2D]Lck[MCT:OERbn9[bI2l7NG3PB:^lGap7jFA6f^5Yp<X5BJ0?NYBU]m<_i0e=5MR=W3QoI>kBc^HlP`kTo;eF4@ZLFVOJXiAfJaY;V1RL6S1d;V6E]6P_iSf5l@an9_2[8DdMi`eFjfMAZGd>gKj=J8DP;[4E>PGoTj?5EA9Y>E^n3jMR3VB0Yo`WgISdjWb<L0Qn[ULo4X7JT@9paHmbNF>1Bp8N1J6CdX`I8h2bPlc;h`WC6Z:Q5eSjL_X@f]lUi:AfS=^H?ULDP0HeN@h^Cm8]<5Gk:Q>H5OG3mDQk6`2fYn=]lT3K=WHPgTbODZ4bn]VaLY9eBIp@8KS4;FYoa1dA3l>0doLTB<e7?h0NZ7S]GdjDahP9ENiZEM^IU7Fg1NEpU_Em=jMb3V?ZL1?[k6S;pW8k?]:XakR2J;QbW2<Dm:Q6pTfJU?`J4dCRfNl@I9^Bck6@HeZhN^gH`C8c2nCgP=`2G6cR5Zh=WM[nP5T?I0AY;iQF^LX8]kKYo<VDoOG7e3E:`Fp7XbnM3W>k6<iG0AU9eJ_3e?UmIRhXK";
const blue: number[] = [];
for (let i = 0; i < BLUE.length; i += 1) {
  const c = BLUE.charCodeAt(i);
  blue.push((c - 48 - (c > 92 ? 1 : 0) + 0.5) / 64 - 0.5);
}
/** The dither at a pixel, -0.5 to 0.5 of a level: added before rounding, it hides banding. */
const dither = (x: number, y: number): number => blue[((y & 31) << 5) | (x & 31)];

const smooth = (t: number): number => {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
};

/** sRGB level to linear light, for WCAG luminance without a power per pixel. */
const LIN: number[] = [];
for (let v = 0; v < 256; v += 1) {
  const f = v / 255;
  LIN.push(f <= 0.03928 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4));
}
const lin = (r: number, g: number, b: number): number =>
  0.2126 * LIN[Math.round(r)] + 0.7152 * LIN[Math.round(g)] + 0.0722 * LIN[Math.round(b)];

/** Home's words, as shares of the frame in reading order: every line at any length. */
const WORDS = { end: 1120 / 1920, top: 190 / 1080, bottom: 460 / 1080 };
/** The most light a pixel under the words may give off: muted words still read at 4.5:1. */
const WORDS_LUM = 0.045;

/** The hero's picture part is right to left too when the page is (the picture is not mirrored). */
const rtl = (): boolean =>
  typeof document !== "undefined" && document.documentElement.dir === "rtl";

/** The longest a slice of drawing runs before the page gets its thread back (a frame is 16). */
const SLICE_MS = 8;

/**
 * Runs `body` for 0 to n - 1 in slices of at most SLICE_MS, between frames and never while the
 * remote is in use, then `done`: a picture drawn once is never one long task.
 */
function inSlices(
  n: number,
  body: (i: number) => void,
  done: () => void,
  rest: () => number = () => QUIET_MS
): void {
  let i = 0;
  const run = (): void => {
    const wait = lastKey + rest() - performance.now();
    if (wait > 0) {
      setTimeout(run, wait);
      return;
    }
    const end = performance.now() + SLICE_MS;
    while (i < n && performance.now() < end) {
      body(i);
      i += 1;
    }
    if (i < n) setTimeout(run, 0);
    else done();
  };
  run();
}

/**
 * Takes an icon's ground (the blend of its corners' colours) out of `c`, `n` px square, where the
 * icon is drawn `size` px wide at x0, y0: what is left is its drawing. Returns the drawing's box.
 */
function cutOut(
  c: CanvasRenderingContext2D,
  n: number,
  corners: number[][],
  x0: number,
  y0: number,
  size: number
): number[] {
  const d = c.getImageData(0, 0, n, n);
  const p = d.data;
  const box = [n, n, 0, 0];
  for (let y = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1) {
      const i = (y * n + x) * 4;
      const u = (x - x0) / size;
      const v = (y - y0) / size;
      let far = 0;
      for (let k = 0; k < 3; k += 1) {
        const top = corners[0][k] * (1 - u) + corners[1][k] * u;
        const low = corners[2][k] * (1 - u) + corners[3][k] * u;
        far = Math.max(far, Math.abs(p[i + k] - top * (1 - v) - low * v));
      }
      p[i + 3] *= smooth((far - 14) / 34);
      if (p[i + 3] < 128) continue;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x + 1);
      box[3] = Math.max(box[3], y + 1);
    }
  c.putImageData(d, 0, 0);
  return box.map((v) => v / n);
}

/** An icon `isz` px wide on `c`, `s` px square, its box `b` centred. Returns where it starts. */
function centred(
  c: CanvasRenderingContext2D,
  src: Source,
  s: number,
  b: number[],
  isz: number
): [number, number] {
  const x = Math.round(s / 2 - (isz * (b[0] + b[2])) / 2);
  const y = Math.round(s / 2 - (isz * (b[1] + b[3])) / 2);
  icon(c, src.icon?.img ?? null, src.entry, x, y, isz);
  return [x, y];
}

/**
 * The hero's icon, without a tile: a logo as it is; an icon on a dark ground of its own without that
 * ground, which would stand as a square on the hero's colour; any other icon (a bright ground, a
 * picture to its edges, the letter tile) whole, with rounded corners.
 */
function lit(src: Source, s: number): HTMLCanvasElement {
  const out = canvas(s, s);
  const c = ctx(out);
  const fld = fieldFor(src);
  const fit = fitFor(src, fld);
  let b = fit.kind === "logo" ? fld.box : [0, 0, 1, 1];
  let cut = false;
  if (
    src.icon?.img &&
    src.icon.readable &&
    fit.kind !== "logo" &&
    fit.corners.every((rgb) => luminance(rgb) < WORDS_LUM)
  ) {
    const small = ctx(canvas(SAMPLE, SAMPLE));
    icon(small, sampleOf(src.icon as Image_ & { img: Pic }), src.entry, 0, 0, SAMPLE);
    const inner = cutOut(small, SAMPLE, fit.corners, 0, 0, SAMPLE);
    // (one whose drawing reaches its edges has no plain ground to take out)
    cut =
      inner[0] > 0.04 &&
      inner[1] > 0.04 &&
      inner[2] < 0.96 &&
      inner[3] < 0.96 &&
      inner[2] > inner[0];
    if (cut) b = inner;
  }
  const isz = Math.min(ICON_PX, Math.round(s / Math.max(b[2] - b[0], b[3] - b[1])));
  const at = centred(c, src, s, b, isz);
  if (cut) cutOut(c, s, fit.corners, at[0], at[1], isz);
  return out;
}

/**
 * The hero as the veil reads it: the page's ground, and the picture (or the icon's colour) over
 * its end 60 %. Only the icon's colour is shown from it: a picture is shown as the catalog's own
 * file (<HeroPicture>), never copied through a canvas.
 */
function hero(src: Source, w: number, hh: number): HTMLCanvasElement {
  const out = canvas(w, hh);
  const c = ctx(out);
  c.fillStyle = "rgb(" + GROUND.join(",") + ")";
  c.fillRect(0, 0, w, hh);
  const rw = Math.round(w * (1 - PICTURE));
  const rx = rtl() ? 0 : w - rw;
  const shot = src.shot?.img ?? null;
  if (shot) {
    c.save();
    c.beginPath();
    c.rect(rx, 0, rw, hh * PICTURE_H);
    c.clip();
    c.translate(rx, 0);
    cover(c, shot, rw, Math.round(hh * PICTURE_H));
    c.restore();
  } else {
    c.fillStyle = "rgb(" + heroColor(fieldFor(src).rgb).join(",") + ")";
    c.fillRect(rx, 0, rw, hh);
  }
  return out;
}

/**
 * The veil over the hero's picture part (`hero` as drawn, `rw` x `hh` of it): the ground, its
 * opacity rising toward the words (across as far as the brightest part of the picture under them
 * needs, never less than a calm dissolve), toward the rows below and toward the top bar. Each
 * column under the words is veiled as little as keeps all of its pixels at WORDS_LUM or darker.
 * Its alpha is dithered. A picture that cannot be read gets the widest veil. `rest` is how long
 * the remote rests before it is drawn on (asked at each slice); `shared`: over an icon's colour,
 * where the last veil often serves again.
 */
function veil(
  heroArt: HTMLCanvasElement,
  rw: number,
  hh: number,
  done: (drawn: HTMLCanvasElement) => void,
  rest?: () => number,
  shared?: boolean
): void {
  const w = heroArt.width;
  const back = rtl();
  const rx = back ? 0 : w - rw;
  // u: columns of the veil counted from the words' side
  const at = (u: number): number => (back ? rw - 1 - u : u);
  const end = Math.round(w * WORDS.end) - (w - rw);
  const y0 = Math.round(hh * WORDS.top);
  const y1 = Math.round(hh * WORDS.bottom);
  // only the band under the words is read (a read-back is slow on a TV)
  let d: ImageData | null = null;
  try {
    d = ctx(heroArt).getImageData(rx, y0, rw, y1 - y0);
  } catch {
    // tainted: the widest veil
  }
  const need: number[] = [];
  for (let u = 0; u < rw; u += 1) need.push(0);
  const column = (u: number): void => {
    if (!d) {
      need[u] = 0.97;
      return;
    }
    const p = d.data;
    for (let y = 0; y < y1 - y0; y += 2) {
      const i = (y * rw + at(u)) * 4;
      if (lin(p[i], p[i + 1], p[i + 2]) <= WORDS_LUM) continue;
      let lo = need[u];
      let hi = 1;
      for (let k = 0; k < 7; k += 1) {
        const a = (lo + hi) / 2;
        const l = lin(
          a * GROUND[0] + (1 - a) * p[i],
          a * GROUND[1] + (1 - a) * p[i + 1],
          a * GROUND[2] + (1 - a) * p[i + 2]
        );
        if (l <= WORDS_LUM) hi = a;
        else lo = a;
      }
      need[u] = Math.max(need[u], hi);
    }
  };
  const rows = (): void => {
    // never less toward the words; past each bright part, and past the words, it fades out (a
    // column that needs less than the one before it never shows as an edge)
    for (let u = end; u < rw; u += 1) need[u] = 0;
    for (let u = end - 2; u >= 0; u -= 1) need[u] = Math.max(need[u], need[u + 1]);
    const fall: number[] = [];
    for (let k = 0; k < w * 0.15; k += 1) fall.push(1 - smooth(k / (w * 0.15)));
    const across: number[] = [];
    for (let u = 0; u < rw; u += 1) {
      let words = 0;
      for (let k = 0; k < fall.length && k <= u; k += 1)
        words = Math.max(words, need[u - k] * fall[k]);
      across.push(Math.max(1 - smooth(u / (w * 0.2)), words));
    }
    const how = [back ? 1 : 0].concat(across);
    // (every veil has as many columns)
    if (shared && lastVeil && how.every((a, u) => a === lastVeil?.how[u])) {
      done(lastVeil.el);
      return;
    }
    const vw = rw + PAD;
    const out = canvas(vw, hh);
    const o = ctx(out);
    const v = o.createImageData(vw, hh);
    const p = v.data;
    const row = (y: number): void => {
      // into the ground under the rows, and toward the top bar: wholly the ground a little below
      // the bar's lower edge, so nothing in a picture (its own bar, a heading) reads beside the
      // page's; between, the picture at its own strength
      const keep = (1 - smooth((y / hh - 0.47) / 0.1)) * smooth((y / hh - 0.1) / 0.16);
      for (let u = -PAD; u < rw; u += 1) {
        const a = u < 0 ? 1 : 1 - (1 - across[u]) * keep;
        const i = (y * vw + (back ? rw - 1 - u : u + PAD)) * 4;
        p[i] = GROUND[0];
        p[i + 1] = GROUND[1];
        p[i + 2] = GROUND[2];
        p[i + 3] = a * 255 + dither(u, y);
      }
    };
    inSlices(
      hh,
      row,
      () => {
        o.putImageData(v, 0, 0);
        if (shared) lastVeil = { how: how, el: out };
        done(out);
      },
      rest
    );
  };
  inSlices(Math.max(0, end), column, rows, rest);
}

/**
 * The last veil drawn. Most icons' colours are calm under the words and their veils are the same
 * one: it is drawn and encoded once.
 */
let lastVeil: { how: number[]; el: HTMLCanvasElement; blob?: Blob; url?: string } | null = null;

/** The hero picture at the soft size, blurred once (blur.ts) and darkened for the page's text. */
function soften(hero: HTMLCanvasElement): HTMLCanvasElement {
  const c = ctx(hero);
  blurOnce(c, SIZE.soft[0], SIZE.soft[1]);
  c.fillStyle = "rgba(13,12,11,.38)";
  c.fillRect(0, 0, SIZE.soft[0], SIZE.soft[1]);
  return hero;
}

/** Every kind but the soft one, which is a small hero blurred (below), at `size` pixels. */
function draw(
  kind: Exclude<ArtKind, "soft" | "lit">,
  src: Source,
  size: [number, number]
): HTMLCanvasElement {
  const w = size[0];
  const hh = size[1];
  const out = canvas(w, hh);
  const c = ctx(out);
  const icon_ = src.icon?.img ?? null;
  const shot = src.shot?.img ?? null;
  if (kind === "icon" || strip(kind)) {
    // the picture as the browser scaled it while decoding, whole: nothing is cut or drawn over
    const pic = kind === "icon" ? icon_ : shot;
    if (!pic) return out;
    out.height = kind === "icon" ? w : Math.round((w * pic.height) / pic.width);
    c.drawImage(fitted(pic, w, out.height), 0, 0, w, out.height);
    return out;
  }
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
 * A kept picture: the address of its file (the store's, or the browser's copy of a new drawing),
 * shown as a plain image, which costs the compositor nothing per frame; or the canvas itself until
 * it is encoded, or when it cannot be.
 */
export type Art = string | HTMLCanvasElement;
const cache: Record<string, Art> = {};
// (with the icon as the page has it: a picture drawn while the icon was on its way is drawn again
// once it is kept, or once it is known to be missing; a hero and its veil with their side)
const keyOf = (id: string, kind: ArtKind, shot?: string): string =>
  id + ":" + kind + sideOf(kind) + (shot ? ":" + shot : "") + ":" + iconState(id);
/** The side of the page a kind is drawn for: the reading direction's, l or r; none for most. */
const sideOf = (kind: ArtKind): string =>
  kind === "veil" || kind === "hero" ? (rtl() ? "r" : "l") : "";

/** The hero, its veil, the soft art and a strip's copy show a picture; icons and cards never do. */
const shotKey = (kind: ArtKind, shot?: string): string | undefined =>
  kind === "hero" || kind === "veil" || kind === "soft" || strip(kind) ? shot : undefined;

/**
 * What the page draws once from a kept picture is kept by the store too, beside the picture, and a
 * later start shows that file instead of drawing again (no pixel is read). A drawing's name: the
 * picture's hash, what it is (with the page's direction where it matters, and the art's version:
 * a change to how one is drawn changes ART), its format. A card's name also says how its icon
 * fills it (Fit). The store lists the ones it keeps in its state (setMade).
 */
const ART = "1";
/**
 * (some kinds' own: what one shows changed on its own, and the rest is not drawn again for it. An
 * icon's drawings: version 1 could be a letter tile under the icon's name)
 */
const versionOf = (kind: ArtKind): string =>
  ["card", "soft"].includes(kind) ? "2" : ["veil", "lit", "hero"].includes(kind) ? "3" : ART;
let made: string[] = [];
let keeper: ((name: string, data: Blob) => void) | null = null;
/** The drawings the store keeps (its state's `made`). */
export function setMade(names: string[] | undefined): void {
  made = names ?? [];
  // the kept sized icons: shown in place of the whole file (one made since the start stays)
  const end = ".icon" + ART + ".png";
  for (const name of made)
    if (name.length === 64 + end.length && name.endsWith(end))
      setIconSmall(pictureUrl(name.slice(0, 64)), pictureUrl(name), false);
}
/** How a drawing goes to the store to be kept (state.ts, once the page has its address). */
export function setArtKeeper(keep: ((name: string, data: Blob) => void) | null): void {
  keeper = keep;
}

/** What a drawing of the app's icon is named after: the kept icon's hash, or its letter tile's. */
function iconHash(entry: CatalogEntry): string | null {
  const m = /([0-9a-f]{64})$/.exec(iconSource(entry.id) ?? "");
  return m ? m[1] : letterHash(entry);
}
/** The start of a drawing's name, or null for one never kept (a flat ground). */
function madeName(kind: ArtKind, entry: CatalogEntry, shot?: string): string | null {
  const ofShot = kind === "veil" || kind === "soft";
  const base = strip(kind) ? shot : ((ofShot ? shot : undefined) ?? iconHash(entry));
  if (!base || (kind === "hero" && shot)) return null;
  return base + "." + kind + versionOf(kind) + sideOf(kind) + (kind === "card" ? "-" : ".");
}
/**
 * Icons and veils lossless: a flat icon's sharp edges ring under JPEG, and a veil has alpha. The
 * hero's icon colour and the soft art are plain grounds, smaller as JPEG.
 */
const formatOf = (kind: ArtKind): string =>
  kind === "hero" || kind === "soft" || strip(kind) ? "jpg" : "png";

/** The store's file of this drawing, if it keeps one (a card's says its Fit). */
function madeFile(kind: ArtKind, entry: CatalogEntry, shot?: string): string | null {
  const name = madeName(kind, entry, shot);
  if (!name) return null;
  for (const file of made) if (file.startsWith(name)) return file;
  return null;
}

/**
 * Sends a new drawing to the store to keep, encoded by the browser off the page's thread (toBlob);
 * once encoded, the page shows it as an image too. A browser without toBlob (Chromium 49 and
 * older) encodes it on the page's thread, once in the picture's life (tens of ms for a card), and
 * shows the canvas meanwhile. A drawing of a picture that cannot be read back is not kept.
 */
function keepDrawn(
  el: HTMLCanvasElement,
  kind: ArtKind,
  key: string,
  name: string | null,
  encoded?: (url: string) => void
): void {
  const encoder = el as unknown as {
    toBlob?: (done: (blob: Blob | null) => void, type: string, quality?: number) => void;
  };
  const type = formatOf(kind) === "png" ? "image/png" : "image/jpeg";
  try {
    if (!encoder.toBlob) {
      if (name)
        setTimeout(() => {
          let data: string;
          try {
            data = atob(el.toDataURL(type, 0.9).split(",")[1]);
          } catch {
            return; // tainted
          }
          const raw = new Uint8Array(data.length);
          for (let i = 0; i < data.length; i += 1) raw[i] = data.charCodeAt(i);
          if (keeper) keeper(name, new Blob([raw], { type: type }));
        }, QUIET_MS);
      return;
    }
    const same = lastVeil?.el === el ? lastVeil : null;
    const take = (blob: Blob, url: string): void => {
      cache[key] = url;
      if (encoded) encoded(url);
      if (keeper && name) keeper(name, blob);
    };
    if (same?.blob && same.url) {
      take(same.blob, same.url);
      return;
    }
    encoder.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        if (same) {
          same.blob = blob;
          same.url = url;
        }
        take(blob, url);
      },
      type,
      0.9
    );
  } catch {
    // tainted: drawn again at the next start
  }
}

/** The last hero read for a veil (a hero and its veil are asked for together). */
let lastHero: { key: string; el: HTMLCanvasElement } | null = null;

/** How each card drew its icon (Fit), for the screen check: a card is never a picture. */
const fitOf: Record<string, string> = {};

/** The art, kept or drawn now (`done` at once, or after the slices a veil takes). */
function kept(kind: ArtKind, src: Source, done: (art: Art) => void, rest?: () => number): void {
  const id = src.entry.id;
  const shot = shotKey(kind, src.shotId);
  const key = keyOf(id, kind, shot);
  const known = artNow(src.entry, kind, src.shotId);
  if (known) {
    done(known);
    return;
  }
  const finish = (drawn: HTMLCanvasElement): void => {
    cache[key] = drawn;
    const name = madeName(kind, src.entry, shot);
    // (a picture that has not loaded draws the icon's art instead, an icon the letter tile: the
    // drawing is not kept under the name of what it does not show)
    const there = (shot ? src.shot : src.icon)?.img ?? (!shot && iconState(id) === "none");
    const file = name && there ? name + (fitOf[key] ?? "") : null;
    keepDrawn(
      drawn,
      kind,
      key,
      file && file + (kind === "card" ? "." : "") + formatOf(kind),
      // a sized icon is shown from now on, once the browser holds it decoded: the box whose
      // background changes to it never shows a frame without its icon
      kind === "icon" && src.icon?.img
        ? (url) => {
            const full = iconSource(id);
            const img = document.createElement("img");
            img.src = url;
            whenDecoded(img, () => {
              if (full) setIconSmall(full, url, true, img);
            });
          }
        : undefined
    );
    done(drawn);
  };
  // the veil is read from the hero as drawn: drawn once for both
  const read = (): HTMLCanvasElement => {
    const k = keyOf(id, "hero", src.shotId);
    if (lastHero?.key !== k) lastHero = { key: k, el: hero(src, SIZE.hero[0], SIZE.hero[1]) };
    return lastHero.el;
  };
  if (kind === "veil") {
    veil(read(), SIZE.veil[0] - PAD, SIZE.veil[1], finish, rest, !src.shot?.img);
  } else if (kind === "hero" && src.shotId) {
    // under a picture the ground only (the picture is its own layer): a few pixels, scaled. Also when
    // the picture did not load: its slot goes then, and no veil hides the ends of the icon's colour
    const ground = canvas(16, 9);
    const g = ctx(ground);
    g.fillStyle = "rgb(" + GROUND.join(",") + ")";
    g.fillRect(0, 0, 16, 9);
    finish(ground);
  } else if (kind === "hero") {
    finish(read());
  } else if (kind === "card") {
    const made = card(src, drawnSize(kind)[0]);
    fitOf[key] = made.fit;
    finish(made.el);
  } else if (kind === "soft") {
    // (the soft one is the hero drawn at its own small size: a sixteenth of the work)
    finish(soften(draw("hero", src, SIZE.soft)));
  } else if (kind === "lit") finish(lit(src, SIZE.lit[0]));
  else finish(draw(kind, src, drawnSize(kind)));
}

interface Job {
  entry: CatalogEntry;
  kind: ArtKind;
  shot?: string;
  done: (art: Art) => void;
}
const queue: Job[] = [];
/** Art drawn ahead (prefetchArt): only once nothing on the screen waits for its own. */
const ahead: Job[] = [];
let running = false;
/**
 * Veils being drawn beside the queue. The veil of the hero on the screen holds back the picture a
 * person waits for: it is drawn as soon as the remote rests as Home does, not after the art in the
 * queue and not after the veils of the apps walked past on the way.
 */
const flying: Job[] = [];

/** Drawing waits while the remote is in use: keys and the motion they start come first. */
// (longer than the longest move a key starts, the 520 ms crossfade: a picture never lands in one)
const QUIET_MS = 600;
/** How long the remote rests before a hero's picture is decoded and its veil drawn: Home's own rest. */
const HERO_REST_MS = 200;
/**
 * How long the remote rests before a picture a key held back is decoded after all: by then Home
 * has told the backdrop of its new hero, if the key moved to one.
 */
const HERO_AGAIN_MS = 2 * HERO_REST_MS;
// (by the time since the page opened: the time of day can be set back)
let lastKey = -Infinity;
/** How far apart the last two keys were (ms): the pace of a walk. */
let keyGap = Infinity;
if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    () => {
      keyGap = performance.now() - lastKey;
      lastKey = performance.now();
      heroAhead();
    },
    true
  );
}

/** How long until the remote has rested long enough for work nobody waits for (0 or less: now). */
export const keysRest = (): number => lastKey + QUIET_MS - performance.now();

/** Home's hero is this job's app and picture now. */
const shown = (j: Job): boolean =>
  wanted?.kind === "hero" && wanted.entry.id === j.entry.id && wanted.shot === j.shot;

/**
 * Draws a hero's veil once the remote rests as Home does. One walked past before that is drawn
 * later, as art drawn ahead is; one walked past while it is drawn goes on only when the remote
 * rests as for all art (`rest` is asked at each slice), and at once again when its hero is back.
 */
function fly(job: Job): void {
  const wait = lastKey + HERO_REST_MS - performance.now();
  if (wait > 0) {
    setTimeout(() => {
      fly(job);
    }, wait);
    return;
  }
  const land = (): void => {
    flying.splice(flying.indexOf(job), 1);
  };
  if (shown(job)) start(job, land, () => (shown(job) ? HERO_REST_MS : QUIET_MS));
  else {
    land();
    ahead.push(job);
    wake();
  }
}

/** Starts the queue when it is not running. */
function wake(): void {
  if (running) return;
  running = true;
  setTimeout(next, 0);
}

/** One picture per task, so a screen full of new art never blocks a frame for long. */
function next(): void {
  const wait = keysRest();
  if (wait > 0) {
    setTimeout(next, wait);
    return;
  }
  // cards first: many, each quick, and each a picture the person looks for; first of all those
  // whose icon is in (the letter tiles wait for them)
  const isCard = (j: Job): boolean => j.kind === "card";
  const inHand = (j: Job): boolean => {
    const url = iconSource(j.entry.id);
    return isCard(j) && !!url && !!images[url + "#s"];
  };
  const found = queue.findIndex(inHand);
  const card = found >= 0 ? found : queue.findIndex(isCard);
  const job = card >= 0 ? queue.splice(card, 1)[0] : (queue.shift() ?? ahead.shift());
  if (!job) {
    running = false;
    return;
  }
  start(job, () => {
    setTimeout(next, 0);
  });
}

/** Loads what `job` draws from and draws it; `then` once its art is given out. */
function start(job: Job, then: () => void, rest?: () => number): void {
  const iconUrl = iconSource(job.entry.id);
  const shotId = shotKey(job.kind, job.shot);
  const shotUrl = shotId ? pictureUrl(shotId) : undefined;
  let icon_: Image_ | null = null;
  let shot: Image_ | null = null;
  let left = 2;
  const ready = (): void => {
    left -= 1;
    if (left > 0) return;
    kept(
      job.kind,
      { entry: job.entry, icon: icon_, shot: shot, shotId: shotId },
      (art) => {
        job.done(art);
        then();
      },
      rest
    );
  };
  // (a screenshot's copy is not drawn from the icon)
  if (iconUrl && !strip(job.kind))
    loadImage(
      iconUrl,
      (loaded) => {
        icon_ = loaded;
        ready();
      },
      ICON_PX
    );
  else ready();
  if (shotUrl)
    loadImage(
      shotUrl,
      (loaded) => {
        shot = loaded;
        // the screens that asked for it fall back to the icon
        if (!loaded.img && shotId && !failed[shotId]) {
          failed[shotId] = true;
          onFailed.forEach((f) => {
            f();
          });
        }
        ready();
      },
      strip(job.kind) ? SIZE[job.kind][0] : SHOT_PX
    );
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

/** The kept picture now, when it is drawn already or the store keeps its file. */
export function artNow(entry: CatalogEntry, kind: ArtKind, shot?: string): Art | null {
  const key = keyOf(entry.id, kind, shotKey(kind, shot));
  const known = cache[key] as Art | undefined;
  if (known) return known;
  const file = madeFile(kind, entry, shotKey(kind, shot));
  if (!file) return null;
  if (kind === "card") fitOf[key] = file.slice(file.lastIndexOf("-") + 1, file.lastIndexOf("."));
  return (cache[key] = pictureUrl(file));
}

/** Calls `done` with the picture: at once when it is kept, else once drawn (in turn). */
export function requestArt(
  entry: CatalogEntry,
  kind: ArtKind,
  shot: string | undefined,
  done: (art: Art) => void,
  later?: boolean
): void {
  // (an app shown as a card shows its icon beside its name on other screens)
  if (kind === "card") sizeIcon(entry);
  const now = artNow(entry, kind, shot);
  if (now) {
    done(now);
    return;
  }
  // the screen's own cards' icons are fetched and decoded (off the page's thread) all at once,
  // while the queue draws one after another; a hero's picture only at its turn, once the remote
  // rests (a walk along the shelf asks for one at every step)
  const iconUrl = iconSource(entry.id);
  if (!later && kind === "card" && iconUrl) loadImage(iconUrl, () => undefined, ICON_PX);
  // asked for again (an icon that came in the meantime): the job already waiting serves both, as
  // the art it draws is the art at its turn
  const same = (j: Job): boolean =>
    j.entry.id === entry.id && j.kind === kind && shotKey(kind, j.shot) === shotKey(kind, shot);
  const waiting = queue.find(same) ?? ahead.find(same) ?? flying.find(same);
  const job = waiting ?? { entry: entry, kind: kind, shot: shot, done: done };
  if (waiting) {
    const before = waiting.done;
    waiting.done = (art) => {
      before(art);
      done(art);
    };
    if (later || !ahead.includes(waiting)) return;
    ahead.splice(ahead.indexOf(waiting), 1);
  }
  // (a veil is asked for by the hero it lies over, as that hero comes to the screen)
  if (kind === "veil" && !later) {
    flying.push(job);
    fly(job);
    return;
  }
  (later ? ahead : queue).push(job);
  wake();
}

/**
 * Makes the sized copy of the app's icon while nothing else is happening, for the screens that
 * show an icon beside a name: until the copy is there they show the whole file.
 */
export function sizeIcon(entry: CatalogEntry): void {
  const url = iconSource(entry.id);
  // (once for each icon: every card asks at every draw)
  if (!url || sizeAsked[url]) return;
  sizeAsked[url] = true;
  requestArt(entry, "icon", undefined, () => undefined, true);
}
const sizeAsked: Record<string, boolean | undefined> = {};

/**
 * Draws pictures a screen will soon need while nothing else is happening (`shotOf`: the picture
 * each app's hero shows, if any).
 */
export function prefetchArt(
  list: CatalogEntry[],
  kinds: ArtKind[],
  shotOf?: (entry: CatalogEntry) => string | undefined
): void {
  list.forEach((entry) => {
    kinds.forEach((kind) => {
      requestArt(entry, kind, shotOf?.(entry), () => undefined, true);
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
      const on = cls + " on" + (sync ? " now" : "");
      const put = (el: HTMLElement): void => {
        if (fit) el.setAttribute("data-fit", fit);
        el.style.width = String(size[0]) + "px";
        el.style.height = String(size[1]) + "px";
        while (box.firstChild) box.removeChild(box.firstChild);
        box.appendChild(el);
      };
      if (typeof art === "string") {
        // an image element, not a box's background: Chromium composites a lone image directly,
        // as the picture it is, so it is never painted into tiles again (decorative: no alt
        // text). It joins the page only once decoded: a frame never waits on its decode (the
        // first Home frame shows before the pictures)
        const img = document.createElement("img");
        img.alt = "";
        img.className = cls;
        img.src = art;
        whenDecoded(img, () => {
          if (!live) return;
          put(img);
          // (a frame without, then the fade in; none for one shown before)
          if (on.endsWith(" now")) img.className = on;
          else
            requestAnimationFrame(() => {
              img.className = on;
            });
        });
      } else {
        const copy = copyOf(art);
        copy.className = on;
        put(copy);
      }
    });
    sync = false;
    return () => {
      live = false;
    };
  }, [props.entry.id, props.kind, props.shot, iconState(props.entry.id)]);
  return <span ref={ref} class="os-art-w" />;
}

/** How many hero pictures stay decoded (about 8 MB each, 1920x1080): going back is instant. */
const HELD = 2;
let held: { url: string; img: HTMLImageElement }[] = [];

/** The hero picture's element: a held one when it is free, else a new one (then held). */
function heroElement(url: string): HTMLImageElement {
  const known = held.find((x) => x.url === url && !x.img.parentNode);
  const img = known ? known.img : document.createElement("img");
  if (!known) {
    img.alt = "";
    // (the same CORS mode as the copy loaded for the veil, so the browser's cache serves it)
    const loaded = (images[url] ?? images[url + "#s"]) as Image_ | undefined;
    if (loaded?.readable) img.crossOrigin = "anonymous";
    img.src = url;
  }
  img.className = "os-art pic";
  held = [{ url: url, img: img }].concat(held.filter((x) => x.img !== img)).slice(0, HELD);
  return img;
}

/**
 * How long after the key that moved to an app its hero's picture starts to decode, at the least:
 * longer than a held key repeats. Keys that come slower than that, yet within HERO_AGAIN_MS of
 * each other, are a walk too: the wait is a fifth over the time between the last two, so a decode
 * never starts while keys keep coming at their pace (on one core it would take the next key's
 * time).
 */
const HERO_AHEAD_MS = 120;
let aheadTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Focus moved to an app with this hero picture (Home says so at the key, before its rest): the
 * picture is decoded during the rest, not after it, and is held by the time the hero asks for it.
 * The next key drops it.
 */
export function heroAhead(shot?: string): void {
  if (aheadTimer !== undefined) clearTimeout(aheadTimer);
  aheadTimer = undefined;
  const wait = keyGap < HERO_AGAIN_MS ? Math.max(HERO_AHEAD_MS, 1.2 * keyGap) : HERO_AHEAD_MS;
  // (a slow walk: the picture is decoded at the rest, as before)
  if (!shot || wait >= HERO_REST_MS) return;
  const url = pictureUrl(shot);
  aheadTimer = setTimeout(() => {
    aheadTimer = undefined;
    if (!held.some((x) => x.url === url)) whenDecoded(heroElement(url), () => undefined);
  }, wait);
}

/** A drawn part of a hero as an element, given to `then` once it can show (an image: once decoded). */
function partElement(
  kind: "hero" | "veil" | "lit",
  art: Art,
  then: (el: HTMLElement) => void
): void {
  const ready = (el: HTMLElement): void => {
    // a veil shows at once, with no fade (over the ground alone it changes nothing)
    el.className =
      "os-art " + (kind === "veil" ? "veil on now" : kind === "hero" ? "bg tint" : "lit");
    el.style.width = String(SIZE[kind][0]) + "px";
    el.style.height = String(SIZE[kind][1]) + "px";
    then(el);
  };
  if (typeof art !== "string") {
    ready(copyOf(art));
    return;
  }
  const img = document.createElement("img");
  img.alt = "";
  img.src = art;
  whenDecoded(img, () => {
    ready(img);
  });
}

/**
 * The hero of an app without a picture: its icon's colour, the veil over it and the icon, all
 * together or nothing. The colour ends in a hard edge that only the veil hides. While the app's
 * icon is on its way there is only the ground: no letter that would become the icon.
 */
function HeroIcon(props: { entry: CatalogEntry }): VNode {
  const ref = useRef<HTMLElement>(null);
  const state = iconState(props.entry.id);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || state === "wait") return undefined;
    let live = true;
    let sync = true;
    const els: HTMLElement[] = [];
    let left = PARTS.length;
    // (kept from before: no fade)
    let now = 0;
    PARTS.forEach((kind, i) => {
      requestArt(props.entry, kind, undefined, (art) => {
        if (sync) now += 1;
        if (!live) return;
        partElement(kind, art, (el) => {
          els[i] = el;
          left -= 1;
          if (left > 0 || !live) return;
          const on = (): void => {
            els.forEach((x) => {
              if (x !== els[1]) x.className += now === PARTS.length ? " on now" : " on";
            });
          };
          if (now === PARTS.length) on();
          els.forEach((x) => {
            box.appendChild(x);
          });
          if (now < PARTS.length) requestAnimationFrame(on);
        });
      });
    });
    sync = false;
    return () => {
      live = false;
      while (box.firstChild) box.removeChild(box.firstChild);
    };
  }, [props.entry.id, state]);
  return <i ref={ref} />;
}
const PARTS: ["hero", "veil", "lit"] = ["hero", "veil", "lit"];

/**
 * The hero's picture under its veil: the catalog's file itself in an image element, shown at about
 * its own size (never copied, scaled down or encoded again). It is decoded once focus rests on its
 * app (Home's HERO_REST_MS; begun ahead of that by heroAhead), off the page's thread where the
 * engine can, while its veil is drawn
 * (a first visit; a kept veil is there from the start), and fades in once both are in: no frame
 * waits on its decode, and it never stands unveiled behind the words. The veil goes in at once,
 * before the picture: over the ground alone it shows nothing. A key before the picture shows drops
 * that decode; it starts again once the remote has rested for HERO_AGAIN_MS, and only in the slot
 * that shows (`on`): after most keys Home has another hero by then, and this picture is not
 * decoded for a slot nobody sees. The last HELD stay decoded and show at once.
 */
function HeroPicture(props: { entry: CatalogEntry; shot: string; on: boolean }): VNode {
  const ref = useRef<HTMLElement>(null);
  const me = useRef({ on: props.on, show: (): void => undefined });
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    let live = true;
    let img: HTMLImageElement | null = null;
    let veil: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // the picture decoded and waiting for its veil
    let waiting: (() => void) | null = null;
    // (each start takes the place of the one before)
    let turn = 0;
    const show = (again?: boolean): void => {
      turn += 1;
      const mine = turn;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      waiting = null;
      if (!live || !me.current.on) return;
      if (img?.parentNode) {
        if (img.className !== "os-art pic") return; // (shown already)
        box.removeChild(img);
      }
      const wait = lastKey + (again ? HERO_AGAIN_MS : HERO_REST_MS) - performance.now();
      if (wait > 0) {
        timer = setTimeout(() => {
          show(again);
        }, wait);
        return;
      }
      const asked = lastKey;
      const pic = heroElement(pictureUrl(props.shot));
      img = pic;
      const land = (): void => {
        waiting = null;
        if (!live || mine !== turn) return;
        // a key came while it decoded or its veil was drawn: not this late (a held picture
        // comes at once then)
        if (lastKey !== asked) show(true);
        else if (!veil) waiting = land;
        else {
          box.insertBefore(pic, box.firstChild);
          // (a frame without, then the fade in)
          requestAnimationFrame(() => {
            if (!live || mine !== turn) return;
            // a key came in that frame
            if (lastKey !== asked) show(true);
            else pic.className = "os-art pic on";
          });
        }
      };
      whenDecoded(pic, land);
    };
    me.current.show = show;
    requestArt(props.entry, "veil", props.shot, (art) => {
      if (!live) return;
      partElement("veil", art, (el) => {
        if (!live) return;
        box.appendChild(el);
        veil = el;
        if (waiting) waiting();
      });
    });
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
      [img, veil].forEach((el) => {
        if (el?.parentNode) el.parentNode.removeChild(el);
      });
    };
  }, [props.entry.id, props.shot]);
  // (after the effect above: the slot shows, or shows again; hidden, what was on its way is dropped)
  useLayoutEffect(() => {
    me.current.on = props.on;
    me.current.show();
  }, [props.on, props.entry.id, props.shot]);
  return <i ref={ref} />;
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

/** The screen lies over a picture (an app page's soft art), not over the ground. */
export const pictureBehind = (): boolean => wanted?.kind === "soft";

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
    let onKey = on;
    // (a picture asked for between the first render and now)
    if ((wanted ? wanted.key : "") !== onKey) onWant(wanted);
    return () => {
      onWant = null;
    };
  }, []);
  return (
    <div class="os-bd" data-layer="1">
      {slots.map((l, i) => (
        <div key={i} class={"os-bd-l" + (l?.key === on ? " on" : "")} data-layer="1">
          {/* (its own elements for each app: none is left of the app the slot had before) */}
          {l && (l.shot || l.kind === "soft") ? (
            <ArtCanvas
              key={l.key}
              entry={l.entry}
              kind={l.kind}
              shot={l.shot}
              class={l.kind === "soft" && !l.shot ? "bg own" : "bg"}
            />
          ) : null}
          {/* over the ground the picture under its veil; without a picture, the icon and its colour */}
          {l?.kind === "hero" && l.shot ? (
            <HeroPicture key={l.key} entry={l.entry} shot={l.shot} on={l.key === on} />
          ) : null}
          {l?.kind === "hero" && !l.shot ? <HeroIcon key={l.key} entry={l.entry} /> : null}
        </div>
      ))}
    </div>
  );
}
