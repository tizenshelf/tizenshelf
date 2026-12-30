// SPDX-License-Identifier: GPL-3.0-only
// An app's tile, as on the TV: its icon fills the square, or stands on a field of its own colour when
// it is a shape on nothing.

import { h, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { letterGradient, letterTileBackground } from "@tizenshelf/core/dist/letter-tile";
import { fieldOf } from "../page/field";
import { artColor } from "../page/entry-info";

/** What is read once from an icon's own pixels. */
interface Look {
  /** Under the icon: its field's colour, or the colours at its own corners when they are round. */
  ground: string;
  /** The colour at its top, for the phone's status bar. */
  edge: string;
  /** Where the icon lies in the tile, in shares of it. */
  size: number;
  left: number;
  top: number;
}

const SAMPLE = 48;
/** A logo's longer side, in the tile. */
const LOGO = 0.7;
/** Where the phone keeps the looks, by the icon's address (its hash): the next visit reads no icon. */
const KEPT = "looks";
const KEPT_MAX = 200;
const looks = keptLooks();
const reading: Record<string, Promise<void> | undefined> = {};
const css = (rgb: number[]): string => "rgb(" + rgb.map(Math.round).join() + ")";

function keptLooks(): Record<string, Look | undefined> {
  try {
    return (JSON.parse(localStorage.getItem(KEPT) ?? "{}") ?? {}) as Record<string, Look>;
  } catch {
    return {};
  }
}
function keepLooks(): void {
  try {
    const newest = Object.entries(looks).slice(-KEPT_MAX);
    localStorage.setItem(KEPT, JSON.stringify(Object.fromEntries(newest)));
  } catch {
    // no storage, or none left: the icons are read again
  }
}

/** The colour of the opaque pixels nearest to a corner (`right`, `low`: 0 or 1). */
function cornerOf(pixels: Uint8ClampedArray, right: number, low: number, field: number[]): string {
  const last = SAMPLE - 1;
  // (straight in from the corner, so that a round one is met where it begins)
  for (let i = 0; i < SAMPLE / 2; i += 1) {
    const at = ((low ? last - i : i) * SAMPLE + (right ? last - i : i)) * 4;
    if (pixels[at + 3] >= 250) return css(Array.from(pixels.slice(at, at + 3)));
  }
  return css(field);
}

/** An icon that is opaque but for its corners is a tile of its own; any other is a logo. */
function isTile(pixels: Uint8ClampedArray): boolean {
  const corner = Math.round(SAMPLE * 0.3);
  const far = (v: number): boolean => v >= corner && v < SAMPLE - corner;
  for (let y = 0; y < SAMPLE; y += 1)
    for (let x = 0; x < SAMPLE; x += 1)
      if ((far(x) || far(y)) && pixels[(y * SAMPLE + x) * 4 + 3] < 250) return false;
  return true;
}

function lookOf(icon: ImageBitmap, fallback: number[]): Look | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SAMPLE;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) return undefined;
  c.drawImage(icon, 0, 0, SAMPLE, SAMPLE);
  const pixels = c.getImageData(0, 0, SAMPLE, SAMPLE).data;
  const { rgb, box } = fieldOf(pixels, SAMPLE, fallback);
  if (isTile(pixels)) {
    const half = (low: number): string =>
      `linear-gradient(90deg,${cornerOf(pixels, 0, low, rgb)},${cornerOf(pixels, 1, low, rgb)}) 0 ${String(low * 100)}%/100% 51% no-repeat`;
    const edge = cornerOf(pixels, 0, 0, rgb);
    return { ground: half(0) + "," + half(1), edge, size: 1, left: 0, top: 0 };
  }
  const size = LOGO / Math.max(box[2] - box[0], box[3] - box[1]);
  return {
    ground: css(rgb),
    edge: css(rgb),
    size,
    left: 0.5 - (size * (box[0] + box[2])) / 2,
    top: 0.5 - (size * (box[1] + box[3])) / 2
  };
}

/** The icons are read one after the other, as they come: a decode of each at once holds the page up. */
let turn = Promise.resolve();
async function readIcon(src: string, fallback: number[]): Promise<void> {
  const file = await (await fetch(src)).blob();
  const mine = turn.then(async () => {
    const icon = await createImageBitmap(file, {
      resizeWidth: SAMPLE,
      resizeHeight: SAMPLE,
      resizeQuality: "high"
    });
    looks[src] = lookOf(icon, fallback);
    icon.close();
    keepLooks();
  });
  turn = mine.catch(() => undefined);
  await mine;
}
const read = (src: string, fallback: number[]): Promise<void> =>
  // (an icon that does not come: its plate stays, and the next visit asks again)
  (reading[src] ??= readIcon(src, fallback).catch(() => {
    reading[src] = undefined;
  }));

const categoryOf = (entry: CatalogEntry): number[] => artColor(entry).split(",").map(Number);

function useLook(entry: CatalogEntry, src: string | undefined): Look | undefined {
  const [, again] = useState(0);
  useEffect(() => {
    if (!src || looks[src]) return;
    let here = true;
    void read(src, categoryOf(entry)).then(() => {
      if (here) again((n) => n + 1);
    });
    return () => {
      here = false;
    };
  }, [src]);
  return src ? looks[src] : undefined;
}

/** The colour at the top of the app's tile; undefined while its icon is not read. */
export const edgeOf = (entry: CatalogEntry, src: string | undefined): string | undefined =>
  src ? looks[src]?.edge : letterGradient(entry.id)[0];

/** `wide`: the tile is the middle of a place that may be wider or lower than it, on its ground. */
export function Tile(props: {
  entry: CatalogEntry;
  src: string | undefined;
  wide?: boolean;
}): VNode {
  const { entry, src } = props;
  const look = useLook(entry, src);
  const background = look?.ground ?? (src ? "" : letterTileBackground(entry.id));
  const tile = (
    <div class="til" style={{ background }}>
      {src ? (
        look && (
          <img
            src={src}
            alt=""
            draggable={false}
            style={{
              width: String(look.size * 100) + "%",
              left: String(look.left * 100) + "%",
              top: String(look.top * 100) + "%"
            }}
          />
        )
      ) : (
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <text x="50" y="69" text-anchor="middle">
            {entry.name.charAt(0).toUpperCase()}
          </text>
        </svg>
      )}
    </div>
  );
  return props.wide ? (
    <div class="big" style={{ background }}>
      {tile}
    </div>
  ) : (
    tile
  );
}
