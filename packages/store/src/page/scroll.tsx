// SPDX-License-Identifier: GPL-3.0-only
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

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { atRest } from "./art";
import { addCss } from "./css";
import type { Dir, Focus } from "./focus";
import { t } from "./i18n";
import { Icon } from "./icons";
import { colors, ev, move } from "./tokens";
import { setBarHidden } from "./rail";
import { scrollRoom } from "./room";

/** Room the hint row takes under the viewport. */
const HINT = 44;
/** Share of the viewport one press scrolls. */
const STEP = 0.7;
/** Room kept above and below an item scrolled into view (its focus ring and lift). */
const MARGIN = 24;
/** The fold: an area with more below fades out over its last this many px. */
const FOLD = 64;
const PAGE_FOLD = 16;
/** Room kept around an item scrolled into view: clear of the fades at the fold and the top. */
const BELOW = FOLD + 8;
/** A page area: the whole screen scrolls, and the top bar steps away once it has. */
const PAGE = '[data-page="1"]';

addCss(
  ".os-sa-v{position:relative;z-index:0;overflow:hidden}" +
    // 1 px of padding keeps the first and last rows' margins inside the content box
    ".os-sa-c{position:relative;padding:1px 0}" +
    ".os-more{display:none;align-items:center;justify-content:center;height:" +
    String(HINT) +
    "px;font-size:24px;font-weight:700;color:" +
    colors.muted +
    "}" +
    ".os-more>*+*{margin-left:8px}" +
    ".os-sa.long>.os-more{display:flex}" +
    // an area with more below fades out over its last 64 px, so the fold never cuts a line of
    // text through its letters; scrolled, it fades in over its first 64 px too. The fade is the
    // ground drawn over the edge. A mask looks the same, and a TV draws its gradient as large as
    // the whole area before the page can change again (100 ms for an app's page), and stands
    // still for 300 ms the first time it shows one.
    ".os-sa.long>.os-sa-v:after,.os-sa-e:after,.os-sa-v[data-off]:not([data-off='0']):before{content:'';position:absolute;z-index:1;left:0;right:0;bottom:0;height:" +
    String(FOLD) +
    "px;background:linear-gradient(to top," +
    colors.ground +
    ",transparent)}" +
    ".os-sa-v:before{top:0;transform:scaleY(-1)}" +
    // (at the end nothing more is below: no fade over the last button)
    "[data-end='1']:after{display:none}" +
    // a whole page's fades are boxes of their own, and all but clear while they do not show, once
    // the remote rests (.rest; the opening has no time for them): a TV draws nothing that is wholly
    // clear, and drew them as the page set off. (The fade is inside the box that changes: what
    // changes itself is drawn again)
    ".os-sa-v.pg:before{display:none}" +
    ".os-sa-e{position:absolute;z-index:1;left:0;top:0;width:100%;height:" +
    String(FOLD) +
    "px}" +
    // (the fold is shorter: the first screenful ends in pictures with a ring)
    ".os-sa-e.b{top:auto;bottom:0;height:" +
    String(PAGE_FOLD) +
    "px}.os-sa-e:after{height:100%}.os-sa-e.t:after{transform:scaleY(-1)}" +
    "[data-off='0']>.os-sa-e.t,[data-end='1']>.os-sa-e.b{opacity:0}" +
    ".rest>.os-sa-e{will-change:opacity}.rest[data-off='0']>.os-sa-e.t,.rest[data-end='1']>.os-sa-e.b{opacity:.001}" +
    ".os-sa-v.pg>.os-sa-c{will-change:transform;transition:" +
    move("transform", ev.ms.scroll) +
    "}"
);

// "1": an area of this module; a box that scrolls by its own means (My apps' board) says "own".
const AREA = '[data-scroll="1"]';
function viewportOf(el: Element): HTMLElement | null {
  return el.closest<HTMLElement>(AREA) ?? el.querySelector<HTMLElement>(AREA);
}
function offsetOf(v: HTMLElement): number {
  return Number(v.getAttribute("data-off") ?? "0");
}
/** How far the open page is scrolled (0 with none). */
export function scrolled(): number {
  const v = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(PAGE);
  return v ? offsetOf(v) : 0;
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
  const hint = v.nextSibling as HTMLElement | null;
  if (hint) hint.style.visibility = at < room ? "visible" : "hidden";
  v.setAttribute("data-end", at < room ? "0" : "1");
  // a whole page scrolls its top bar and its large picture away with it (not one that fades out as
  // the next screen comes: they are that screen's)
  if (v.matches(PAGE) && !v.closest('[data-held="1"]')) {
    setBarHidden(at > 0);
    scrollRoom(at > 0);
  }
}

/** Measures the content: the area turns "long" (hint row under a shorter viewport) or not. */
function sync(area: HTMLElement, max: number): void {
  const v = area.firstElementChild as HTMLElement;
  const content = v.firstElementChild as HTMLElement;
  const b = Number(v.getAttribute("data-bleed"));
  // an area whose hint is its own content (a title peeking at the bottom) keeps all its room
  // and only fades at the fold
  const more = content.offsetHeight > max;
  const long = more && !v.getAttribute("data-hint");
  area.className = "os-sa" + (long ? " long" : more ? " fold" : "");
  // the bleed around the content. While the hint row shows under it the viewport does not reach
  // past its bottom, but keeps the bleed inside: scrolled to the end, the last item's lift clears
  // the edge instead of being cut by it.
  const px = String(b) + "px";
  v.style.margin = "-" + px + " -" + px + " " + (long ? "0" : "-" + px);
  v.style.padding = px;
  v.style.maxHeight = String(long ? max - HINT + b : max + 2 * b) + "px";
  place(v, offsetOf(v));
}

/**
 * `max` is the most room it takes, hint row included. `bleed` px of room around the content stay
 * visible (focus rings and lifts of items at its edges); the content itself does not move.
 * `page`: the area is a whole Evening screen; it eases when it moves and hides the top bar while
 * scrolled, and an item that fits in its first screenful brings it back to the top.
 * `start`: how far a page was scrolled when it was left; it is drawn there again, with no glide.
 * `idle`: a page that has nothing to scroll now, and costs nothing as it is drawn.
 * `hint`: a selector of the content that shows there is more (the next section's title at the
 * bottom edge), in place of the "More below" row.
 */
export function ScrollArea(props: {
  max: number;
  bleed?: number;
  page?: boolean;
  start?: number;
  idle?: boolean;
  hint?: string;
  children?: ComponentChildren;
}): VNode {
  const ref = useRef<HTMLDivElement>(null);
  const max = props.max;
  const most = useRef(max);
  most.current = max;
  const [start] = useState(props.start ?? 0);
  const idle = props.idle ?? false;
  const slept = useRef(idle);
  // until it first has something to scroll it is bare boxes: a clip round a page's layers costs
  // time in the frame that opens it
  const woken = useRef(!idle);
  woken.current = woken.current || !idle;
  const bare = !woken.current;
  // A page is measured once it has been drawn: measuring a page just built lays all of it out
  // inside the key press that opened it (the frame's own layout then comes on top).
  useLayoutEffect(() => {
    if (ref.current && (!props.page || start > 0)) sync(ref.current, max);
  });
  useEffect(() => {
    // (going idle it is measured once more: back to the top)
    if (ref.current && props.page && !(idle && slept.current)) sync(ref.current, max);
    slept.current = idle;
  });
  // Content that changes on its own (a pane whose rows arrive later) is measured again, once for
  // all the changes before a frame: each measuring lays the whole area out.
  useEffect(() => {
    if (idle || typeof MutationObserver === "undefined") return;
    const area = ref.current as HTMLElement;
    const content = (area.firstElementChild as HTMLElement).firstElementChild as HTMLElement;
    let due = 0;
    const watch = new MutationObserver(() => {
      due =
        due ||
        requestAnimationFrame(() => {
          due = 0;
          sync(area, most.current);
        });
    });
    watch.observe(content, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      cancelAnimationFrame(due);
    };
  }, [idle]);
  const [rest, setRest] = useState(false);
  useEffect(
    () =>
      props.page && !idle
        ? atRest(() => {
            setRest(true);
          })
        : undefined,
    [props.page, idle]
  );
  // As the area goes, its items leave one by one and the focus lands on each that is left: it does
  // not follow the focus any more, or a page on its way out hides the bar and the picture of the next.
  // (Preact undoes an area before its items)
  useLayoutEffect(() => {
    const v = (ref.current as HTMLElement).firstElementChild as HTMLElement;
    return () => {
      v.removeAttribute("data-scroll");
    };
  }, []);
  const b = props.bleed ?? 0;
  return (
    <div ref={ref} class="os-sa">
      <div
        class={bare ? undefined : "os-sa-v" + (props.page ? " pg" : "") + (rest ? " rest" : "")}
        data-scroll={bare ? undefined : "1"}
        data-bleed={String(b)}
        data-page={props.page && !bare ? "1" : undefined}
        data-hint={props.hint}
        // (from here on as `sync` leaves an area with nothing below, which most are: it then
        // changes nothing, and the area is laid out once as it opens, not twice)
        data-off={String(start)}
        data-end="1"
        style={
          bare
            ? undefined
            : {
                margin: "-" + String(b) + "px",
                padding: String(b) + "px",
                maxHeight: String(max + 2 * b) + "px"
              }
        }
      >
        <div
          class="os-sa-c"
          style={start > 0 ? { transform: "translateY(" + String(-start) + "px)" } : undefined}
        >
          {props.children}
        </div>
        {props.page && !idle
          ? [<i key="t" class="os-sa-e t" />, <i key="b" class="os-sa-e b" />]
          : null}
      </div>
      {props.hint || idle ? null : (
        <div class="os-more" data-layer="1" style={{ visibility: "hidden" }}>
          <Icon name="more" size={26} />
          <span>{t("common.moreBelow")}</span>
        </div>
      )}
    </div>
  );
}
function focusedEl(engine: Focus): HTMLElement | null {
  const id = engine.current();
  return id === null ? null : document.getElementById("f-" + id);
}

/** An item's top and bottom in the content of its area `v`. */
function spanOf(el: HTMLElement, v: HTMLElement): { top: number; bottom: number } {
  const content = v.firstElementChild as HTMLElement;
  const k = v.getBoundingClientRect().height / (v.offsetHeight || 1);
  const top = (el.getBoundingClientRect().top - content.getBoundingClientRect().top) / k;
  // (the content starts under the viewport's own padding, its bleed)
  return { top: top, bottom: top + el.offsetHeight + Number(v.getAttribute("data-bleed")) };
}

/** The item is taller than its area, and part of it is still hidden that way. */
function goesOn(el: HTMLElement, v: HTMLElement, dir: Dir): boolean {
  if (el.offsetHeight <= v.clientHeight) return false;
  const { top, bottom } = spanOf(el, v);
  return dir === "down" ? bottom > offsetOf(v) + v.clientHeight : top < offsetOf(v);
}

/**
 * Up/Down inside an area: scrolls it instead of moving focus when the focused item goes on that
 * way (a long text), or when the next item that way is not in the area and content lies that way. Returns true when it scrolled (the key is used up).
 */
export function scrollFirst(engine: Focus, dir: Dir): boolean {
  if (dir !== "up" && dir !== "down") return false;
  const el = focusedEl(engine);
  const v = el ? viewportOf(el) : null;
  if (!v) return false;
  const off = offsetOf(v);
  const next = engine.peek(dir);
  const nextEl = next === null ? null : document.getElementById("f-" + next);
  if (nextEl && v.contains(nextEl) && !(el && goesOn(el, v, dir))) return false;
  const to = off + (dir === "down" ? 1 : -1) * Math.round(v.clientHeight * STEP);
  place(v, to);
  return offsetOf(v) !== off;
}

/** Scrolls the area holding `el` so `el` is in view, `to` px from where it is now (it glides there). */
function reveal(el: HTMLElement, to = 0): void {
  const v = el.closest<HTMLElement>(AREA);
  if (!v?.firstElementChild) return;
  const now = spanOf(el, v);
  const top = now.top + to;
  const bottom = now.bottom + to;
  const off = offsetOf(v);
  // (a page that fades at the fold: clear of it, or the fade takes the ring's lower edge)
  const room = v.matches(PAGE) ? PAGE_FOLD + 4 : MARGIN;
  if (v.matches(PAGE) && bottom + room <= v.clientHeight) place(v, 0);
  else if (top - BELOW < off) place(v, top - BELOW);
  // (an item nearly as tall as the area is in view whole before its fold room; one taller than
  // the area keeps its top, its heading, in view)
  else if (bottom + BELOW > off + v.clientHeight) {
    const whole = bottom - v.clientHeight;
    const keep =
      whole <= top + Number(v.getAttribute("data-bleed"))
        ? Math.max(top - MARGIN, whole)
        : top - MARGIN;
    place(v, Math.min(bottom + BELOW - v.clientHeight, keep));
  }
}

/** Scrolls the focused item into view: it came, it grew, or it glides on by `to` px. */
export function showFocused(engine: Focus, to = 0): void {
  const el = focusedEl(engine);
  if (el) reveal(el, to);
}

/** Keeps the focused item in view; returns the remover. */
export function followFocus(engine: Focus): () => void {
  return engine.onChange(() => {
    showFocused(engine);
  });
}
