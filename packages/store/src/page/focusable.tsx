// SPDX-License-Identifier: GPL-3.0-only
// <Focusable>: a box that registers with the focus engine and shows the focus state.
//
//   <Focusable id="home-install" group="home-actions" initial onSelect={install} class="os-btn pri">...</Focusable>
//
// It measures its own layout box (offset based, so the focus lift's scale does not change it) after
// every render, registers with the page's `focus`, and carries class "f" while focused. The visual
// of "f" comes from the class that uses Focusable (button, tile, row: see css.ts). Unmounting
// unregisters it, and focus then moves to the nearest item (focus.ts). While focused, every
// marquee label inside it (<Label>, class "os-mq") whose text does not fit scrolls to its end and
// back, so a label cut short with an ellipsis at rest can still be read in full.

import { h, type ComponentChildren, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { focus, type Rect } from "./focus";

export interface FocusableProps {
  id: string;
  group?: string;
  initial?: boolean;
  /** Entering the group lands here until another of its items has had focus. */
  remembered?: boolean;
  onSelect?: () => void;
  class: string;
  style?: Record<string, string | number>;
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

/** Pause before a label starts to move and at each end, in ms; speed in px per second. */
const MARQUEE = { wait: 900, hold: 1500, speed: 60 };

/** Starts the marquee of one label if its text does not fit; returns the stopper. */
function marquee(el: HTMLElement): () => void {
  const span = el.firstElementChild as HTMLElement | null;
  const room = el.scrollWidth - el.clientWidth;
  if (!span || room <= 1) return () => undefined;
  const rtl = getComputedStyle(el).direction === "rtl";
  const ms = Math.max(1000, Math.round((room / MARQUEE.speed) * 1000));
  let timer: ReturnType<typeof setTimeout>;
  const go = (): void => {
    span.style.transition = "transform " + String(ms) + "ms linear";
    span.style.transform = "translateX(" + String(rtl ? room : -room) + "px)";
    timer = setTimeout(back, ms + MARQUEE.hold);
  };
  const back = (): void => {
    span.style.transition = "none";
    span.style.transform = "";
    timer = setTimeout(go, MARQUEE.hold);
  };
  el.className += " run";
  timer = setTimeout(go, MARQUEE.wait);
  return () => {
    clearTimeout(timer);
    el.className = el.className.replace(/ run\b/g, "");
    span.style.transition = "none";
    span.style.transform = "";
  };
}

export function useFocused(id: string): boolean {
  const [on, setOn] = useState(focus.current() === id);
  useEffect(() => {
    setOn(focus.current() === id);
    return focus.onChange((now) => {
      setOn(now === id);
    });
  }, [id]);
  return on;
}

export function Focusable(props: FocusableProps): VNode {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useFocused(props.id);
  const select = useRef(props.onSelect);
  select.current = props.onSelect;
  useEffect(() => {
    if (ref.current)
      focus.register(props.id, layoutRect(ref.current), {
        group: props.group,
        initial: props.initial,
        remembered: props.remembered,
        onSelect: () => {
          if (select.current) select.current();
        }
      });
  });
  useEffect(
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
      style={props.style}
    >
      {props.children}
    </div>
  );
}
