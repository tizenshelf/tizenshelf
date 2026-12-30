// SPDX-License-Identifier: GPL-3.0-only
// The pictures drawn from each app's icon, and the copies of its screenshots.
//
// Each picture is drawn once per app and kind on a canvas and kept; a <ArtCanvas> copies the
// kept canvas into its own once when it mounts. Nothing is drawn per frame.
//
//   card  248x248, a shelf or All apps card: the icon is the card, never a picture (below)
//   tile  400x400, the same as the one large picture beside an app's name (room.tsx)
//   shot  560 wide, a screenshot at the size the app page's strip shows it (560x315, so pixel for
//         pixel): the whole 1920x1080 file is decoded and scaled only once, here, never at each
//         visit to the page
//   lift  the same for the focused one, which the strip shows scaled up (594 wide): 890 wide
//   icon  300x300, the app's icon as it is, for the icons beside names (160 px at most)
// These are the sizes shown at rest. A card is drawn at its focused size (ev.lift.card
// larger) and shown a little smaller, so the lift never enlarges a bitmap; a big picture is drawn
// small through halvings (`fitted`), as one bilinear step from far larger skips pixels.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { letterGradient } from "@tizenshelf/core/dist/letter-tile";
import { addCss } from "./css";
import { iconSource, iconState, letterHash, setIconSmall } from "./kit";
import { nextPart } from "./next-part";
import { pictureUrl, whenDecoded } from "./picture";
import { artColor } from "./entry-info";
import { sha256Hex } from "./hmac";
import {
  blackCorners,
  contrast,
  fieldOf,
  hueOf,
  isBlack,
  isEmpty,
  luminance,
  type Field
} from "./field";
import type { TestEntry } from "./testing-model";
import { ev, FRAME, move } from "./tokens";

export type ArtKind = "card" | "tile" | "shot" | "lift" | "icon";
const SIZE: Record<ArtKind, [number, number]> = {
  card: [ev.card.w, ev.card.h],
  tile: [ev.tile, ev.tile],
  // (as wide as the strip's box, as high as the picture's shape makes it)
  shot: [560, 315],
  // (the focused one is scaled up and lands between pixels: drawn from a copy at its exact size
  // it came out soft, from one half again as large it is as sharp as from the whole file)
  lift: [Math.round(840 * ev.lift.button), Math.round(472 * ev.lift.button)],
  icon: [300, 300]
};

addCss(
  ".os-art-w{display:block}" +
    ".os-art{display:block;background-size:100% 100%;opacity:0;transition:" +
    move("opacity", ev.ms.fade, ev.fadeEase) +
    "}" +
    ".os-art.on{opacity:1}.os-art.now{transition:none}"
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
const images: Record<string, Image_ | undefined> = {};
/**
 * So many pictures stay decoded once all that is drawn from them is drawn (an icon is 1 MB, and
 * Testing has 90): the last ones used, as an app's tile is often asked for soon after its card.
 */
const IMAGES_KEPT = 12;
/** Those there are, the last one used at the end. */
let used: string[] = [];
function use(id: string): void {
  used = used.filter((x) => x !== id).concat(id);
}
/** Lets go of the pictures that nothing waits for. Between two jobs only: a job holds its own. */
function letGo(): void {
  if (used.length <= IMAGES_KEPT) return;
  const wanted: Record<string, boolean> = {};
  queue.concat(ahead).forEach((job) => {
    wanted[sourceOf(job.entry, job.kind, job.shot) ?? ""] = true;
  });
  const free = used.filter((id) => !wanted[id.split("#")[0]]);
  free.slice(0, Math.max(0, free.length - IMAGES_KEPT)).forEach((id) => {
    const img = images[id]?.img;
    images[id] = undefined;
    used = used.filter((x) => x !== id);
    if (img && "close" in img) img.close();
  });
}

/** How wide an icon is decoded: the largest it is drawn at (a tile's, with much room around its drawing). */
const ICON_PX = 512;

/**
 * Loads `url` once (with CORS so its colours can be read, else without); `done` gets the result.
 * A picture to draw from is decoded and scaled off the page's thread at `small` px wide where
 * the browser can (createImageBitmap with a size, Chromium 54 and later): a 1080 px icon drawn as a 278 px
 * card, or a 1920 px screenshot, is then never decoded whole on the page's thread.
 */
function loadImage(url: string, done: (loaded: Image_) => void, small?: number): void {
  const id = url + tagOf(small);
  const known = images[id] ?? images[url];
  if (known) {
    use(images[id] ? id : url);
    done(known);
    return;
  }
  const before = lost[url];
  if (before && performance.now() - before.at < LOST_MS) {
    done(NOTHING);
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

// ---- pictures that did not load ----

// The service can be away for a moment (it starts again after an update). So a picture that did not
// load is not remembered as missing: it is asked for again with the store's next state, and when a
// screen draws it anew.
const NOTHING: Image_ = { img: null, readable: false };
interface Lost {
  /** When it was last tried. */
  at: number;
  small?: number;
  /** It is about to be tried again. */
  trying: boolean;
  /** What waits for it. */
  then: (() => void)[];
}
const lost: Record<string, Lost | undefined> = {};
/** One address is not tried again sooner. */
const LOST_MS = 5000;
let onLost: (() => void)[] = [];
const lostChanged = (): void => {
  onLost.forEach((f) => {
    f();
  });
};

/** The picture at `url` did not load. */
export function lose(url: string, small?: number): void {
  const before = lost[url];
  if (before) {
    before.at = performance.now();
    return;
  }
  lost[url] = { at: performance.now(), small: small, trying: false, then: [] };
  lostChanged();
}
/** Runs `then` once the picture at `url`, which did not load, does. Returns its cancel. */
export function whenFound(url: string, then: () => void): () => void {
  const it = lost[url];
  if (!it) return () => undefined;
  it.then.push(then);
  return () => {
    it.then = it.then.filter((f) => f !== then);
  };
}
function found(url: string): void {
  const it = lost[url];
  if (!it) return;
  lost[url] = undefined;
  it.then.forEach((f) => {
    f();
  });
  lostChanged();
}
/** Tries every lost picture again, each as soon as LOST_MS allows. */
function tryLost(): void {
  Object.keys(lost).forEach((url) => {
    const it = lost[url];
    if (!it || it.trying) return;
    it.trying = true;
    setTimeout(
      () => {
        it.trying = false;
        // (a timer can end a moment early)
        it.at = -Infinity;
        loadImage(url, () => undefined, it.small);
      },
      Math.max(0, it.at + LOST_MS - performance.now())
    );
  });
}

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
          const image = (images[id] = { img: bitmap, readable: true });
          use(id);
          found(url);
          done(image);
        },
        () => {
          loadElement(url, done, small);
        }
      );
    return;
  }
  loadElement(url, done, small);
}

function loadElement(url: string, done: (loaded: Image_) => void, small?: number): void {
  const attempt = (cors: boolean): void => {
    const img = document.createElement("img");
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => {
      const image = (images[url] = { img: img, readable: cors });
      use(url);
      found(url);
      done(image);
    };
    img.onerror = () => {
      if (cors) attempt(false);
      else {
        lose(url, small);
        done(NOTHING);
      }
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
  // (in memory too: the first canvas on the graphics chip holds the page's thread for 60 ms on a TV)
  ctx(copy).drawImage(art, 0, 0);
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
    // (an app that only waits: its two letters, on the colours it has once it is in the store)
    const tile = (entry as Partial<TestEntry>).tile;
    const g = letterGradient(tile?.seed ?? entry.id);
    const fill = c.createLinearGradient(x, y, x + size * 0.6, y + size);
    fill.addColorStop(0, g[0]);
    fill.addColorStop(1, g[1]);
    c.fillStyle = fill;
    c.fillRect(x, y, size, size);
    c.fillStyle = "#fff";
    c.font = tile
      ? "700 " + String(Math.round(size * (200 / 440))) + "px " + ev.family
      : "800 " + String(Math.round(size * 0.5)) + "px " + ev.family;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(tile?.letters ?? entry.name.charAt(0).toUpperCase(), x + size / 2, y + size * 0.54);
  }
  c.restore();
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

/** What an app's picture is read from: its icon as the page has it, or the letter in its place. */
const lookOf = (src: Source): string =>
  src.entry.id + ":" + iconState(src.entry.id) + (src.icon?.img ? "" : ":letter");

/** An app's field, decided once from its icon (or its letter tile) and kept. */
const fields: Record<string, Field> = {};
function fieldFor(src: Source): Field {
  const e = src.entry;
  const fieldKey = lookOf(src);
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
  /** The icon's rim colour near each corner: top left, top right, bottom left, bottom right (none for a logo). */
  corners: number[][];
  /** Its own corners are painted black, not left see-through. */
  black?: boolean;
}
const fits: Record<string, Fit> = {};
function fitFor(src: Source): Fit {
  const key = lookOf(src);
  const known = fits[key] as Fit | undefined;
  if (known) return known;
  // (the field takes a third of a card's drawing, and most icons fill their card without it)
  const flat = (): number[][] => {
    const { rgb } = fieldFor(src);
    return [rgb, rgb, rgb, rgb];
  };
  const img = src.icon?.img ?? null;
  // the letter tile fills its square; a picture that cannot be read is drawn whole over its field
  if (!img) return (fits[key] = { kind: "square", corners: flat() });
  let p: Uint8ClampedArray | null = null;
  if (src.icon?.readable)
    try {
      const c = ctx(canvas(SAMPLE, SAMPLE));
      c.drawImage(sampleOf(src.icon as Image_ & { img: Pic }), 0, 0, SAMPLE, SAMPLE);
      p = c.getImageData(0, 0, SAMPLE, SAMPLE).data;
    } catch {
      p = null;
    }
  if (!p) return (fits[key] = { kind: "rounded", corners: flat() });
  const n = SAMPLE;
  const px = p;
  const black = blackCorners(px, n);
  // a corner of its own reaches at most this far along each edge
  const q = Math.round(n * 0.3);
  const inCorner = (x: number, y: number): boolean =>
    (x < q || x >= n - q) && (y < q || y >= n - q);
  const alpha = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= n || y >= n || (black && inCorner(x, y) && isBlack(px, y * n + x))
      ? 0
      : px[(y * n + x) * 4 + 3];
  for (let y = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1)
      if (!inCorner(x, y) && alpha(x, y) < 250) return (fits[key] = { kind: "logo", corners: [] });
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
    return count ? sum.map((v) => v / count) : flat()[k];
  });
  const square = [alpha(0, 0), alpha(n - 1, 0), alpha(0, n - 1), alpha(n - 1, n - 1)].every(
    (v) => v >= 250
  );
  return (fits[key] = { kind: square ? "square" : "rounded", corners: corners, black: black });
}

/**
 * A thin line just inside the card's edge, as light as the darkest side of the card's rim needs
 * to stand out from the ground by EDGE_RATIO (a dark icon would melt into it), and a faint one
 * where the rim already does. (`faint`: nobody picks the large tile, and a light stands behind it)
 */
function rim(c: CanvasRenderingContext2D, s: number, faint: boolean): void {
  const r = (ev.radius.card * s) / ev.card.w;
  let a = 0.1;
  const ground = luminance(GROUND);
  const m = Math.round(r);
  // (the four edges alone are read: the whole card was a third of its drawing's time)
  const edges = faint
    ? []
    : [
        [m, 0, s - 2 * m, 3],
        [m, s - 3, s - 2 * m, 3],
        [0, m, 3, s - 2 * m],
        [s - 3, m, 3, s - 2 * m]
      ].map((at) => pixelsOf(c, at[0], at[1], at[2], at[3]));
  if (!faint && edges.every((d) => d !== null)) {
    for (const d of edges) {
      const p = d.data;
      const side = [0, 0, 0];
      for (let i = 0; i < p.length; i += 4)
        for (let k = 0; k < 3; k += 1) side[k] += (4 * p[i + k]) / p.length;
      while (a < 1) {
        const lit = luminance(side.map((v) => a * 255 + (1 - a) * v));
        if (contrast(lit, ground) >= EDGE_RATIO) break;
        a += 0.02;
      }
    }
  } else if (!faint) a = 0.34;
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
function pixelsOf(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  hh: number
): ImageData | null {
  try {
    return c.getImageData(x, y, w, hh);
  } catch {
    return null;
  }
}

/**
 * An app that waits, whose picture does not fill a square: on a plate of the picture's own colour.
 * A wide one with nothing see-through is its first screenshot (the list has no icon of it), with the
 * corners of a screen. False, and nothing drawn, for a screenshot with nothing in it.
 */
function onPlate(c: CanvasRenderingContext2D, img: Pic, s: number, src: Source): boolean {
  const small = ctx(canvas(SAMPLE, SAMPLE));
  small.drawImage(img, 0, 0, SAMPLE, SAMPLE);
  const px = pixelsOf(small, 0, 0, SAMPLE, SAMPLE);
  const ratio = img.height / img.width;
  const wide = ratio < 1 / 1.2;
  const screen = wide && !!px && px.data[3] > 200 && px.data[px.data.length - 1] > 200;
  if (screen && isEmpty(px.data)) return false;
  const hue = px ? hueOf(px.data) : artColor(src.entry).split(",").map(Number);
  const rgb = hue ?? [90, 110, 130];
  const most = Math.max(rgb[0], rgb[1], rgb[2], 1);
  const shade = (k: number): string =>
    "rgb(" + rgb.map((v) => Math.round((v * k * 255) / most)).join(",") + ")";
  const seed = (src.entry as TestEntry).tile.seed;
  const ends =
    screen && !hue
      ? letterGradient(seed)
      : [shade(screen ? 0.62 : 0.36), shade(screen ? 0.3 : 0.2)];
  const fill = c.createLinearGradient(0, 0, s * 0.45, s);
  fill.addColorStop(0, ends[0]);
  fill.addColorStop(1, ends[1]);
  c.fillStyle = fill;
  c.fillRect(0, 0, s, s);
  const w = Math.round((s * (screen ? 368 : wide ? 380 : 320)) / 440);
  const hh = Math.round(w * ratio);
  const x = Math.round((s - w) / 2);
  const y = Math.round((s - hh) / 2);
  c.save();
  if (screen) {
    rounded(c, x, y, w, hh, (s * 14) / 440);
    c.save();
    c.shadowColor = "rgba(0,0,0,.35)";
    c.shadowBlur = (s * 30) / 440;
    c.shadowOffsetY = (s * 16) / 440;
    c.fillStyle = "#000";
    c.fill();
    c.restore();
    c.clip();
  }
  c.drawImage(fitted(img, w, hh), x, y, w, hh);
  c.restore();
  return true;
}

/** The colours of `four` over what is darker than they are, in the card's corners alone. */
function overBlack(c: CanvasRenderingContext2D, four: HTMLCanvasElement, s: number): void {
  const q = s * 0.15;
  c.save();
  c.beginPath();
  [0, s - q].forEach((x) => {
    [0, s - q].forEach((y) => {
      c.rect(x, y, q, q);
    });
  });
  c.clip();
  c.globalCompositeOperation = "lighten";
  c.drawImage(four, 0, 0, s, s);
  c.restore();
}

/** A card, `s` pixels square: the icon as the card (see Fit), with its rim. */
function card(src: Source, s: number, faint = false): { el: HTMLCanvasElement; fit: Fit["kind"] } {
  const out = canvas(s, s);
  const c = ctx(out);
  const fit = fitFor(src);
  const img = src.icon?.img ?? null;
  if (img && "tile" in src.entry && (fit.kind !== "square" || img.width > img.height * 1.2)) {
    if (!onPlate(c, img, s, src)) icon(c, null, src.entry, 0, 0, s, 0);
  } else if (fit.kind === "logo") {
    const fld = fieldFor(src);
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
    if (fit.black) overBlack(c, four, s);
  }
  rim(c, s, faint);
  return { el: out, fit: fit.kind };
}

// ---- the dither ----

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
export const dither = (x: number, y: number): number => blue[((y & 31) << 5) | (x & 31)];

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

/** A screenshot's copy or an icon's, whole, as the browser scaled it while decoding. */
function plain(kind: "shot" | "lift" | "icon", src: Source): HTMLCanvasElement {
  const w = SIZE[kind][0];
  const pic = (kind === "icon" ? src.icon : src.shot)?.img;
  if (!pic) return canvas(w, SIZE[kind][1]);
  const out = canvas(w, kind === "icon" ? w : Math.round((w * pic.height) / pic.width));
  ctx(out).drawImage(fitted(pic, w, out.height), 0, 0, w, out.height);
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
// once it is kept, or once it is known to be missing)
const keyOf = (id: string, kind: ArtKind, shot?: string): string =>
  id + ":" + kind + (shot ? ":" + shot : "") + ":" + iconState(id);
/** A strip's copy shows a picture; icons and cards never do. */
const shotKey = (kind: ArtKind, shot?: string): string | undefined =>
  strip(kind) ? shot : undefined;

/**
 * What the page draws once from a kept picture is kept by the store too, beside the picture, and a
 * later start shows that file instead of drawing again (no pixel is read). A drawing's name: the
 * picture's hash, what it is (with the art's version: a change to how one is drawn changes ART),
 * its format. A card's name also says how its icon
 * fills it (Fit). The store lists the ones it keeps in its state (setMade).
 */
const ART = "1";
/** (a card's own: what it shows changed, and the rest is not drawn again for it) */
const versionOf = (kind: ArtKind): string => (kind === "card" ? "3" : ART);
let made: string[] = [];
let keeper: ((name: string, data: Blob) => void) | null = null;
/** The drawings the store keeps (its state's `made`). */
export function setMade(names: string[] | undefined): void {
  made = names ?? [];
  tryLost();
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
/** The start of a drawing's name, or null for one that is never kept. */
export function madeName(kind: ArtKind, entry: CatalogEntry, shot?: string): string | null {
  // (the tile of an app that only waits is not kept: tomorrow it can be another one)
  if ("tile" in entry) return null;
  const base = strip(kind) ? shot : iconHash(entry);
  if (!base) return null;
  return base + "." + kind + versionOf(kind) + (kind === "card" ? "-" : ".");
}
/** Icons lossless: a flat icon's sharp edges ring under JPEG. */
const formatOf = (kind: ArtKind): string => (strip(kind) ? "jpg" : "png");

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
    const take = (blob: Blob, url: string): void => {
      cache[key] = url;
      if (encoded) encoded(url);
      if (keeper && name) keeper(name, blob);
    };
    encoder.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        take(blob, url);
      },
      type,
      0.9
    );
  } catch {
    // tainted: drawn again at the next start
  }
}

/**
 * Has the store keep the letters of an app in Testing that has no icon: they are its icon in the
 * TV's own list (service/icons.ts letterOf). Its other drawings are not kept (madeName).
 */
export function keepLetters(entry: TestEntry): void {
  const { seed, letters } = entry.tile;
  const name = sha256Hex(seed + "\n" + letters) + ".tile" + ART + ".png";
  if (made.includes(name) || cache[name]) return;
  cache[name] = card({ entry: entry, icon: null, shot: null }, SIZE.tile[0], true).el;
  keepDrawn(cache[name], "tile", name, name);
}

/** How each card drew its icon (Fit), for the screen check: a card is never a picture. */
const fitOf: Record<string, string> = {};

/** Where the picture that a drawing shows is served; undefined for an app without an icon. */
export const sourceOf = (entry: CatalogEntry, kind: ArtKind, shot?: string): string | undefined =>
  strip(kind) ? shot && pictureUrl(shot) : iconSource(entry.id);

/**
 * The art, kept or drawn now. What is drawn in place of a picture that did not load (a letter, an
 * empty strip) is given out and not kept: artNow does not know it, and whenFound says when to ask again.
 */
function kept(kind: ArtKind, src: Source, done: (art: Art) => void): void {
  const id = src.entry.id;
  const shot = shotKey(kind, src.shotId);
  const key = keyOf(id, kind, shot);
  const known = artNow(src.entry, kind, src.shotId);
  if (known) {
    done(known);
    return;
  }
  const finish = (drawn: HTMLCanvasElement): void => {
    if (sourceOf(src.entry, kind, shot) && !(strip(kind) ? src.shot : src.icon)?.img) {
      if (kind === "icon") sizeAsked[iconSource(id) ?? ""] = undefined;
      done(drawn);
      return;
    }
    cache[key] = drawn;
    const name = madeName(kind, src.entry, shot);
    const file = name ? name + (fitOf[key] ?? "") : null;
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
  if (kind === "card") {
    const made = card(src, drawnSize(kind)[0]);
    fitOf[key] = made.fit;
    finish(made.el);
  } else if (kind === "tile") finish(card(src, SIZE.tile[0], true).el);
  else finish(plain(kind, src));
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
let held = false;
/** While Home arrives nothing is drawn ahead. */
export function holdAhead(hold: boolean): void {
  held = hold;
  if (!hold && ahead.length > 0) wake();
}
let running = false;
/** Drawing waits while the remote is in use: keys and the motion they start come first. */
// (longer than the longest move a key starts: a picture never lands in one)
const QUIET_MS = 600;
// (by the time since the page opened: the time of day can be set back)
let lastKey = -Infinity;
/** How long the last key came after the one before it. */
let keyGap = Infinity;
if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    () => {
      keyGap = performance.now() - lastKey;
      lastKey = performance.now();
    },
    true
  );
}

/** How long until the remote has rested long enough for work nobody waits for (0 or less: now). */
export const keysRest = (): number => lastKey + QUIET_MS - performance.now();

/** Keys follow each other faster than a person reads: held down, or pressed again at once. */
export const keysFast = (): boolean => keyGap < ev.ms.rest;

/**
 * Runs `show` for the item a key moved the focus to: in the frame after the focus, or, while keys
 * follow each other fast, once they stop. Returns its cancel.
 */
export function afterMove(show: () => void): () => void {
  if (!keysFast()) return nextPart(show);
  const timer = setTimeout(show, ev.ms.rest);
  return () => {
    clearTimeout(timer);
  };
}

/** Runs `then` once the remote rests; the function returned calls it off. */
export function atRest(then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const look = (): void => {
    const wait = keysRest();
    if (wait > 0) timer = setTimeout(look, wait);
    else then();
  };
  timer = setTimeout(look, 0);
  return () => {
    clearTimeout(timer);
  };
}

let drawnAll: (() => void)[] = [];
/** Runs `then` once no picture waits to be drawn and the remote rests; the function returned calls it off. */
export function afterArt(then: () => void): () => void {
  let stop: (() => void) | undefined;
  const rest = (): void => {
    stop = atRest(then);
  };
  if (running) drawnAll.push(rest);
  else rest();
  return () => {
    drawnAll = drawnAll.filter((f) => f !== rest);
    if (stop) stop();
  };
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
  const asked = card >= 0 ? queue.splice(card, 1)[0] : queue.shift();
  const job = asked ?? (held ? undefined : ahead.shift());
  if (!job) {
    running = false;
    const then = drawnAll;
    drawnAll = [];
    then.forEach((f) => {
      f();
    });
    return;
  }
  // (one drawn ahead leaves the frame after it to what the screen does)
  start(job, () => {
    letGo();
    if (asked) setTimeout(next, 0);
    else nextPart(next);
  });
}

/** Loads what `job` draws from and draws it; `then` once its art is given out. */
function start(job: Job, then: () => void): void {
  const iconUrl = iconSource(job.entry.id);
  const shotId = shotKey(job.kind, job.shot);
  const shotUrl = shotId ? pictureUrl(shotId) : undefined;
  let icon_: Image_ | null = null;
  let shot: Image_ | null = null;
  let left = 2;
  const ready = (): void => {
    left -= 1;
    if (left > 0) return;
    kept(job.kind, { entry: job.entry, icon: icon_, shot: shot, shotId: shotId }, (art) => {
      job.done(art);
      then();
    });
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
        ready();
      },
      SIZE[job.kind][0]
    );
  else ready();
}

/** `sha` names a picture to show: one there is and that is not lost. */
export function pictureOk(sha: string | undefined): sha is string {
  return sha !== undefined && !lost[pictureUrl(sha)];
}

/** A screen that uses it draws again when a picture does not load, and when it does after all. */
export function useFailedPictures(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const changed = (): void => {
      setN((x) => x + 1);
    };
    onLost.push(changed);
    tryLost();
    return () => {
      onLost = onLost.filter((f) => f !== changed);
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
  // (one that waits does not: its picture can be a screenshot)
  if (kind === "card" && !("tile" in entry)) sizeIcon(entry);
  const now = artNow(entry, kind, shot);
  if (now) {
    done(now);
    return;
  }
  // the screen's own cards' icons are fetched and decoded (off the page's thread) all at once,
  // while the queue draws one after another
  const iconUrl = iconSource(entry.id);
  if (!later && kind === "card" && iconUrl) loadImage(iconUrl, () => undefined, ICON_PX);
  // asked for again (an icon that came in the meantime): the job already waiting serves both, as
  // the art it draws is the art at its turn
  const same = (j: Job): boolean =>
    j.entry.id === entry.id && j.kind === kind && shotKey(kind, j.shot) === shotKey(kind, shot);
  const waiting = queue.find(same) ?? ahead.find(same);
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

/** Draws pictures a screen will soon need while nothing else is happening. */
export function prefetchArt(list: CatalogEntry[], kind: ArtKind): void {
  list.forEach((entry) => {
    requestArt(entry, kind, undefined, () => undefined, true);
  });
}

/**
 * The kept picture as a box's background (a canvas copy when it cannot be encoded); it fades in once it is
 * drawn and decoded, and shows at once when it already was. Preact only owns the empty wrapper.
 * `place`: what stands there until the picture covers it.
 */
export function ArtCanvas(props: {
  entry: CatalogEntry;
  kind: ArtKind;
  shot?: string;
  class?: string;
  place?: { current: HTMLElement | null };
}): VNode {
  const ref = useRef<HTMLSpanElement>(null);
  const size = SIZE[props.kind];
  const cls = "os-art" + (props.class ? " " + props.class : "");
  useLayoutEffect(() => {
    let live = true;
    let sync = true;
    let stop = (): void => undefined;
    const box = ref.current as HTMLElement;
    const show = (art: Art): void => {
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
      const covered = (): void => {
        if (props.place?.current) props.place.current.style.display = "none";
      };
      if (typeof art === "string") {
        // an image element, not a box's background: Chromium composites a lone image directly,
        // as the picture it is, so it is never painted into tiles again (decorative: no alt
        // text). It joins the page only once decoded: a frame never waits on its decode (the
        // first Home frame shows before the pictures)
        const img = document.createElement("img");
        img.alt = "";
        img.className = cls;
        img.onerror = () => {
          if (!live) return;
          lose(art);
          stop = whenFound(art, ask);
        };
        img.src = art;
        whenDecoded(img, () => {
          if (!live) return;
          put(img);
          // (a frame without, then the fade in; none for one shown before)
          if (on.endsWith(" now")) {
            img.className = on;
            covered();
          } else {
            img.addEventListener("transitionend", covered);
            requestAnimationFrame(() => {
              img.className = on;
            });
          }
        });
      } else {
        const copy = copyOf(art);
        copy.className = on;
        put(copy);
        covered();
        const source = sourceOf(props.entry, props.kind, props.shot);
        if (source && !artNow(props.entry, props.kind, props.shot)) stop = whenFound(source, ask);
      }
    };
    const ask = (): void => {
      requestArt(props.entry, props.kind, props.shot, show);
    };
    if (props.place?.current && iconState(props.entry.id) === "wait")
      // on its way: a quiet plate on the field, there at once (a drawing of it would wait for the
      // remote to rest, and hold up the cards whose icon is there)
      props.place.current.style.background =
        "linear-gradient(" + ev.plate + "," + ev.plate + "),rgb(" + artColor(props.entry) + ")";
    else ask();
    sync = false;
    return () => {
      live = false;
      stop();
    };
  }, [props.entry.id, props.kind, props.shot, iconState(props.entry.id)]);
  return <span ref={ref} class="os-art-w" />;
}
