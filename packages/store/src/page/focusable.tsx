// SPDX-License-Identifier: GPL-3.0-only
// <Focusable>: a box that registers with the focus engine and shows the focus state.
//
//   <Focusable id="home-install" group="home-actions" initial onSelect={install} class="os-btn pri">...</Focusable>
//
// It measures its own layout box (offset based, so the focus lift's scale does not change it) after
// every render, registers with the page's `focus`, and carries class "f" while focused. The visual
// of "f" comes from the class that uses Focusable (button, tile, row: see css.ts). Unmounting
// unregisters it, and focus then moves to the nearest item (focus.ts). While focused, every
// marquee label inside it (<Label>, class "os-mq") whose text does not fit pans in a loop, so a
// label cut short with an ellipsis at rest can still be read in full (not under reduced motion).

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { focus, type Rect } from "./focus";
import { nextPart } from "./next-part";

export interface FocusableProps {
  id: string;
  group?: string;
  initial?: boolean;
  /** Entering the group lands here until another of its items has had focus. */
  remembered?: boolean;
  /** The group Up enters from this item (focus.ts). */
  up?: string;
  /** Up and Down keep the column between items that have it (focus.ts). */
  column?: boolean;
  /** Left and Right stay in its group (focus.ts). */
  row?: boolean;
  onSelect?: () => void;
  class: string;
  /** The item is the open or chosen one of its list (a pane's row, the open tab): it never wears
   * the focus plate unless it has the focus (the screens check looks for it). */
  open?: boolean;
  style?: Record<string, string | number>;
  /** What the TV's Voice Guide says for the item, when its words are not enough (a card: name,
   * category, state). Such an item has no role (role=""), so Tizen 3.0 reads no wrong one; an item
   * read by its words is a button. */
  label?: string;
  children?: ComponentChildren;
}

/** The element's box in page pixels from offsets (a transform does not move them). */
export function layoutRect(el: HTMLElement): Rect {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { x: x, y: y, w: el.offsetWidth, h: el.offsetHeight };
}

/**
 * The pan of a label that does not fit, after the TV's own: at rest for `rest` ms, then a copy of
 * the label, `gap` behind it, slides into its place at `speed` px a second, easing in and out over
 * `ramp` ms; then rest again. The text never runs back and never jumps. `fade` px at the edges.
 */
const MARQUEE = { rest: 1000, speed: 100, ramp: 400, fade: 32 };

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Starts the marquee of one label if its text does not fit; returns the stopper. */
function marquee(el: HTMLElement): () => void {
  const span = el.firstElementChild as HTMLElement | null;
  const box = el.clientWidth;
  if (!span || el.scrollWidth - box <= 1 || reducedMotion()) return () => undefined;
  const rtl = getComputedStyle(el).direction === "rtl";
  const copy = span.cloneNode(true) as HTMLElement;
  copy.setAttribute("aria-hidden", "true");
  // set apart from the text's own direction, so it follows the label's: Latin in Arabic too
  copy.style.setProperty("unicode-bidi", "-webkit-isolate");
  copy.style.setProperty("unicode-bidi", "isolate");
  copy.style.setProperty(rtl ? "margin-right" : "margin-left", String(Math.round(box / 4)) + "px");
  span.appendChild(copy);
  el.className += " run";
  // how far the copy starts from the label, in the label's own pixels: the focus lift scales both
  const a = span.getBoundingClientRect();
  const b = copy.getBoundingClientRect();
  const d =
    a.width > 0 ? ((rtl ? a.right - b.right : b.left - a.left) * span.offsetWidth) / a.width : 0;
  const m = MARQUEE;
  const at = (x: number): Keyframe => ({ transform: "translateX(" + String(rtl ? x : -x) + "px)" });
  // the ramps cover half the distance a constant speed would, so the middle runs at `speed`
  const s = (m.speed * m.ramp) / 2000;
  const total = m.rest + (d / m.speed) * 1000 + m.ramp;
  const pan = span.animate(
    [
      at(0),
      Object.assign(at(0), { offset: m.rest / total, easing: "cubic-bezier(.33,0,.67,.33)" }),
      Object.assign(at(s), { offset: (m.rest + m.ramp) / total }),
      Object.assign(at(d - s), {
        offset: (total - m.ramp) / total,
        easing: "cubic-bezier(.33,.67,.67,1)"
      }),
      at(d)
    ],
    { duration: total, iterations: Infinity }
  );
  // The end edge fades the letters; while the text moves, the start edge too.
  const edge = String((m.fade * 100) / box) + "%";
  const end = "linear-gradient(to " + (rtl ? "right" : "left") + ",transparent,#000 " + edge;
  let timer: ReturnType<typeof setTimeout>;
  const mask = (): void => {
    const t = Number(pan.currentTime) % total;
    const moving = t >= m.rest;
    el.style.setProperty(
      "-webkit-mask-image",
      end + (moving ? ",#000 " + String(100 - parseFloat(edge)) + "%,transparent)" : ")")
    );
    timer = setTimeout(mask, (moving ? total : m.rest) - t);
  };
  mask();
  return () => {
    clearTimeout(timer);
    pan.cancel();
    span.removeChild(copy);
    el.className = el.className.replace(/ run\b/g, "");
    el.style.setProperty("-webkit-mask-image", "");
  };
}

let coming: string | null = null;
/**
 * Names the item the focus returns to on a screen about to be drawn (null: it has landed). The
 * item is drawn focused from the start, whatever has the focus until it registers.
 */
export function focusComing(id: string | null): void {
  coming = id;
}
/** Where the focus is, or is about to land. */
export function focusAt(): string | null {
  return coming ?? focus.current();
}

function useFocused(id: string): boolean {
  const [on, setOn] = useState(focusAt() === id);
  // (it listens as soon as it is drawn: the focus a screen opens with shows in its first frame)
  useLayoutEffect(() => {
    setOn(focusAt() === id);
    return focus.onChange((now) => {
      setOn(now === id);
    });
  }, [id]);
  return on;
}

/** The items drawn since the last call, not yet registered. */
let drawn: (() => void)[] = [];
/**
 * Registers the items just drawn, all at once after everything was drawn (their boxes are read
 * in one go, with no write between two reads). Runs by itself before the browser's next task; the
 * Shell calls it before it puts the focus on one of them.
 */
export function registerDrawn(): void {
  const all = drawn;
  drawn = [];
  all.forEach((register) => {
    register();
  });
}

/** Every item on the page now, shown or held: what registers it if the engine does not know it. */
const mounted: { current: () => void }[] = [];
/** Items registered where they stood when their screen was hidden: measured after the next frame. */
let again: (() => void)[] = [];
/**
 * Registers the items the engine does not know that are drawn and shown: those of a screen kept
 * drawn while hidden (Home under an app's page), as it shows again. Each stands where it stood:
 * measuring them lays the whole screen out inside the key press (35 ms on a TV), so that waits
 * until the frame is out.
 */
export function registerShown(): void {
  mounted.forEach((item) => {
    item.current();
  });
  if (again.length > 0) nextPart(measureAgain);
}
function measureAgain(): void {
  const all = again;
  again = [];
  all.forEach((register) => {
    register();
  });
}

export function Focusable(props: FocusableProps): VNode {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useFocused(props.id);
  const select = useRef(props.onSelect);
  select.current = props.onSelect;
  // (a screen kept drawn while hidden has no items until it shows: registerShown)
  const box = useRef<Rect | null>(null);
  const register = (stood?: Rect | null): void => {
    if (ref.current && !ref.current.closest('[data-held="1"]')) {
      box.current = stood ?? layoutRect(ref.current);
      focus.register(props.id, box.current, {
        group: props.group,
        initial: props.initial,
        remembered: props.remembered,
        up: props.up,
        column: props.column,
        row: props.row,
        area: ref.current.closest('[data-scroll="1"],[data-rows]'),
        onSelect: () => {
          if (select.current) select.current();
        }
      });
    }
  };
  // An item the engine does not know (just drawn, or forgotten at a screen change while it stays
  // on screen, as the top bar's tabs) registers as soon as the page is drawn, before the browser
  // takes the next key: a key pressed while a screen opens finds the screen's items there.
  useLayoutEffect(() => {
    if (!focus.has(props.id) && drawn.push(register) === 1)
      void Promise.resolve().then(registerDrawn);
  });
  const known = useRef(register);
  known.current = (): void => {
    if (focus.has(props.id)) return;
    if (box.current) again.push(register);
    register(box.current);
  };
  useLayoutEffect(() => {
    mounted.push(known);
    return () => {
      mounted.splice(mounted.indexOf(known), 1);
    };
  }, []);
  // after every render, once it is painted: its box, which may have moved
  useEffect(() => {
    register();
  });
  // (undone as it was done: a box gone before its first paint leaves no item behind)
  useLayoutEffect(
    () => () => {
      focus.unregister(props.id);
    },
    [props.id]
  );
  useEffect(() => {
    if (!focused || !ref.current) return;
    const stops = Array.prototype.map.call(
      ref.current.querySelectorAll(".os-mq"),
      marquee
    ) as (() => void)[];
    return () => {
      stops.forEach((stop) => {
        stop();
      });
    };
  }, [focused]);
  return (
    <div
      ref={ref}
      id={"f-" + props.id}
      class={props.class + (focused ? " f" : "")}
      data-open={props.open ? "1" : undefined}
      // (role="" is not in the type: it is no role, which Tizen 3.0 reads as the name alone)
      {...({ role: props.label === undefined ? "button" : "" } as object)}
      aria-label={props.label}
      style={props.style}
    >
      {props.children}
    </div>
  );
}
