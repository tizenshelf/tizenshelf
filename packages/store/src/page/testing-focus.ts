// SPDX-License-Identifier: GPL-3.0-only
// How Testing follows the focus: a choice shows its apps once the focus rests on it, a tile puts
// its app in the frame, and the rows near the focus are the ones that are drawn.

import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { afterMove, keysFast } from "./art";
import { afterGlide } from "./plate";
import { focus } from "./focus";
import { focusComing, registerDrawn, registerShown } from "./focusable";
import { GRID } from "./home-tiles";
import { warmTile } from "./room";
import type { Choice, TestApp } from "./testing-model";

/** The rows near the focus are drawn again once a move has ended. */
const SETTLE_MS = 460;

export interface Follow {
  /** The words of the app before go out. */
  out: boolean;
  setOut: (on: boolean) => void;
  /** The field covers the tiles from this one on while they change (null: it does not). */
  veil: number | null;
  /** The row that has the focus, and the one the drawn rows are around. */
  row: number;
  near: number;
  /** From the choices to the first tile, also before a new choice's apps show. */
  enter: () => void;
  /** Puts the page at the tile with this place in the list. */
  toTile: (i: number) => void;
  /** Forgets what waits, and shows things as they are. */
  stop: () => void;
}

const rowOf = (i: number): number => Math.floor(Math.max(0, i) / GRID.cols);

/** How many tiles stay where they are as `next` takes the place of `now`. */
export function sameStart(now: { id: string }[], next: { id: string }[]): number {
  let n = 0;
  while (n < now.length && n < next.length && now[n].id === next[n].id) n += 1;
  return n;
}

/** In the second frame from now: what this one changes has then been drawn. */
export function afterDrawn(f: () => void): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(f);
  });
}

/** The page's next move, in this frame, is no glide. */
export function jump(): void {
  const page = document.querySelector<HTMLElement>(".tg");
  if (!page) return;
  page.style.transition = "none";
  afterDrawn(() => {
    page.style.transition = "";
  });
}

export function useFollow(now: {
  pick: Choice;
  apps: TestApp[];
  /** The app in the frame. */
  at: string;
  /** Its page is open: the focus is not the list's. */
  page: boolean;
  onPick: (choice: Choice) => void;
  appsOf: (choice: Choice) => TestApp[];
  onApp: (id: string) => void;
}): Follow {
  const [out, setOut] = useState(false);
  const [veil, setVeil] = useState<number | null>(null);
  const [row, setRow] = useState(0);
  const [near, setNear] = useState(0);
  const last = useRef({ ...now, row, near });
  last.current = { ...now, row, near };
  const waits = useRef<(() => void) | undefined>(undefined);
  const clear = (): void => {
    waits.current?.();
    waits.current = undefined;
  };
  // the choice whose apps are to come; `lands`: they are entered as they do
  const coming = useRef<Choice | null>(null);
  const lands = useRef(false);
  /** Runs `f` for the item the focus came to, unless it moves on first. */
  const later = (f: () => void, wait = afterMove): void => {
    clear();
    waits.current = wait(f);
  };
  const stop = (): void => {
    clear();
    coming.current = null;
    setVeil(null);
    setOut(false);
  };
  const toFirst = (): void => {
    const { apps, pick } = last.current;
    focus.set(apps.length > 0 ? "tg-t-" + apps[0].id : "tg-c-" + pick);
  };
  const enter = (): void => {
    const to = coming.current;
    if (to === null) {
      toFirst();
      return;
    }
    lands.current = true;
    stop();
    last.current.onPick(to);
  };
  useLayoutEffect(() => {
    if (!lands.current) return;
    lands.current = false;
    // (the tiles of the choice before gave the focus on as they went, to a choice at last)
    stop();
    registerDrawn();
    toFirst();
  }, [now.pick]);
  // Apps came in before the tile with the focus, or left: the page goes where the tile now stands,
  // in the same drawing (its new row may not have been drawn yet, and the focus would be lost).
  const list = now.apps.map((a) => a.id).join();
  const listed = useRef({ pick: now.pick, list: list });
  const here = focus.current() ?? "";
  let place = { row: row, near: near };
  if (listed.current.list !== list && listed.current.pick === now.pick && !now.page) {
    const all = here === "tg-all";
    const i = all ? now.apps.length : now.apps.findIndex((a) => "tg-t-" + a.id === here);
    if (i >= 0) place = { row: rowOf(i), near: rowOf(i) };
  }
  useLayoutEffect(() => {
    listed.current = { pick: now.pick, list: list };
    if (place.row === row) return;
    jump();
    setRow(place.row);
    setNear(place.near);
  }, [now.pick, list]);
  useLayoutEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onChoice = (to: Choice): void => {
      const { appsOf, apps } = last.current;
      setRow(0);
      setNear(0);
      if (to === last.current.pick) {
        // (from its own tiles: the app that was just reached still comes into the frame)
        if (coming.current !== null) stop();
        return;
      }
      clear();
      coming.current = to;
      // (the words stay where the same app comes first)
      setOut(keysFast() && (appsOf(to)[0] as TestApp | undefined)?.id !== last.current.at);
      if (keysFast()) setVeil(sameStart(apps, appsOf(to)));
      later(() => {
        stop();
        last.current.onPick(to);
      }, afterGlide);
    };
    const onTile = (id: string): void => {
      const c = last.current;
      const next = c.apps.find((a) => a.id === id.slice(5));
      const to = rowOf(next ? c.apps.indexOf(next) : c.apps.length);
      setRow(to);
      if (settle !== undefined) clearTimeout(settle);
      // (a held key does not outrun the rows that are drawn)
      if (Math.abs(to - c.near) > 1) setNear(to);
      else
        settle = setTimeout(() => {
          setNear(to);
        }, SETTLE_MS);
      if (!next || next.id === c.at) {
        stop();
        return;
      }
      clear();
      setVeil(null);
      // (the page comes back up to the frame with this app in it, not with the one before)
      if (to !== c.row) {
        setOut(false);
        c.onApp(next.id);
        return;
      }
      setOut(keysFast());
      warmTile(next.entry);
      later(() => {
        last.current.onApp(next.id);
        setOut(false);
      });
    };
    const off = focus.onChange((id) => {
      if (id === null || last.current.page) return;
      if (id.startsWith("tg-c-")) onChoice(id.slice(5) as Choice);
      else if (/^tg-(t-|all$)/.test(id)) {
        // (a quick press: the tile is one of the choice before)
        if (coming.current !== null) {
          enter();
          return;
        }
        onTile(id);
      }
    });
    return () => {
      off();
      clear();
      if (settle !== undefined) clearTimeout(settle);
    };
  }, []);
  return {
    out: out,
    setOut: setOut,
    veil: veil,
    row: place.row,
    near: place.near,
    enter: enter,
    toTile: (i) => {
      setRow(rowOf(i));
      setNear(rowOf(i));
    },

    stop: stop
  };
}

/**
 * One set of items at a time has the keys: the list's (""), a page's, a question's. They change in
 * the same turn as the drawing, so no key finds the focus on nothing. Returns where to put the item
 * that the next change lands on; without one, the bar keeps the focus if it has it.
 */
export function useLayer(layer: string): { current: string | null } {
  const land = useRef<string | null>(null);
  const last = useRef(layer);
  // (read before the items of the last layer go: the focus then moves to what is left)
  const here = focus.current();
  useLayoutEffect(() => {
    if (last.current === layer) return;
    last.current = layer;
    const to = land.current ?? (here?.startsWith("rail-") ? here : null);
    land.current = null;
    focus.clear();
    focusComing(to);
    registerDrawn();
    registerShown();
    if (to === null || !focus.set(to)) focus.restore(layer === "" ? "tg-choices" : "tg-acts");
    focusComing(null);
  }, [layer]);
  return land;
}
