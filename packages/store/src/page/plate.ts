// SPDX-License-Identifier: GPL-3.0-only
// The plate of a row (the bar's tabs, a choice), which glides from one item to the next. The words
// of the row lie under it and never change as it moves; over it lies a dark copy of them, seen only
// inside the plate.

import { Fragment, h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { addCss } from "./css";
import { focus } from "./focus";
import { focusAt } from "./focusable";
import { nextPart } from "./next-part";
import { ev, move } from "./tokens";

const GLIDE_MS = ev.ms.rest;

/** The straight part is drawn this wide and scaled to its place. */
const PART = 100;

addCss(
  // its two round ends and the part between them, each a layer that only moves
  ".pl>i,.pl-w{opacity:0}.pl>i,.pl-w,.pl-w>div,.pl-w>div>div{position:absolute;top:0;will-change:transform;transition:" +
    move("transform", GLIDE_MS) +
    "}.pl{position:absolute;width:0}.pl-f>i{background:" +
    ev.text +
    "}" +
    // the copy: a box as high as the plate that ends the words at its left edge, in it one that ends them at its
    // right edge, and in that the words, moved back by as much, so that they stand still
    ".pl-w,.pl-w>div,.pl-w>div>div{left:0;right:0;bottom:0}.pl-w,.pl-w>div{overflow:hidden}" +
    ".pl-w>div>div{display:flex}.pl-w .os-tab,.pl-w .tg-c,.pl-w .tg-c b{color:" +
    ev.ink +
    "}.pl-w .os-tab i{background:" +
    ev.ink +
    "}" +
    "@media (prefers-reduced-motion:reduce){.pl>i,.pl-w,.pl-w>div,.pl-w>div>div{transition-duration:0s}}"
);

/** `cls`: "pl-f" or "pl-s" (usePlates). Its ends are half circles. */
export const plate = (cls: string, height: number, top = 0): VNode =>
  h(
    "div",
    { class: "pl " + cls, "aria-hidden": "true", style: { top: top, left: 0 } },
    [height, height, PART].map((w, i) =>
      h("i", {
        key: i,
        // (from the left in every language, as offsetLeft counts)
        style: {
          left: 0,
          width: w,
          height: height,
          borderRadius: i < 2 ? height / 2 : 0,
          transformOrigin: "0 50%"
        }
      })
    )
  );

/**
 * The plate of the focus, after the row's items: `words` are the same items again, without their
 * ids. `inset`: the row's padding.
 */
export const focusPlate = (height: number, words: ComponentChildren, inset = 0): VNode =>
  h(
    Fragment,
    null,
    plate("pl-f", height, inset),
    h(
      "div",
      {
        class: "pl-w",
        "aria-hidden": "true",
        "data-layer": "1",
        style: { top: inset, bottom: inset }
      },
      h("div", null, h("div", { style: { padding: "0 " + String(inset) + "px" } }, words))
    )
  );

/**
 * Runs `show` once the plate that sets off now has arrived; returns its cancel. A TV paints a new
 * screen with the processor that also draws the glide: both at once, and the glide loses frames.
 */
export function afterGlide(show: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = nextPart(() => {
    timer = setTimeout(show, GLIDE_MS);
  });
  return () => {
    cancel();
    if (timer !== undefined) clearTimeout(timer);
  };
}

const px = (n: number): string => "translateX(" + String(n) + "px)";

/**
 * Puts the plate `kind` of `box` at `item`, a child of the box; null: it goes. It comes in its
 * place in one frame, and glides only from one item to another.
 */
function putPlate(box: HTMLElement, kind: string, item: HTMLElement | null): void {
  const el = box.querySelector<HTMLElement>(".pl-" + kind);
  if (!el) return;
  const x = item?.offsetLeft ?? 0;
  const w = item?.offsetWidth ?? 0;
  const row = box.offsetWidth;
  // (the same place again: a glide on its way to it goes on)
  const to = item ? [item.id, x, w, row].join(" ") : "";
  if (to === (el.getAttribute("data-to") ?? "")) return;
  el.setAttribute("data-to", to);
  const was = el.getAttribute("data-at") ?? "";
  const now = item?.id ?? "";
  if (now !== was) el.setAttribute("data-at", now);
  const parts = Array.from(el.children) as HTMLElement[];
  const clip = kind === "f" ? box.querySelector<HTMLElement>(".pl-w") : null;
  const seen = clip ? parts.concat(clip) : parts;
  seen.forEach((part) => {
    part.style.opacity = item ? "1" : "0";
  });
  if (!item) return;
  const r = item.offsetHeight / 2;
  const moves: [Element | null | undefined, string][] = [
    [parts[0], px(x)],
    [parts[1], px(x + w - 2 * r)],
    [parts[2], px(x + r) + " scaleX(" + String((w - 2 * r) / PART) + ")"],
    [clip, px(x)],
    // (z shows nothing. It differs from item to item, also between two as wide: a glide that turns
    // half-way then starts anew here as in the others, and the three stay in step)
    [
      clip?.firstElementChild,
      "translate3d(" +
        String(w - row) +
        "px,0," +
        String(Array.from(box.children).indexOf(item)) +
        "px)"
    ],
    [clip?.firstElementChild?.firstElementChild, px(row - w - x)]
  ];
  const glides = was !== "" && was !== now;
  moves.forEach(([part, transform]) => {
    if (!part) return;
    const { style } = part as HTMLElement;
    style.transition = glides ? "" : "none";
    style.transform = transform;
  });
}

/**
 * A row's box with the plates "f", under the item that has the focus, and "s", under the `chosen`
 * one. `drawn`: changes when the items or their widths do. The box has data-in="1" while the focus
 * is in it.
 */
export function usePlates(
  box: { current: HTMLElement | null },
  drawn: string,
  chosen?: string
): void {
  const at = useRef(chosen);
  at.current = chosen;
  const child = (id: string | null | undefined): HTMLElement | null =>
    Array.from((box.current?.children ?? []) as ArrayLike<HTMLElement>).find(
      (el) => el.id === "f-" + String(id)
    ) ?? null;
  // (while a screen opens the engine empties and fills again: the plate stays where the focus lands)
  const follow = (): void => {
    const el = box.current;
    if (!el) return;
    const item = child(focusAt());
    putPlate(el, "f", item);
    const inside = item ? "1" : "0";
    if (el.getAttribute("data-in") !== inside) el.setAttribute("data-in", inside);
  };
  useLayoutEffect(() => {
    follow();
    return focus.onChange(follow);
  }, []);
  useLayoutEffect(() => {
    if (box.current) putPlate(box.current, "s", child(at.current));
  }, [chosen]);
  const again = (): void => {
    if (box.current) putPlate(box.current, "s", child(at.current));
    follow();
  };
  useLayoutEffect(again, [drawn]);
  // (the font, once it is in, gives the words their widths)
  useLayoutEffect(() => {
    const fonts = (document as Partial<Document>).fonts;
    if (fonts && fonts.status !== "loaded") void fonts.ready.then(again);
  }, []);
}
