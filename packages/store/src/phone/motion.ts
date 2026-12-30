// SPDX-License-Identifier: GPL-3.0-only
// How things move on the phone page: only transform and opacity, by the browser's own animations. A
// new move starts from where the thing stands at that moment, so a second touch takes over at once.
// A phone that asks for less motion gets fades of at most 160 ms, and everything is in its place at
// once.

/** Out: a thing arrives. */
export const OUT = "cubic-bezier(.16,1,.3,1)";
/** A fade, and a thing that leaves. */
export const SOFT = "cubic-bezier(.4,0,.2,1)";

export interface Pose {
  x?: number;
  y?: number;
  /** To the right by this share of the thing's own width. */
  across?: number;
  /** The scale. */
  s?: number;
  /** The opacity. */
  o?: number;
}
interface Options {
  ease?: string;
  delay?: number;
  from?: Pose;
  /** The move shows a real share, not an ornament: it stays with less motion. */
  real?: boolean;
  /** When the thing stands there; not when another move took over. */
  end?: () => void;
}
interface Moving {
  pose: Required<Pose>;
  move?: Animation;
  fade?: Animation;
}

const REST = { x: 0, y: 0, across: 0, s: 1, o: 1 };
const all = new WeakMap<Element, Moving>();

export const lessMotion = (): boolean => matchMedia("(prefers-reduced-motion:reduce)").matches;

const transformOf = (p: Required<Pose>): string =>
  `translate(calc(${String(p.x)}px + ${String(p.across * 100)}%),${String(p.y)}px) scale(${String(p.s)})`;

/** Moves `el` to `to` in `ms`; what `to` does not name goes on as it was. */
export function go(el: HTMLElement | null, to: Pose, ms: number, options: Options = {}): void {
  if (!el) return;
  const known = all.get(el);
  const thing: Moving = known ?? { pose: REST };
  all.set(el, thing);
  const less = lessMotion();
  const { from, delay = 0, ease = OUT } = options;
  const was = { ...thing.pose, ...from };
  thing.pose = { ...thing.pose, ...to };
  const run = (frames: Keyframe[], time: number, easing: string): Animation | undefined =>
    time + delay > 0
      ? el.animate(frames, { duration: time, delay, easing, fill: "backwards" })
      : undefined;
  const moves = [to.x, to.y, to.s, to.across].some((one) => one !== undefined);
  let last: Animation | undefined;
  if (to.o !== undefined) {
    const start = from?.o === undefined && thing.fade ? getComputedStyle(el).opacity : was.o;
    thing.fade?.cancel();
    el.style.opacity = String(to.o);
    last = run([{ opacity: start }, { opacity: to.o }], less ? Math.min(ms, 160) : ms, ease);
    thing.fade = last;
  }
  if (moves) {
    const moved = from && (from.x ?? from.y ?? from.s ?? from.across) !== undefined;
    const start = !moved && thing.move ? getComputedStyle(el).transform : transformOf(was);
    thing.move?.cancel();
    const end = (el.style.transform = transformOf(thing.pose));
    thing.move =
      less && !options.real ? undefined : run([{ transform: start }, { transform: end }], ms, ease);
    last = thing.move ?? last;
  }
  if (!options.end) return;
  if (last) last.onfinish = options.end;
  else options.end();
}
