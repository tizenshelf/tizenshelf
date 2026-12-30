// SPDX-License-Identifier: GPL-3.0-only
// The plate under one item of a row (a tab of the bar, a choice), which glides to the next one.

import { h, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { addCss } from "./css";
import { focus } from "./focus";
import { focusAt } from "./focusable";
import { ev, move } from "./tokens";

/** The straight part is drawn this wide and scaled to its place. */
const PART = 100;

addCss(
  // its two round ends and the part between them, each a layer that only moves
  ".pl>i{position:absolute;top:0;opacity:0;will-change:transform;transition:" +
    move("transform", 280) +
    "}.pl{position:absolute;width:0}.pl-f>i{background:" +
    ev.text +
    "}" +
    // the words change as the plate has come under them
    ".gl>.os-tab,.gl>.tg-c,.gl>.tg-c b{transition:color 0s 60ms}.gl>.os-tab i{transition:background-color 0s 60ms}" +
    "@media (prefers-reduced-motion:reduce){.pl>i{transition-duration:0s}}"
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
 * Puts the plate `kind` of `box` under `item`, a child of the box; null: it goes. It comes in its
 * place in one frame, and glides only from one item to another.
 */
function putPlate(box: HTMLElement, kind: string, item: HTMLElement | null): boolean {
  const el = box.querySelector<HTMLElement>(".pl-" + kind);
  if (!el) return false;
  const was = el.getAttribute("data-at") ?? "";
  const now = item?.id ?? "";
  const parts = Array.from(el.children) as HTMLElement[];
  if (now !== was) el.setAttribute("data-at", now);
  if (!item) {
    parts.forEach((part) => {
      part.style.opacity = "0";
    });
    return false;
  }
  const x = item.offsetLeft;
  const w = item.offsetWidth;
  const r = item.offsetHeight / 2;
  const to = [
    "translateX(" + String(x) + "px)",
    "translateX(" + String(x + w - 2 * r) + "px)",
    "translateX(" + String(x + r) + "px) scaleX(" + String((w - 2 * r) / PART) + ")"
  ];
  const glides = was !== "" && was !== now;
  parts.forEach((part, i) => {
    // (the same item again: a glide on its way to it goes on)
    if (part.style.transform !== to[i]) {
      part.style.transition = glides ? "" : "none";
      part.style.transform = to[i];
    }
    part.style.opacity = "1";
  });
  return glides;
}

/**
 * A row's box with the plates "f", under the item that has the focus, and "s", under the `chosen`
 * one. `drawn`: changes when the items or their widths do.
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
    const glides = putPlate(el, "f", child(focusAt()));
    const on = / gl( |$)/.test(el.className);
    if (glides !== on)
      el.className = el.className.replace(/ gl(?= |$)/, "") + (glides ? " gl" : "");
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
