// SPDX-License-Identifier: GPL-3.0-only
// An app's tile, as on the TV: its icon fills the square, or stands on a field of its own colour when
// it is a shape on nothing. While the TV gets the app the tile is dark and fills from the bottom with
// the real share: a dark sheet slides up out of it, so nothing is cut or drawn again.

import { h, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { letterGradient, letterTileBackground } from "@tizenshelf/core/dist/letter-tile";
import { fieldOf, fromHsl, toHsl } from "../page/field";
import { artColor } from "../page/entry-info";
import { go, SOFT } from "./motion";

/** What is read once from an icon's own pixels. */
interface Look {
  /** The field's colour. */
  field: number[];
  /** Under the icon: the field, or the colours at the icon's own corners when they are round. */
  ground: string;
  /** Where the icon lies in the tile, in shares of it. */
  size: number;
  left: number;
  top: number;
}

const SAMPLE = 48;
/** A logo's longer side, in the tile. */
const LOGO = 0.7;
const looks: Record<string, Look | undefined> = {};
const reading: Record<string, Promise<void> | undefined> = {};
const css = (rgb: number[]): string => "rgb(" + rgb.map(Math.round).join() + ")";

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

function lookOf(image: HTMLImageElement, fallback: number[]): Look {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SAMPLE;
  const c = canvas.getContext("2d");
  if (!c) return { field: fallback, ground: css(fallback), size: 1, left: 0, top: 0 };
  c.imageSmoothingQuality = "high";
  c.drawImage(image, 0, 0, SAMPLE, SAMPLE);
  const pixels = c.getImageData(0, 0, SAMPLE, SAMPLE).data;
  const { rgb, box } = fieldOf(pixels, SAMPLE, fallback);
  if (isTile(pixels)) {
    const half = (low: number): string =>
      `linear-gradient(90deg,${cornerOf(pixels, 0, low, rgb)},${cornerOf(pixels, 1, low, rgb)}) 0 ${String(low * 100)}%/100% 51% no-repeat`;
    return { field: rgb, ground: half(0) + "," + half(1), size: 1, left: 0, top: 0 };
  }
  const size = LOGO / Math.max(box[2] - box[0], box[3] - box[1]);
  return {
    field: rgb,
    ground: css(rgb),
    size,
    left: 0.5 - (size * (box[0] + box[2])) / 2,
    top: 0.5 - (size * (box[1] + box[3])) / 2
  };
}

function read(src: string, fallback: number[]): Promise<void> {
  const image = new Image();
  image.src = src;
  return (reading[src] ??= image.decode().then(
    () => {
      looks[src] = lookOf(image, fallback);
    },
    // (a picture that does not come: its plate stays, and the next visit asks again)
    () => {
      reading[src] = undefined;
    }
  ));
}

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

/** "r,g,b": the app's colour as light in the corner of its page. */
export function useLight(entry: CatalogEntry, src: string | undefined): string {
  const look = useLook(entry, src);
  const letter = parseInt(letterGradient(entry.id)[0].slice(1), 16);
  const rgb =
    look?.field ?? (src ? categoryOf(entry) : [letter >> 16, (letter >> 8) & 255, letter & 255]);
  const [hue, saturation] = toHsl(rgb[0], rgb[1], rgb[2]);
  return fromHsl(hue, saturation < 0.08 ? saturation : Math.max(saturation, 0.6), 0.5).join();
}

export interface Fill {
  /** The TV has not got it, or not all of it. */
  dark: boolean;
  /** How much of it the TV has, 0 to 1. */
  share: number;
}

/** The time between two shares, so that the fill goes on evenly from one to the next. */
export function useStep(share: number): number {
  const last = useRef({ share, at: 0, ms: 0 });
  if (last.current.share !== share) {
    const at = performance.now();
    const ms = share < last.current.share ? 0 : Math.min(400, Math.max(100, at - last.current.at));
    last.current = { share, at, ms };
  }
  return last.current.ms;
}

export function Tile(props: { entry: CatalogEntry; src: string | undefined; fill: Fill }): VNode {
  const { entry, src } = props;
  const { dark, share } = props.fill;
  const look = useLook(entry, src);
  const sheet = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const ms = useStep(share);
  const seen = useRef(false);
  useLayoutEffect(() => {
    go(cover.current, { o: dark ? 1 : 0 }, seen.current ? (dark ? 240 : 260) : 0, { ease: SOFT });
    seen.current = true;
  }, [dark]);
  useLayoutEffect(() => {
    // (a tile that was filled and turns light keeps its sheet away until it is dark again)
    if (dark) go(sheet.current, { down: -share }, ms, { ease: "linear", real: true });
  }, [dark, share]);
  return (
    <div
      class="til"
      style={{ background: look?.ground ?? (src ? "" : letterTileBackground(entry.id)) }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          style={
            look
              ? {
                  width: String(look.size * 100) + "%",
                  left: String(look.left * 100) + "%",
                  top: String(look.top * 100) + "%"
                }
              : { visibility: "hidden" }
          }
        />
      ) : (
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <text x="50" y="69" text-anchor="middle">
            {entry.name.charAt(0).toUpperCase()}
          </text>
        </svg>
      )}
      <div class="cov" ref={cover}>
        <div class={share > 0.02 ? "lit" : ""} ref={sheet} />
      </div>
    </div>
  );
}
