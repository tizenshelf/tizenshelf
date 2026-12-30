// SPDX-License-Identifier: GPL-3.0-only
// The room behind the screens: one large picture that stands in the same place on the start screen,
// on Home, on an app's page and in Search, and the light in its colour from past the top corner. A
// screen says what stands there (setRoom); no screen draws its own, so going from one to another
// moves nothing.
//
// Every layer is here from the first frame and stays: two places for the picture (the upper one
// fades over the lower), the cover over it that a download pushes up, and the light. A change only
// sets opacity and transform on them, so a key makes and drops no layer. The light is one
// see-through picture: the old colour leaves, then the new one comes, never two at a time.

import { h, render, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import {
  artNow,
  copyOf,
  dither,
  keysRest,
  lose,
  madeName,
  requestArt,
  sourceOf,
  whenFound
} from "./art";
import { IVORY } from "./bag";
import { addCss } from "./css";
import { artColor } from "./entry-info";
import { lightOf } from "./field";
import { isRtl } from "./i18n";
import { At, iconState } from "./kit";
import { Mark } from "./mark";
import { whenDecoded } from "./picture";
import { keepQr, Qr } from "./search-qr";
import { ev, TOP } from "./tokens";

/** An app's tile, the store's mark filling it ("mark") or small on it ("store"). */
export type Picture = CatalogEntry | "mark" | "store";

export interface RoomState {
  /** Null: the screen has no picture (a list, a scene of its own). */
  picture: Picture | null;
  /** How strong the light is, 0 to 1. */
  light?: number;
  /** The app is not there yet: its picture is dark but for this share of it, from the bottom. */
  cover?: number | null;
  /** How long the light and the cover take to get there; a share moves evenly. */
  ms?: number;
  /** The picture itself is dimmed: nothing could be loaded. */
  dim?: boolean;
  /** The text of a code for a phone, which stands in the picture's place; the light stays. */
  code?: string;
  /** Something else stands in the place for a while (phone-in.tsx): it fades out, then in again. */
  out?: boolean;
  /** Out of sight at once (the page has moved up); the same picture comes back after `back` ms. */
  away?: boolean;
  back?: number;
}

/**
 * The form of the light: "corner" is the wash from the top corner; "panel" the flat field behind
 * the picture, a quarter of the pixels, for a TV whose chip cannot blend the first in time.
 */
const FORM = "corner" as "corner" | "panel";

/**
 * Where it lies on the frame (`x`, `y`), the pixels it is drawn at and how far the compositor
 * scales them. The corner's box ends where the light changes no pixel by a level any more.
 */
const LIGHT =
  FORM === "corner"
    ? { x: 584, y: 0, w: 334, h: 239, k: 4 }
    : { x: 1064, y: 132, w: 372, h: 224, k: 2 };

const MS = { tile: 160, out: 120, light: 240, cover: 240, uncover: 260, back: 200, late: 120 };
/** The mark's light on the start screen: a dim sand. */
const MARK = [205, 180, 140];

addCss(
  ".room-l,.room-s,.room-c{position:absolute;opacity:0;will-change:opacity}" +
    ".room-l{left:" +
    String(LIGHT.x) +
    "px;top:" +
    String(LIGHT.y) +
    "px;transform-origin:0 0;transform:scale(" +
    String(LIGHT.k) +
    ")}" +
    "html[dir=rtl] .room-l{transform-origin:100% 0}" +
    // white words on the plain ground alone
    "html.os-hc .room-l{visibility:hidden}" +
    ".room-s{left:0;top:0;width:400px;height:400px;overflow:hidden;border-radius:35px;background:#1c1b1a;box-shadow:0 30px 50px rgba(0,0,0,.5)}" +
    ".room-s img,.room-s canvas{display:block;width:400px;height:400px}" +
    ".room-late{animation:os-ld-in 200ms ease-out both}" +
    // nothing typed in Search: the mark small, so the row's pictures stay the colour of the screen
    ".room-s.store{display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 0 2px " +
    ev.hair +
    ",0 30px 50px rgba(0,0,0,.5)}" +
    ".room-s.code{background:" +
    ev.text +
    "}" +
    // (the mark's ivory to the tile's corners, which are less round than its own)
    ".room-s.mark{background:" +
    IVORY +
    "}" +
    // the cover: a box that slides up while the dark in it slides down as much. The chip cuts a plain
    // rectangle; the corners are the dark's own
    ".room-c,.room-c>i,.room-c b{left:0;top:0;width:400px;height:400px}" +
    ".room-c>i,.room-c b{position:absolute;will-change:transform}" +
    ".room-c>i{overflow:hidden}" +
    ".room-c b{border-radius:35px;background:rgba(13,12,11,.8)}" +
    // the edge of what has arrived
    ".room-c em{position:absolute;left:0;right:0;bottom:0;height:3px;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.55) 14%,rgba(255,255,255,.55) 86%,rgba(255,255,255,0))}"
);

const smooth = (t: number): number => {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
};

type Context = CanvasRenderingContext2D;
const contextOf = (el: HTMLCanvasElement): Context =>
  (
    el as unknown as { getContext(id: "2d", how?: CanvasRenderingContext2DSettings): Context }
  ).getContext("2d", { willReadFrequently: true });

/**
 * The corner's light by the square of the way out from its middle (0 to 1). In 1024 steps
 * it is within a quarter of a level, less than the dither adds.
 */
const FALL = 1024;
const fall: number[] = [];
/** How far a point of the frame is from that middle, along each side, squared. */
const farX = (x: number): number => ((x - 2040) / 1520) * ((x - 2040) / 1520);
const farY = (y: number): number => ((y + 120) / 1120) * ((y + 120) / 1120);
/** The panel's at a pixel of its own: even, its corners round. */
const flat = (i: number, j: number): number => {
  const r = 30 / LIGHT.k;
  const past = (at: number, size: number): number =>
    Math.max(0, r - at - 0.5, at + 0.5 - (size - r));
  const dx = past(i, LIGHT.w);
  const dy = past(j, LIGHT.h);
  return 0.36 * Math.max(0, Math.min(1, r + 0.5 - Math.sqrt(dx * dx + dy * dy)));
};

/** Colours along the first frame's gradient: between two of them it is a tenth of a level off. */
const STOPS = 32;
/**
 * The light as the engine draws it, for the first frame: at once, but in whole levels. `shape`
 * takes its place without a change that shows.
 */
function sketch(el: HTMLCanvasElement): void {
  const { x, y, w, h: hh, k } = LIGHT;
  const c = contextOf(el);
  c.globalCompositeOperation = "copy";
  if (FORM === "panel") {
    c.fillStyle = "rgba(0,0,0,.36)";
    c.fillRect(0, 0, w, hh);
    return;
  }
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (let n = 0; n <= STOPS; n += 1)
    g.addColorStop(n / STOPS, "rgba(0,0,0," + (0.58 * smooth(1 - n / STOPS)).toFixed(4) + ")");
  c.fillStyle = g;
  c.save();
  if (isRtl()) c.transform(-1, 0, 0, 1, w, 0);
  // the ellipse of farX and farY as a circle of 1
  c.transform(1520 / k, 0, 0, 1120 / k, (2040 - x) / k, (-120 - y) / k);
  c.fillRect(-2, -2, 4, 4);
  c.restore();
}

/** Rows of the light worked out in one task: all of it takes four frames' time on a TV. */
const ROWS = 40;
/**
 * The light without a colour: how strong it is at each pixel, dithered so that it shows no steps.
 * It is made while the store starts, a few rows at a time, so that no frame and no answer of the
 * service waits for it; `then` once it is there. Returns its cancel, which holds none of the pixels.
 */
function shape(el: HTMLCanvasElement, then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const next = (task: () => void): void => {
    timer = setTimeout(task, 0);
  };
  next(() => {
    if (fall.length === 0)
      for (let n = 0; n <= FALL; n += 1)
        fall.push(255 * 0.58 * smooth(1 - Math.sqrt((n + 0.5) / FALL)));
    shapeRows(el, next, then);
  });
  return () => {
    clearTimeout(timer);
  };
}
function shapeRows(
  el: HTMLCanvasElement,
  next: (task: () => void) => void,
  then: () => void
): void {
  const { x, y, w, h: hh, k } = LIGHT;
  const c = contextOf(el);
  const data = c.createImageData(w, hh);
  const px = data.data;
  const across: number[] = [];
  for (let i = 0; i < w; i += 1) across.push(farX(x + (i + 0.5) * k) * FALL);
  const step = isRtl() ? -4 : 4;
  const rows = (from: number): void => {
    const to = Math.min(hh, from + ROWS);
    for (let j = from; j < to; j += 1) {
      const down = farY(y + (j + 0.5) * k) * FALL;
      // from its end in the corner outwards, as far as there is light
      let at = (j * w + (step > 0 ? w - 1 : 0)) * 4 + 3;
      for (let i = w - 1; i >= 0; i -= 1) {
        const far = down + across[i];
        if (FORM === "corner" && far >= FALL) break;
        const a = FORM === "corner" ? fall[Math.floor(far)] : 255 * flat(i, j);
        px[at] = a > 0 ? Math.max(0, a + dither(i, j)) : 0;
        at -= step;
      }
    }
    next(() => {
      if (to < hh) {
        rows(to);
        return;
      }
      c.putImageData(data, 0, 0);
      then();
    });
  };
  rows(0);
}

/** Gives the light its colour; its shape stays. */
function tint(el: HTMLCanvasElement, rgb: number[]): void {
  const c = contextOf(el);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = "rgb(" + rgb.join(",") + ")";
  c.fillRect(0, 0, LIGHT.w, LIGHT.h);
}

const lessMotion = (): boolean =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const keyOf = (p: Picture): string => (typeof p === "string" ? p : p.id + ":" + iconState(p.id));

/** The colour of each picture's light, read once from the tile as drawn. */
const colours: Record<string, number[] | undefined> = {};
/** Those read from the letter that stands in for an icon that did not load. */
const guessed: Record<string, boolean> = {};
/** Learns the colour of an app's tile (`own`: it shows its icon). True when it is a new one. */
function learnColour(p: CatalogEntry, el: HTMLImageElement | HTMLCanvasElement, own: boolean) {
  const key = keyOf(p);
  if (colours[key] && !(own && guessed[key])) return false;
  colours[key] = colourOf(p, el, own);
  guessed[key] = !own;
  return true;
}
/**
 * localStorage: the same by the name of the tile's drawing (madeName), newest first (JSON), so the
 * next start reads no pixels. The name goes with `lightOf`: another way to choose a colour, another name.
 */
const KEPT = "tizenshelf.lights-2";
const KEPT_MAX = 40;
type Kept = [name: string, rgb: number[]][];
function keptColours(): Kept {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "[]") as Kept;
  } catch {
    return [];
  }
}
function colourOf(
  p: CatalogEntry,
  el: HTMLImageElement | HTMLCanvasElement,
  own: boolean
): number[] {
  const name = madeName("tile", p);
  const kept = name ? keptColours() : [];
  const known = kept.find((k) => k[0] === name);
  if (known) return known[1];
  const n = 48;
  const fallback = artColor(p).split(",").map(Number);
  try {
    const small = document.createElement("canvas");
    small.width = small.height = n;
    const c = contextOf(small);
    c.drawImage(el, 0, 0, n, n);
    const rgb = lightOf(c.getImageData(0, 0, n, n).data, n, fallback);
    if (name && own) keepColour([[name, rgb] as Kept[0]].concat(kept).slice(0, KEPT_MAX));
    return rgb;
  } catch {
    // served without CORS: it cannot be read
    return fallback;
  }
}
function keepColour(kept: Kept): void {
  try {
    localStorage.setItem(KEPT, JSON.stringify(kept));
  } catch {
    // no storage (a full disk): the next start reads it again
  }
}

/** The tiles shown last stay decoded: going back to one is instant. */
const HELD = 8;
let held: { url: string; img: HTMLImageElement }[] = [];

/**
 * An app's tile as an element that can show now, given to `then` (`own`: with its icon, not the
 * letter for one that did not load). `found` runs when a picture that did not load does.
 */
function tileOf(
  p: CatalogEntry,
  then: (el: HTMLImageElement | HTMLCanvasElement, own: boolean) => void,
  found: () => void = () => undefined
): void {
  requestArt(p, "tile", undefined, (art) => {
    if (typeof art !== "string") {
      const source = sourceOf(p, "tile");
      const own = !source || artNow(p, "tile") !== null;
      then(copyOf(art), own);
      if (source && !own) whenFound(source, found);
      return;
    }
    const known = held.find((x) => x.url === art && !x.img.parentNode);
    const img = known ? known.img : document.createElement("img");
    held = [{ url: art, img: img }].concat(held.filter((x) => x.img !== img)).slice(0, HELD);
    if (known) {
      then(img, true);
      return;
    }
    img.alt = "";
    img.crossOrigin = "anonymous";
    img.onerror = () => {
      held = held.filter((x) => x.img !== img);
      lose(art);
      whenFound(art, found);
    };
    img.src = art;
    whenDecoded(img, () => {
      then(img, true);
    });
  });
}

/** Has the tile of an app that may come next decoded by then (the focus is on its card). */
export function warmTile(p: CatalogEntry): void {
  tileOf(p, (el, own) => {
    learnColour(p, el, own);
  });
}

/** A phone's code as an element that can show now, given to `then`. */
function codeOf(text: string, then: (el: HTMLElement) => void): void {
  keepQr(text, () => {
    const el = document.createElement("div");
    render(<Qr text={text} size={ev.tile} />, el);
    then(el);
  });
}
/** What stands in the picture's place. */
const placeOf = (s: RoomState): string =>
  s.picture === null ? "" : s.code === undefined ? keyOf(s.picture) : "code:" + s.code;

/** The place was empty for a while, and another picture comes into it. */
const replaced = (was: RoomState, next: RoomState): boolean =>
  was.out === true && !next.out && placeOf(was) !== placeOf(next);

/** A page that glides back up: the picture comes once the tiles are off its place. */
const waits = (was: RoomState, next: RoomState): number =>
  was.away || (was.picture !== null && placeOf(was) === placeOf(next)) ? (next.back ?? 0) : 0;

/** Between two of `warmTiles`: the page's other work, and any key, gets its turn. */
const WARM_GAP_MS = 100;
/**
 * The same for apps a key can come to, one at a time while the remote rests: reading a tile's
 * colour takes the page's thread for more than a frame, which a key's own move must not share.
 * Returns its cancel.
 */
export function warmTiles(list: CatalogEntry[]): () => void {
  let left = list;
  const step = (): void => {
    const wait = keysRest();
    if (wait <= 0) {
      warmTile(left[0]);
      left = left.slice(1);
    }
    if (left.length > 0) timer = setTimeout(step, wait > 0 ? wait : WARM_GAP_MS);
  };
  let timer = left.length > 0 ? setTimeout(step, WARM_GAP_MS) : undefined;
  return () => {
    clearTimeout(timer);
  };
}

interface Layers {
  light: HTMLCanvasElement;
  slots: HTMLElement[];
  cover: HTMLElement;
}

let want: RoomState = { picture: null };
let paint: ((s: RoomState) => void) | null = null;
/** What the room shows from now on. */
export function setRoom(next: RoomState): void {
  want = next;
  show();
}
/**
 * Whether the picture stays out of sight: the page is scrolled down, or it came back up to another
 * app (`out`), whose picture is the next to show.
 */
export function useAway(down: boolean, out: boolean): boolean {
  const away = useRef(false);
  away.current = down || (away.current && out);
  return away.current;
}
/** What the start shows in place of what the screens ask for, until it is over (null). */
let start: RoomState | null = null;
export function startRoom(s: RoomState | null): void {
  start = s;
  show();
}
/** The page over it is scrolled away from its top: so is the picture. */
let scrolled = false;
export function scrollRoom(away: boolean): void {
  if (away === scrolled) return;
  scrolled = away;
  show();
}
function show(): void {
  if (paint) paint(start ?? (scrolled ? { ...want, away: true } : want));
}

/** Moves `el` to an opacity over `ms`, from where it stands. */
function fade(el: HTMLElement, to: number, ms: number, wait = 0, curve = ev.fadeEase): void {
  const less = lessMotion();
  const t = less ? Math.min(ms, 160) : ms;
  el.style.transition =
    t === 0
      ? "none"
      : "opacity " + String(t) + "ms " + curve + " " + String(less ? 0 : wait) + "ms";
  el.style.opacity = String(to);
}

function painter(
  { light, slots, cover }: Layers,
  marks: HTMLElement[]
): { paint: (s: RoomState) => void; stop: () => void } {
  const clip = cover.firstChild as HTMLElement;
  const [dark, edge] = Array.prototype.slice.call(clip.childNodes) as HTMLElement[];
  let now: RoomState = { picture: null };
  /** What stands in each place, the place that shows, and until when the last change fades. */
  const keys = ["", ""];
  let on = 0;
  let until = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let turn = 0;
  let loading = "";
  // the light: the colour it has, how strong it is, and when it has gone out
  let colour = "";
  let level = 0;
  let outBy = 0;
  let lightTimer: ReturnType<typeof setTimeout> | undefined;
  let flipped: boolean | null = null;
  let shade: number[] = [];
  let stopShape = (): void => undefined;
  let covered = false;
  const hidden = (s: RoomState): boolean => s.picture === null || s.away === true;

  const put = (n: number, p: Picture, el: HTMLElement | null): void => {
    const slot = slots[n];
    while (slot.firstChild) slot.removeChild(slot.firstChild);
    slot.className =
      "room-s" + (now.code !== undefined ? " code" : typeof p === "string" ? " " + p : "");
    if (now.code === undefined && (p === "mark" || p === "store"))
      slot.appendChild(marks[p === "mark" ? 0 : 1]);
    else if (el) slot.appendChild(el);
  };

  const shine = (ms: number, wait = 0): void => {
    const p = now.picture;
    const to = hidden(now) ? 0 : (now.light ?? 0);
    if (lightTimer !== undefined) clearTimeout(lightTimer);
    lightTimer = undefined;
    if (hidden(now) || p === null) {
      // (it is behind everything: it goes out as the next screen comes)
      if (level > 0) {
        fade(light, 0, MS.light);
        outBy = performance.now() + (lessMotion() ? 0 : MS.light);
      }
      level = 0;
      return;
    }
    const key = keyOf(p);
    const rgb = p === "mark" ? MARK : colours[key];
    if (to > 0 && (key !== colour || flipped !== isRtl())) {
      // the old colour leaves first
      if (level > 0) {
        // (at once when the page turned right to left: its box moved to the other side)
        const out = lessMotion() || flipped !== isRtl() ? 0 : MS.out;
        fade(light, 0, out);
        level = 0;
        outBy = performance.now() + out;
      }
      // (its colour is not known until its picture is there: `tile` calls again)
      if (!rgb) return;
      const left = outBy - performance.now();
      if (left > 0) {
        lightTimer = setTimeout(() => {
          shine(ms);
        }, left);
        return;
      }
      if (flipped !== isRtl()) {
        flipped = isRtl();
        stopShape();
        sketch(light);
        stopShape = shape(light, () => {
          tint(light, shade);
        });
      }
      shade = rgb;
      tint(light, rgb);
      colour = key;
    }
    if (to === level) return;
    if (to === 0) outBy = performance.now() + ms;
    fade(light, to, ms, wait, now.cover ? "linear" : ev.fadeEase);
    level = to;
  };

  /** How much the place that shows does so. */
  const full = (): number => (now.out ? 0 : now.dim ? 0.4 : 1);
  /** What stands in the other place would show through a picture that is not whole. */
  const alone = (ms: number): void => {
    if (full() < 1) fade(slots[1 - on], 0, ms);
  };
  /** The picture comes back into sight, `coming` ms from now (null: it is in sight already). */
  let coming: number | null = null;
  const appear = (): void => {
    if (coming === null) return;
    const wait = coming;
    coming = null;
    fade(slots[1 - on], 0, 0);
    fade(slots[on], full(), MS.back, wait);
    until = performance.now() + (lessMotion() ? 160 : wait + MS.back);
  };

  const tile = (): void => {
    const p = now.picture;
    if (p === null) return;
    const { code } = now;
    const key = placeOf(now);
    if (loading === key) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    turn += 1;
    loading = "";
    if (keys[on] === key) return;
    const unseen = hidden(now) || coming !== null;
    // a change waits for the end of the one that shows: no place changes in sight
    const left = until - performance.now();
    if (!unseen && left > 0) {
      timer = setTimeout(tile, left);
      return;
    }
    const free = unseen && keys[1 - on] !== key ? on : 1 - on;
    const mine = turn;
    let shown = false;
    const flip = (): void => {
      shown = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      on = free;
      if (hidden(now)) return;
      if (coming !== null) {
        appear();
        return;
      }
      // (a code is not read through a picture)
      if (on === 0) fade(slots[0], full(), slots[1].style.opacity === "1" ? 0 : MS.tile);
      fade(slots[1], on * full(), on === 0 && code !== undefined ? 0 : MS.tile);
      if (on === 1) alone(MS.tile);
      until = performance.now() + (lessMotion() ? 160 : MS.tile);
    };
    if (keys[free] === key) {
      flip();
      return;
    }
    keys[free] = "";
    if (typeof p === "string" && code === undefined) {
      put(free, p, null);
      keys[free] = key;
      flip();
      return;
    }
    // a late picture is not waited for: its place comes, and it fades in there
    loading = key;
    timer = setTimeout(() => {
      put(free, p, null);
      flip();
    }, MS.late);
    const there = (el: HTMLElement): void => {
      loading = "";
      el.className = shown ? "room-late" : "";
      put(free, p, el);
      keys[free] = key;
      if (!shown) flip();
      // (its place was taken while out of sight, and it came into sight without its picture)
      else appear();
    };
    if (code !== undefined)
      codeOf(code, (el) => {
        if (mine === turn) there(el);
      });
    else if (typeof p !== "string")
      tileOf(
        p,
        (el, own) => {
          if (mine !== turn) return;
          // (the light shows the letter's colour: it changes too)
          if (learnColour(p, el, own) && colour === key) colour = "";
          there(el);
          shine(MS.light);
        },
        () => {
          [0, 1].forEach((n) => {
            if (keys[n] === key) keys[n] = "";
          });
          if (loading === key) loading = "";
          if (placeOf(now) === key) tile();
        }
      );
  };

  const fill = (share: number, ms: number): void => {
    const move = ms === 0 ? "none" : "transform " + String(ms) + "ms linear";
    clip.style.transition = dark.style.transition = move;
    clip.style.transform = "translateY(" + String(-share * ev.tile) + "px)";
    dark.style.transform = "translateY(" + String(share * ev.tile) + "px)";
    edge.style.visibility = share > 0.02 && share < 1 ? "visible" : "hidden";
  };

  const draw = (next: RoomState): void => {
    const was = now;
    now = next;
    const share = next.cover ?? null;
    if (hidden(next)) {
      // gone at once under another picture's screen, where it changes unseen; else it fades
      const ms = next.picture === null ? MS.out : 0;
      until = 0;
      fade(slots[1 - on], 0, 0);
      fade(slots[on], 0, ms);
      fade(cover, 0, ms);
      covered = false;
      coming = null;
      shine(0);
      tile();
      return;
    }
    // (faded out for another picture: that one comes in the empty place, not over the old one)
    const comes = hidden(was) || replaced(was, next);
    const wait = comes ? waits(was, next) : 0;
    if (comes) {
      coming = wait;
      tile();
      if (loading === "") appear();
    } else {
      tile();
      if (was.dim !== next.dim || was.out !== next.out) {
        alone(next.out ? 0 : MS.tile);
        fade(slots[on], full(), next.out ? MS.out : MS.tile);
      }
    }
    if (share === null) {
      if (covered) fade(cover, 0, MS.uncover);
      covered = false;
    } else {
      if (!covered) {
        fill(share, 0);
        fade(cover, 1, comes ? MS.back : (next.ms ?? MS.cover), wait);
      } else fill(share, share < (was.cover ?? 0) ? 0 : (next.ms ?? 0));
      covered = true;
    }
    shine(comes ? MS.back : (next.ms ?? MS.light), wait);
  };
  return {
    paint: draw,
    stop: () => {
      stopShape();
    }
  };
}

export function Room(): VNode {
  const light = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!light.current) return;
    const [a, b, cover] = Array.prototype.slice.call(box.current?.childNodes) as HTMLElement[];
    const it = painter(
      { light: light.current, slots: [a, b], cover: cover },
      Array.prototype.slice.call(marks.current?.childNodes) as HTMLElement[]
    );
    paint = it.paint;
    show();
    return () => {
      it.stop();
      paint = null;
    };
  }, []);
  // (the page turns right to left once that language is there)
  useLayoutEffect(show, [isRtl()]);
  return (
    <div class="room" aria-hidden="true" data-layer="1">
      <canvas ref={light} class="room-l" width={LIGHT.w} height={LIGHT.h} />
      <At x={1920 - ev.safe.x - ev.tile} y={TOP} w={ev.tile} h={ev.tile}>
        <div ref={box}>
          <div class="room-s" />
          <div class="room-s" />
          <div class="room-c">
            <i>
              <b />
              <em />
            </i>
          </div>
        </div>
      </At>
      <div ref={marks} style={{ display: "none" }}>
        <Mark size={ev.tile} />
        <Mark size={160} />
      </div>
    </div>
  );
}
