// SPDX-License-Identifier: GPL-3.0-only
// A grid of cards that shows only the rows near the focus. Every card is three layers for good, and
// each frame of a move costs the TV time for every layer there is, in sight or not: with 80 apps
// the frames came late. A hidden card has no layers, and keeps its place and its drawing.

import { useLayoutEffect, useRef } from "preact/hooks";
import { nextPart } from "./next-part";
import { ev } from "./tokens";

/** Rows shown on each side of the focus; so many that it has left stay while the page moves on. */
const NEAR = 2;
const LEFT = 6;

/** `row`: the row with the focus; the box's first card is in the row `from`. */
export function useInSight(
  box: { current: HTMLElement | null },
  cols: number,
  row: number,
  from = 0
): void {
  // the rows shown now
  const shown = useRef<[number, number]>([row, row]);
  const show = (first: number, last: number): void => {
    shown.current = [first, last];
    const cards = box.current?.querySelectorAll<HTMLElement>(".hm-card") ?? [];
    for (let i = 0; i < cards.length; i += 1) {
      const at = from + Math.floor(i / cols);
      const to = at < first || at > last ? "hidden" : "";
      if (cards[i].style.visibility !== to) cards[i].style.visibility = to;
    }
  };
  // (after each drawing: a new card is hidden before its first frame)
  useLayoutEffect(() => {
    const [first, last] = shown.current;
    // what the page moves to is there; what it leaves goes once it has arrived
    show(
      Math.max(row - LEFT, Math.min(first, row - 1)),
      Math.min(row + LEFT, Math.max(last, row + 1))
    );
  });
  useLayoutEffect(() => {
    // the row after the next, off the frame still, in a frame of its own
    const cancel = nextPart(() => {
      const [first, last] = shown.current;
      show(Math.min(first, row - NEAR), Math.max(last, row + NEAR));
    });
    const rest = setTimeout(() => {
      show(row - NEAR, row + NEAR);
    }, ev.ms.scroll + 40);
    return () => {
      cancel();
      clearTimeout(rest);
    };
  }, [row]);
}
