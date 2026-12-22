// SPDX-License-Identifier: GPL-3.0-only
// The screen kit: the small set of components every screen uses so they look and behave alike.
//
//   At          absolute box on the 1920x1080 frame; mirrors in right-to-left. Put x on grid lines
//               (colX) and panels at hang(x, w, padding).
//   Label       one line of text: an ellipsis at rest, a marquee while its Focusable is focused.
//   FitText     a one-line heading that steps its size down to fit, then wraps, then ends in "...".
//   Button      a light plate at rest, the white plate and a lift when focused.
//   Panel       a raised surface: step 1 control (overlay), 2 panel (raised), 3 media (ground).
//   AppIcon     the app's own icon once the store keeps it; a gradient + glyph or letter until then.
//   Empty       a full-screen message: what happened, what to do, and buttons to do it.

import { Component, h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { letterTileBackground } from "@tizenshelf/core/dist/letter-tile";
import { Focusable } from "./focusable";
import { sha256Hex } from "./hmac";
import { Icon, type IconName } from "./icons";
import { isRtl } from "./i18n";
import { liveRegions, speak } from "./tv-settings";
import { GRID, TOP, colors, ev, mirrorX, radius, shadows, spanW } from "./tokens";

type Style = Record<string, string | number>;

export interface AtProps {
  x: number;
  y: number;
  w?: number;
  h?: number;
  class?: string;
  style?: Style;
  children?: ComponentChildren;
  /** Marks the box for the alignment check: its left (right in RTL) edge must be on a grid line. */
  grid?: boolean;
  /** Chrome that floats over the screen (rail, top bar, notice): the layout check lets it overlap. */
  layer?: boolean;
}
/** An absolutely placed box. `x` is the left edge in left-to-right coordinates; right-to-left mirrors it. */
export function At(props: AtProps): VNode {
  const style: Style = { position: "absolute", top: props.y };
  if (props.w !== undefined) style.width = props.w;
  if (props.h !== undefined) style.height = props.h;
  if (isRtl()) {
    if (props.w !== undefined) style.left = mirrorX(props.x, props.w);
    else style.right = props.x;
  } else {
    style.left = props.x;
  }
  return (
    <div
      class={props.class}
      style={{ ...style, ...props.style }}
      data-grid={props.grid ? "1" : undefined}
      data-layer={props.layer ? "1" : undefined}
    >
      {props.children}
    </div>
  );
}

/** One line of text: an ellipsis when it does not fit, scrolled in full while focused (focusable.tsx). */
/** `isolate`: text from the catalog, which may run left to right inside a right-to-left page. */
export function Label(props: { text: string; class?: string; isolate?: boolean }): VNode {
  return (
    <span class={"os-mq" + (props.class ? " " + props.class : "")}>
      <span>{props.isolate ? <bdi>{props.text}</bdi> : props.text}</span>
    </span>
  );
}

/** Sets `el`'s size and wrapping as FitText describes. */
function fit(el: HTMLElement, min: number, lines: number): void {
  const style = el.style as unknown as Record<string, string>;
  style.fontSize = "";
  style.whiteSpace = "";
  style.display = "";
  style.webkitLineClamp = "";
  style.webkitBoxOrient = "";
  const max = parseFloat(getComputedStyle(el).fontSize);
  const least = max * min;
  // The size is the largest of max, max - 4, max - 8 ... (down to `least`) at which the text fits.
  // Each look at the width lays the page out again, so it starts near the answer (the text's width
  // follows its size) instead of trying every step from the top.
  const over = (): boolean => el.scrollWidth > el.clientWidth + 1;
  const step = (n: number): number => Math.max(least, max - 4 * n);
  if (over()) {
    let n = Math.max(1, Math.floor((max * (1 - el.clientWidth / el.scrollWidth)) / 4));
    const at = (k: number): boolean => {
      style.fontSize = String(step(k)) + "px";
      return over();
    };
    if (at(n)) {
      while (step(n) > least && at(n + 1)) n += 1;
      if (step(n) > least) n += 1;
    } else {
      while (n > 1 && !at(n - 1)) n -= 1;
    }
    style.fontSize = String(step(n)) + "px";
  }
  if (over() && lines > 1) {
    style.whiteSpace = "normal";
    style.display = "-webkit-box";
    style.webkitLineClamp = String(lines);
    style.webkitBoxOrient = "vertical";
  }
}

/**
 * A heading on one line at its stylesheet size; when the text does not fit, the size steps down to
 * `min` times that size, then the text wraps onto up to `lines` lines and ends in an ellipsis
 * (a truncation the layout check accepts: the box is marked data-trunc).
 */
export function FitText(props: {
  tag: "h1" | "h2" | "div";
  text: string;
  class?: string;
  min: number;
  lines: number;
}): VNode {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fit(ref.current, props.min, props.lines);
  });
  return h(props.tag, { ref: ref, class: props.class, "data-trunc": "1" } as object, props.text);
}

export interface ButtonProps {
  id: string;
  label: string;
  kind?: "primary" | "secondary";
  icon?: IconName;
  group?: string;
  initial?: boolean;
  remembered?: boolean;
  onSelect?: () => void;
  class?: string;
  children?: ComponentChildren;
}
/** A primary button keeps its whole label; a secondary one gives way first in a narrow row. */
export function Button(props: ButtonProps): VNode {
  return (
    <Focusable
      id={props.id}
      group={props.group}
      initial={props.initial}
      remembered={props.remembered}
      onSelect={props.onSelect}
      class={"os-btn" + (props.kind === "secondary" ? "" : " pri") + (props.class ?? "")}
    >
      {props.icon ? <Icon name={props.icon} size={30} /> : null}
      <Label text={props.label} />
      {props.children}
    </Focusable>
  );
}

export interface PanelProps extends Partial<Pick<AtProps, "x" | "y" | "w" | "h" | "grid">> {
  /** 1 control (overlay), 2 panel (raised, default), 3 media (ground). */
  step?: 1 | 2 | 3;
  /** r-l 28 (default), r-m 20, r-s 12, r-strip 24. */
  corner?: "l" | "m" | "s" | "strip";
  class?: string;
  style?: Style;
  children?: ComponentChildren;
}
/** A surface with elevation. Pass x and y to place it on the frame, or leave them out to flow. */
export function Panel(props: PanelProps): VNode {
  const step = props.step ?? 2;
  const r =
    props.corner === "m"
      ? radius.m
      : props.corner === "s"
        ? radius.s
        : props.corner === "strip"
          ? radius.strip
          : radius.l;
  // Evening surfaces: light fills over the ground and the art, no drop shadows (depth comes from
  // the art behind and the one lifted plate in focus)
  const style: Style = {
    background: step === 1 ? ev.fill : step === 2 ? ev.panel : colors.ground,
    borderRadius: r,
    boxShadow: step === 3 ? shadows.media : "none",
    ...props.style
  };
  if (props.x === undefined || props.y === undefined) {
    return (
      <div class={props.class} style={style}>
        {props.children}
      </div>
    );
  }
  return (
    <At
      x={props.x}
      y={props.y}
      w={props.w}
      h={props.h}
      class={props.class}
      style={style}
      grid={props.grid}
    >
      {props.children}
    </At>
  );
}

// Entry id -> address of its kept icon; the page and the phone page set it from each new state.
let iconSources: Record<string, string> = {};
// Entry id -> true while the store is still fetching the icon it pins (no letter tile yet).
let iconWaiting: Record<string, boolean> = {};
/**
 * Where each app's kept icon is served, and the apps whose pinned icon is still on its way (a quiet
 * plate, not a letter); an app in neither shows its letter tile.
 */
export function setIconSources(map: Record<string, string>, waiting: string[] = []): void {
  iconSources = map;
  iconWaiting = {};
  waiting.forEach((id) => {
    iconWaiting[id] = true;
  });
}
// The same for the apps that only wait in Testing: the list's own pictures (testing-data.ts).
let testSources: Record<string, string> = {};
let testWaiting: Record<string, boolean> = {};
export function setTestSources(
  map: Record<string, string>,
  waiting: Record<string, boolean>
): void {
  testSources = map;
  testWaiting = waiting;
}
/** The app's icon as the page has it: its address, "wait" while it is fetched, else "none". */
export function iconState(id: string): string {
  return iconSource(id) ?? (iconWaiting[id] || testWaiting[id] ? "wait" : "none");
}
/** The address of the app's kept icon, if the store keeps one. */
export function iconSource(id: string): string | undefined {
  const own = Object.prototype.hasOwnProperty.call(iconSources, id) ? iconSources : testSources;
  return Object.prototype.hasOwnProperty.call(own, id) ? own[id] : undefined;
}

const letters: Record<string, string> = {};
/**
 * An app without an icon (none in the catalog, or given up): its letter tile's name, the hash of
 * what the tile shows (the app's colours, from its id, and its first letter), as the store names
 * it (service/icons.ts letterOf). None while its icon is on its way.
 */
export function letterHash(entry: CatalogEntry): string | null {
  if (iconState(entry.id) !== "none") return null;
  const what = entry.id + "\n" + String(entry.name.charAt(0).toUpperCase().charCodeAt(0));
  return (letters[what] = letters[what] ?? sha256Hex(what));
}
// each icon's sized copy by the whole file's address (art.tsx makes and keeps them)
const iconSmall: Record<string, string | undefined> = {};
const iconHeld: HTMLImageElement[] = [];
/**
 * From now on an icon beside a name shows `small` in place of the whole file at `full`: a 1080 px
 * icon shown at 96 px is not decoded and scaled at every visit. A copy made since the start
 * (`fresh`, with the element that holds it decoded) is not replaced by the store's file of it.
 */
export function setIconSmall(
  full: string,
  small: string,
  fresh: boolean,
  held?: HTMLImageElement
): void {
  if (!fresh && iconSmall[full]) return;
  iconSmall[full] = small;
  if (held) iconHeld.push(held);
}

/**
 * The app's own icon when the store keeps it; otherwise a gradient picked from the id with the
 * app's first letter (or `glyph` from the sprite).
 */
export function AppIcon(props: {
  id: string;
  name: string;
  size: number;
  glyph?: IconName;
  src?: string;
}): VNode {
  const whole = props.src ?? iconSources[props.id];
  const src = whole && (iconSmall[whole] ?? whole);
  // the icon is on its way: a quiet plate, no letter that would change into the icon
  const waiting = !src && !props.glyph && iconWaiting[props.id];
  const style: Style = {
    width: props.size,
    height: props.size,
    borderRadius: Math.round(props.size * 0.22),
    background: src
      ? "url(" + src + ") center/cover"
      : waiting
        ? ev.plate
        : letterTileBackground(props.id),
    // no shadow at rest (only a focused thing lifts): a hairline, so a dark icon has an edge
    boxShadow: shadows.edge
  };
  return (
    <div class="os-appicon" style={style}>
      {src || waiting ? null : props.glyph ? (
        <Icon name={props.glyph} size={Math.round(props.size * 0.56)} />
      ) : (
        <span style={{ fontSize: Math.round(props.size * 0.5) }}>
          {props.name.charAt(0).toUpperCase()}
        </span>
      )}
    </div>
  );
}

/**
 * Never a blank screen: says why there is nothing, and gives focus a button that leads somewhere.
 * Set left on the grid where a screen's title sits.
 */
export function Empty(props: { title: string; lead: string; children: ComponentChildren }): VNode {
  return (
    <At x={GRID.left} y={TOP} w={spanW(12)} class="os-empty" grid>
      <h1>{props.title}</h1>
      <p>{props.lead}</p>
      <div class="os-acts">{props.children}</div>
    </At>
  );
}

/**
 * Words for the TV's Voice Guide alone, read as they change: a polite live region on Tizen 4.0 and
 * later. Tizen 3.0 has no working live region, so there words that tell an `end` take DOM focus
 * while Voice Guide is on (the next key gives it back to the item).
 */
export function Spoken(props: { text: string; end?: boolean }): VNode {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.end && props.text !== "" && !liveRegions) speak(ref.current);
  }, [props.text]);
  return (
    <div ref={ref} class="os-sr" aria-live={liveRegions ? "polite" : undefined}>
      {props.text}
    </div>
  );
}

/**
 * Runs `draw` once the next frame has begun; returns its cancel. For a screen that comes a part at a
 * time: each part then has a whole frame for itself, not what the part before left of its own.
 */
export function nextPart(draw: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(draw, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** Its children as they were while `k` stays the same (a part its screen need not draw again). */
export class Same extends Component<{ k: string; children: ComponentChildren }> {
  shouldComponentUpdate(next: { k: string }): boolean {
    return next.k !== this.props.k;
  }
  render(): ComponentChildren {
    return this.props.children;
  }
}
