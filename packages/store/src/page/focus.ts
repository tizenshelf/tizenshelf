// SPDX-License-Identifier: GPL-3.0-only
// The spatial focus engine: pure logic over rectangles, no DOM.
//
// Items register an id and a rect (screen px). `move(dir)` picks the nearest item in that direction,
// preferring items that overlap the current one on the other axis (so Down from a tile lands on the
// tile below, not a diagonal neighbour). Groups remember their last focused item: moving into a
// group other than the current one lands on its remembered item (the row you left). When the
// focused item unregisters (list emptied, row moved) focus lands on the nearest remaining item,
// preferring its own group and never the top bar while anything else is left. Left or Right at the end
// of a row (an item with others of its group beside it) stays put. Inside a scroll area Up and Down
// go row by row: every row gets its turn, also one that lies to the side.

import { isRtl } from "./i18n";
export type Dir = "up" | "down" | "left" | "right";
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface FocusOptions {
  /** Row / column / pane the item belongs to; used for memory. */
  group?: string;
  /** Takes focus when nothing is focused yet. */
  initial?: boolean;
  /** Where moving into its group lands until another item of the group has had focus (the rail's current section); an item that becomes it takes over. */
  remembered?: boolean;
  /** Called by `select()` (the Enter key) while this item is focused. */
  onSelect?: () => void;
  /** The scroll area or the rows of keys it is in (its element): Up and Down leave no row of it out. */
  area?: object | null;
  /** The group Up enters from here, whatever lies above (its remembered item, else its first). */
  up?: string;
  /** Its group is one row: Left and Right stay in it, also when it holds a single item. */
  row?: boolean;
  /** Up and Down between two items that have it keep the column: the item lined up, not the row's remembered one. */
  column?: boolean;
}
export interface Focus {
  /** Registers or updates an item (call again when its rect changes). */
  register(id: string, rect: Rect, options?: FocusOptions): void;
  unregister(id: string): void;
  /** Moves focus; returns the new id, or null when nothing lies that way (focus stays). */
  move(dir: Dir): string | null;
  /** Where `move(dir)` would go, without moving; null when nothing lies that way. */
  peek(dir: Dir): string | null;
  current(): string | null;
  /** Whether `id` is registered. */
  has(id: string): boolean;
  /** Focuses `id` if registered. */
  set(id: string): boolean;
  /** Focuses the remembered item of `group`, else its first; returns the id or null. `pane`: as a move into a pane does. */
  restore(group: string, pane?: boolean): string | null;
  /** The next move into `group` lands on `id`, whatever of the group had the focus last. */
  remember(group: string, id: string): void;
  /** Runs the focused item's onSelect; false when there is none. */
  select(): boolean;
  /** Forget everything (screen change). */
  clear(): void;
  onChange(listener: (id: string | null) => void): () => void;
  /** Tells every listener where the focus is, again: for those that began to listen after it got there. */
  repeat(): void;
}

interface Item {
  id: string;
  rect: Rect;
  options: FocusOptions;
  order: number;
}

function centre(r: Rect): { x: number; y: number } {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}
function overlap(a: Rect, b: Rect, vertical: boolean): number {
  return vertical
    ? Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
    : Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
}

/** Whether two boxes stand side by side: half the lower one's height or more is shared (boxes that
 * only touch, or overlap by a rounded pixel, are two rows). */
function beside(a: Rect, b: Rect): boolean {
  return overlap(a, b, false) > Math.min(a.h, b.h) / 2;
}

/** Where a pane is entered: its remembered item, else the first from the top. */
function topOf(among: Item[]): Item {
  return among.sort(
    (a, b) =>
      Number(b.options.remembered === true) - Number(a.options.remembered === true) ||
      a.rect.y - b.rect.y ||
      (a.rect.x - b.rect.x) * (isRtl() ? -1 : 1)
  )[0];
}

/** The items of the nearest row above or below `from`; none when nothing lies that way. */
function nextRow(from: Rect, among: Item[], down: boolean): Item[] {
  const edge = (r: Rect): number => (down ? r.y : -r.y - r.h);
  const past = among
    .filter(
      (item) =>
        !beside(from, item.rect) && (down ? item.rect.y > from.y : edge(item.rect) > edge(from))
    )
    .sort((a, b) => edge(a.rect) - edge(b.rect));
  return past.filter((item) => item === past[0] || beside(past[0].rect, item.rect));
}

/** Score of `to` as a target from `from` in `dir` (lower is better), or null when not in that direction. */
function score(from: Rect, to: Rect, dir: Dir): number | null {
  const a = centre(from);
  const b = centre(to);
  const vertical = dir === "up" || dir === "down";
  const along = vertical
    ? dir === "down"
      ? b.y - a.y
      : a.y - b.y
    : dir === "right"
      ? b.x - a.x
      : a.x - b.x;
  if (along <= 0) return null;
  // From a wide item over a row of narrower ones (a full-width row over a grid), the row's first
  // item at the start edge, not the one under the middle
  const spans = vertical && from.w > to.w && to.x >= from.x && to.x + to.w <= from.x + from.w;
  const across = spans
    ? isRtl()
      ? from.x + from.w - (to.x + to.w)
      : to.x - from.x
    : Math.abs(vertical ? b.x - a.x : b.y - a.y);
  // Items that share the other axis win over every item that does not.
  return (overlap(from, to, vertical) > 0 ? 0 : 1e6) + along + across * 2;
}

export function createFocus(): Focus {
  const items: Record<string, Item> = {};
  const memory: Record<string, string> = {};
  const listeners: ((id: string | null) => void)[] = [];
  let order = 0;
  let current: string | null = null;
  let lastRect: Rect | null = null;

  const list = (): Item[] => Object.keys(items).map((id) => items[id]);
  const setCurrent = (id: string | null): void => {
    if (id === current) return;
    current = id;
    if (id !== null) {
      const item = items[id];
      lastRect = item.rect;
      if (item.options.group !== undefined) memory[item.options.group] = id;
    }
    listeners.slice().forEach((listener) => {
      listener(id);
    });
  };
  const nearest = (rect: Rect, among: Item[]): Item | null => {
    const c = centre(rect);
    let best: Item | null = null;
    let bestD = Infinity;
    among.forEach((item) => {
      const p = centre(item.rect);
      const d = (p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y);
      if (d < bestD) {
        best = item;
        bestD = d;
      }
    });
    return best;
  };

  /**
   * The end of a row: Left or Right past a row's last item stays, rather than jumping on a
   * diagonal to another row (Left from a shelf's first card is not the hero's button above it).
   */
  const endsRow = (from: Item): boolean =>
    from.options.row === true ||
    list().some(
      (item) =>
        item.id !== from.id &&
        item.options.group !== undefined &&
        item.options.group === from.options.group &&
        beside(from.rect, item.rect)
    );

  /** The item `move(dir)` lands on from `here` (a group's remembered item when entering it). */
  const targetOf = (here: string, dir: Dir): string | null => {
    const from = items[here];
    const up = dir === "up" ? from.options.up : undefined;
    if (up !== undefined) {
      const remembered = memory[up] as string | undefined;
      if (remembered !== undefined && remembered in items) return remembered;
      const first = list()
        .filter((item) => item.options.group === up)
        .sort((a, b) => a.order - b.order)[0] as Item | undefined;
      if (first) return first.id;
    }
    const vertical = dir === "up" || dir === "down";
    const area = from.options.area;
    let among = list().filter(
      (item) =>
        item.id !== here &&
        // the top bar is above: Left and Right never climb to it
        (vertical ||
          item.options.group !== "rail" ||
          from.options.group === "rail" ||
          overlap(from.rect, item.rect, false) > 0)
    );
    if (area) {
      const inside = among.filter((item) => item.options.area === area);
      const row = vertical ? nextRow(from.rect, inside, dir === "down") : [];
      // the next row in the area; past its last one, what is above or below the area, never an
      // area at its side; Left and Right, what is beside the item, or the area there
      among =
        row.length > 0
          ? row
          : among.filter((item) =>
              vertical
                ? item.options.area !== area &&
                  (!item.options.area || overlap(from.rect, item.rect, true) > 0)
                : item.options.area !== area || overlap(from.rect, item.rect, false) > 0
            );
    }
    let best: Item | null = null;
    let bestScore = Infinity;
    among.forEach((item) => {
      let s = score(from.rect, item.rect, dir);
      // Neither lined up: stay in the item's own group (the pane's next button, not the list beside it).
      if (s !== null && s >= 1e6 && item.options.group !== from.options.group) s += 1e5;
      if (s !== null && s < bestScore) {
        best = item;
        bestScore = s;
      }
    });
    const target = best as Item | null;
    if (!target) return null;
    if (!vertical && bestScore >= 1e6 && endsRow(from)) return null;
    // Sideways into another area (a pane beside its list): its remembered item, else its first one,
    // so that Down then goes through all of it.
    const other = target.options.area;
    if (!vertical && area && other && other !== area) {
      return topOf(among.filter((item) => item.options.area === other)).id;
    }
    const group = target.options.group;
    const column = vertical && from.options.column === true && target.options.column === true;
    if (group !== undefined && group !== from.options.group && !column) {
      const remembered = Object.prototype.hasOwnProperty.call(memory, group)
        ? items[memory[group]]
        : undefined;
      if (remembered) return remembered.id;
    }
    return target.id;
  };

  return {
    register: function (id, rect, options) {
      const known = Object.prototype.hasOwnProperty.call(items, id);
      const wasRemembered = known && items[id].options.remembered === true;
      items[id] = {
        id: id,
        rect: rect,
        options: options ?? {},
        order: known ? items[id].order : order++
      };
      if (id === current) lastRect = rect;
      const group = options?.group;
      // An item that becomes the remembered one (the rail's tab of the screen now open, the chosen
      // filter) is where its group is entered next, whatever had focus in it before.
      if (
        options?.remembered &&
        group !== undefined &&
        (!wasRemembered || !Object.prototype.hasOwnProperty.call(memory, group))
      ) {
        memory[group] = id;
      }
      if (known) return;
      // First registration only: a rect update must never steal focus back.
      const here = current === null ? undefined : items[current];
      if (options?.initial && !(here?.options.initial ?? false)) setCurrent(id);
      else if (current === null && lastRect === null) setCurrent(id);
    },
    unregister: function (id) {
      if (!Object.prototype.hasOwnProperty.call(items, id)) return;
      const gone = items[id];
      const group = gone.options.group;
      delete items[id];
      if (current !== id) return;
      const rest = list();
      const sameGroup = rest.filter((item) => group !== undefined && item.options.group === group);
      const below = rest.filter((item) => item.options.group !== "rail");
      // the focused item's rect is where focus was: the nearest item takes over. The bar opens the
      // tab that gets the focus, so it is the last resort, and then at the tab that is open
      const pick =
        nearest(gone.rect, sameGroup.length > 0 ? sameGroup : below) ??
        (memory.rail in items ? items[memory.rail] : nearest(gone.rect, rest));
      current = null;
      setCurrent(pick ? pick.id : null);
    },
    move: function (dir) {
      if (current === null) {
        const first = list().sort((a, b) => a.order - b.order)[0] as Item | undefined;
        if (first) setCurrent(first.id);
        return current;
      }
      const target = targetOf(current, dir);
      if (target === null) return null;
      setCurrent(target);
      return current;
    },
    peek: function (dir) {
      return current === null ? null : targetOf(current, dir);
    },
    current: function () {
      return current;
    },
    has: function (id) {
      return Object.prototype.hasOwnProperty.call(items, id);
    },
    set: function (id) {
      if (!Object.prototype.hasOwnProperty.call(items, id)) return false;
      setCurrent(id);
      return true;
    },
    restore: function (group, pane) {
      const inGroup = list()
        .filter((item) => item.options.group === group)
        .sort((a, b) => a.order - b.order);
      const remembered = Object.prototype.hasOwnProperty.call(memory, group)
        ? items[memory[group]]
        : undefined;
      const pick = (pane ? topOf(inGroup) : (remembered ?? inGroup[0])) as Item | undefined;
      if (!pick) return null;
      setCurrent(pick.id);
      return pick.id;
    },
    remember: function (group, id) {
      memory[group] = id;
    },
    select: function () {
      if (current === null) return false;
      const onSelect = items[current].options.onSelect;
      if (!onSelect) return false;
      onSelect();
      return true;
    },
    clear: function () {
      Object.keys(items).forEach((id) => {
        delete items[id];
      });
      Object.keys(memory).forEach((group) => {
        delete memory[group];
      });
      lastRect = null;
      order = 0;
      setCurrent(null);
    },
    repeat: function () {
      listeners.slice().forEach((listener) => {
        listener(current);
      });
    },
    onChange: function (listener) {
      listeners.push(listener);
      return function () {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      };
    }
  };
}

/** The page's one focus engine (tests make their own with createFocus). */
export const focus = createFocus();
