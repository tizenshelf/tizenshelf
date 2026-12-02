// Scroll regions for content longer than its room (the access list, a long Settings pane), moved
// by the remote:
//
//   <ScrollArea max={498}>...rows...</ScrollArea>
//
// The area is as tall as its content up to `max` px. When the content is longer, a hint row under
// it ("More below" with a down chevron) shows while there is more to see. Up and Down scroll it
// when the next focusable item that way is outside the area (or there is none) and content lies
// that way (`scrollFirst`, called by the key handler before focus moves); focus landing on an item
// the area hides scrolls the item into view (`followFocus`). The content moves by a transform, so
// layout offsets, and with them the focus engine's rects, stay where the layout put them.
// Written for TizenShelf (GPL-3.0).

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { addCss } from "./css";
import type { Dir, Focus } from "./focus";
import { t } from "./i18n";
import { Icon } from "./icons";
import { colors } from "./tokens";

/** Room the hint row takes under the viewport. */
const HINT = 44;
/** Share of the viewport one press scrolls. */
const STEP = 0.7;
/** Room kept above and below an item scrolled into view (its focus ring and lift). */
const MARGIN = 24;

addCss(
  ".os-sa-v{position:relative;overflow:hidden}" +
    // 1 px of padding keeps the first and last rows' margins inside the content box
    ".os-sa-c{position:relative;padding:1px 0}" +
    ".os-more{display:none;align-items:center;justify-content:center;height:" +
    String(HINT) +
    "px;font-size:22px;font-weight:700;color:" +
    colors.muted +
    "}" +
    ".os-more>*+*{margin-left:8px}" +
    ".os-sa.long>.os-more{display:flex}"
);

// "1": an area of this module; a box that scrolls by its own means (My apps' board) says "own".
const AREA = '[data-scroll="1"]';
function viewportOf(el: Element): HTMLElement | null {
  return el.closest<HTMLElement>(AREA) ?? el.querySelector<HTMLElement>(AREA);
}
function offsetOf(v: HTMLElement): number {
  return Number(v.getAttribute("data-off") ?? "0");
}
/** The viewport's own top and bottom padding (room for focus rings at its edges). */
function padOf(v: HTMLElement): number {
  const style = getComputedStyle(v);
  return (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
}
/** Room the content can move: its height past the viewport's. */
function roomOf(v: HTMLElement): number {
  const content = v.firstElementChild as HTMLElement;
  return Math.max(0, content.offsetHeight + padOf(v) - v.clientHeight);
}

/** Moves the content to `off` (clamped) and shows the hint while content is below. */
function place(v: HTMLElement, off: number): void {
  // an area's viewport always holds its content and sits next to its hint row (ScrollArea)
  const content = v.firstElementChild as HTMLElement;
  const room = roomOf(v);
  const at = Math.round(Math.max(0, Math.min(off, room)));
  v.setAttribute("data-off", String(at));
  content.style.transform = at ? "translateY(" + String(-at) + "px)" : "";
  const hint = v.nextSibling as HTMLElement;
  hint.style.visibility = at < room ? "visible" : "hidden";
}

/** Measures the content: the area turns "long" (hint row under a shorter viewport) or not. */
function sync(area: HTMLElement, max: number): void {
  const v = area.firstElementChild as HTMLElement;
  const content = v.firstElementChild as HTMLElement;
  const b = Number(v.getAttribute("data-bleed"));
  const long = content.offsetHeight > max;
  area.className = "os-sa" + (long ? " long" : "");
  // the bleed around the content; none at the bottom while the hint row shows under it
  const px = String(b) + "px";
  v.style.margin = "-" + px + " -" + px + " " + (long ? "0" : "-" + px);
  v.style.padding = px + " " + px + " " + (long ? "0" : px);
  v.style.maxHeight = String(long ? max - HINT + b : max + 2 * b) + "px";
  place(v, offsetOf(v));
}

/**
 * `max` is the most room it takes, hint row included. `bleed` px of room around the content stay
 * visible (focus rings and lifts of items at its edges); the content itself does not move.
 */
export function ScrollArea(props: {
  max: number;
  bleed?: number;
  children?: ComponentChildren;
}): VNode {
  const ref = useRef<HTMLDivElement>(null);
  const max = props.max;
  useLayoutEffect(() => {
    if (ref.current) sync(ref.current, max);
  });
  // Content that changes on its own (a pane whose rows arrive later) is measured again.
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const area = ref.current as HTMLElement;
    const content = (area.firstElementChild as HTMLElement).firstElementChild as HTMLElement;
    const watch = new MutationObserver(() => {
      sync(area, max);
    });
    watch.observe(content, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
    };
  }, [max]);
  const b = props.bleed ?? 0;
  return (
    <div ref={ref} class="os-sa">
      <div class="os-sa-v" data-scroll="1" data-bleed={String(b)}>
        <div class="os-sa-c">{props.children}</div>
      </div>
      <div class="os-more" data-layer="1">
        <Icon name="more" size={26} />
        <span>{t("common.moreBelow")}</span>
      </div>
    </div>
  );
}
function focusedEl(engine: Focus): HTMLElement | null {
  const id = engine.current();
  return id === null ? null : document.getElementById("f-" + id);
}

/**
 * Up/Down inside an area: scrolls it instead of moving focus when the next item that way is not in
 * the area and content lies that way. Returns true when it scrolled (the key is used up).
 */
export function scrollFirst(engine: Focus, dir: Dir): boolean {
  if (dir !== "up" && dir !== "down") return false;
  const el = focusedEl(engine);
  const v = el ? viewportOf(el) : null;
  if (!v) return false;
  const next = engine.peek(dir);
  const nextEl = next === null ? null : document.getElementById("f-" + next);
  if (nextEl && v.contains(nextEl)) return false;
  const off = offsetOf(v);
  const to = off + (dir === "down" ? 1 : -1) * Math.round(v.clientHeight * STEP);
  place(v, to);
  return offsetOf(v) !== off;
}

/** Scrolls the area holding `el` so `el` is in view. */
function reveal(el: HTMLElement): void {
  const v = el.closest<HTMLElement>(AREA);
  const content = v?.firstElementChild as HTMLElement | null | undefined;
  if (!v || !content) return;
  const k = v.getBoundingClientRect().height / (v.offsetHeight || 1);
  const top = (el.getBoundingClientRect().top - content.getBoundingClientRect().top) / k;
  const bottom = top + el.offsetHeight;
  const off = offsetOf(v);
  if (top - MARGIN < off) place(v, top - MARGIN);
  else if (bottom + MARGIN > off + v.clientHeight) place(v, bottom + MARGIN - v.clientHeight);
}

/** Keeps the focused item in view; returns the remover. */
export function followFocus(engine: Focus): () => void {
  return engine.onChange(() => {
    const el = focusedEl(engine);
    if (el) reveal(el);
  });
}
