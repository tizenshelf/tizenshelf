// SPDX-License-Identifier: GPL-3.0-only
// A row (or a list) whose parts change: one that stays glides from its old place to its new one, one that
// leaves fades where it stood, and one that comes fades in. Nothing goes in one frame: words that change
// fade out as the new ones fade in, and a button has one plate, which takes its new size on the way.
// Only layers move and fade.

import { h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { addCss } from "./css";
import { isRtl } from "./i18n";
import { ev } from "./tokens";

export const GLIDE_MS = 360;
/** Everything stands this long: the first frame draws the new parts, and takes longer than one. */
export const START_MS = 50;
const OUT_MS = 140;
const IN_MS = 220;
const WAIT_MS = START_MS + 60;
/** A part that goes further than this many of its own heights would cross the others: it fades. */
const FAR = 1.5;

const fades = (name: string, ms: number, fill: string): string =>
  "{animation:" + [name, String(ms) + "ms", ev.fadeEase, fill].join(" ") + "}";
const each = (name: string, sides: string[]): string =>
  ["." + name + ".one"].concat(sides.map((side) => "." + name + ":not(.one)" + side)).join(",");
addCss(
  "@keyframes mv-in{from{opacity:0}}@keyframes mv-out{to{opacity:0}}" +
    // (a button's words and its plate, each on its own: the box holds layers; "one" is words alone)
    each("mv-in", [">*", ":after"]) +
    fades("mv-in", IN_MS, String(WAIT_MS) + "ms backwards") +
    each("mv-out", [">*", ":before", ":after"]) +
    fades("mv-out", OUT_MS, String(START_MS) + "ms forwards") +
    // under the buttons that glide over it
    ".mv{position:relative;z-index:0}.mv-out{position:absolute!important;top:0;margin:0!important;z-index:-1!important}.os-btn>.mv-out{z-index:0!important}" +
    // the plate on its way stands for the button's own
    ".mv-plate{position:absolute;z-index:-1;margin:0!important;border-radius:" +
    String(ev.radius.button) +
    "px}.os-btn.mv-sized:before{opacity:0}.os-btn.mv-sized:after{visibility:hidden}" +
    "@media (prefers-reduced-motion:reduce){.mv-in,.mv-in>*,.mv-in:after{animation:none!important}}"
);

interface Box {
  x: number;
  y: number;
  w: number;
}
interface Copy extends Box {
  el: HTMLElement;
  words: string | null;
  color: string;
  copy: HTMLElement;
}
interface Stood extends Copy {
  /** How far it still was from its place. */
  off: number;
  down: number;
  inner: Copy[];
}

const nameOf = (el: HTMLElement): string =>
  el.id || el.getAttribute("data-k") || el.className.split(" ")[0];
const parts = (box: HTMLElement): HTMLElement[] =>
  (Array.from(box.children) as HTMLElement[]).filter(
    (el) => !/\bmv-(out|plate)\b/.test(el.className)
  );
const isButton = (el: HTMLElement): boolean => /\bos-btn\b/.test(el.className);

const copied = (el: HTMLElement, color: string): Copy => ({
  el: el,
  x: el.offsetLeft,
  y: el.offsetTop,
  w: el.offsetWidth,
  words: el.textContent,
  color: color,
  copy: el.cloneNode(true) as HTMLElement
});

function stood(el: HTMLElement): Stood {
  const { transform, color } = getComputedStyle(el);
  // (one that has a place of its own by transform is not moved here)
  const css = el.style.transform ? "" : transform;
  const moved = (/matrix\(([^)]+)\)/.exec(css)?.[1] ?? "").split(",").map(Number);
  return {
    ...copied(el, color),
    off: moved[4] || 0,
    down: moved[5] || 0,
    inner: parts(el).map((words) => copied(words, color))
  };
}

/** How far a part that stands at `now` is from where it was, by the edge that lines begin at. */
export function comesFrom(
  was: { x: number; w: number; off: number },
  now: { x: number; w: number },
  rtl: boolean
): number {
  return rtl ? was.x + was.w - now.x - now.w + was.off : was.x - now.x + was.off;
}

/** Leaves the copy of what stood there, which fades. */
function fadeOut(box: HTMLElement, old: Copy, off = 0, down = 0): void {
  const { copy } = old;
  [copy].concat(Array.from(copy.querySelectorAll<HTMLElement>("[id]"))).forEach((el) => {
    el.removeAttribute("id");
  });
  // (a copied canvas is empty)
  const drawn = old.el.querySelectorAll("canvas");
  Array.from(copy.querySelectorAll("canvas")).forEach((canvas, i) => {
    canvas.getContext("2d")?.drawImage(drawn[i], 0, 0);
  });
  copy.setAttribute("aria-hidden", "true");
  const words = copy.children.length === 0 || copy.classList.contains("os-mq");
  ["mv-in", "mv-sized", "one"].forEach((name) => {
    copy.classList.remove(name);
  });
  copy.classList.add("mv-out");
  if (words) copy.classList.add("one");
  copy.style.left = String(old.x + off) + "px";
  copy.style.top = String(old.y + down) + "px";
  // (its width is a whole number: a little more, or its last letters end in dots)
  copy.style.width = String(old.w + 1) + "px";
  copy.style.minWidth = "0";
  copy.style.color = old.color;
  box.appendChild(copy);
  setTimeout(() => {
    if (copy.parentNode) copy.parentNode.removeChild(copy);
  }, START_MS + OUT_MS);
}

function fadeIn(part: HTMLElement, words = part.children.length === 0): void {
  // (an icon's className is not a string)
  const names = words ? ["mv-in", "one"] : ["mv-in"];
  names.forEach((name) => {
    part.classList.add(name);
  });
  setTimeout(() => {
    names.forEach((name) => {
      part.classList.remove(name);
    });
  }, IN_MS + WAIT_MS);
}

/** The words in `part` that changed: the old ones fade out as the new ones fade in. */
function change(box: HTMLElement, part: HTMLElement, was: Stood, shift: number): void {
  const now = parts(part);
  const same = now.length === was.inner.length;
  // (in a button they go with it)
  const holds = isButton(part);
  now.forEach((words, i) => {
    if (same && was.inner[i].words === words.textContent) return;
    fadeIn(words, true);
  });
  was.inner.forEach((words, i) => {
    // (an icon has no place of its own to leave a copy at)
    if (!(words.el instanceof HTMLElement)) return;
    if (same && words.words === now[i].textContent) return;
    if (holds) fadeOut(part, words, shift);
    else fadeOut(box, words, was.off, was.down);
  });
}

/** The plate of a button that gets wider or narrower: one plate, from its old size to its new one. */
function resize(part: HTMLElement, was: Stood, w: number, h: number, rtl: boolean): void {
  const lit = /\bf\b/.test(part.className);
  const lift = lit ? ev.lift.button : 1;
  const edge = (width: number): number => ((rtl ? 1 : -1) * width * (lift - 1)) / 2;
  const plate = document.createElement("i");
  plate.className = "mv-plate";
  plate.style.background = lit ? ev.text : ev.fill;
  plate.style[rtl ? "right" : "left"] = String((-w * (lift - 1)) / 2) + "px";
  plate.style.top = String((-h * (lift - 1)) / 2) + "px";
  plate.style.width = String(w * lift) + "px";
  plate.style.height = String(h * lift) + "px";
  plate.style.transformOrigin = rtl ? "100% 0" : "0 0";
  part.appendChild(plate);
  part.className += " mv-sized";
  plate.animate(
    [
      {
        transform:
          "translateX(" + String(edge(was.w) - edge(w)) + "px) scaleX(" + String(was.w / w) + ")"
      },
      { transform: "none" }
    ],
    { duration: GLIDE_MS, delay: START_MS, easing: ev.ease, fill: "both" }
  );
  // the words stay in its middle
  const aside = ((rtl ? -1 : 1) * (was.w - w)) / 2;
  (Array.from(part.children) as HTMLElement[]).forEach((words) => {
    if (words === plate) return;
    const old = /\bmv-out\b/.test(words.className);
    const at = (x: number): Keyframe => ({ transform: "translateX(" + String(x) + "px)" });
    words.animate(old ? [at(0), at(-aside)] : [at(aside), at(0)], {
      duration: GLIDE_MS,
      delay: START_MS,
      easing: ev.ease,
      fill: old ? "both" : "backwards"
    });
  });
  setTimeout(() => {
    if (plate.parentNode) plate.parentNode.removeChild(plate);
    if (!part.querySelector(".mv-plate"))
      part.className = part.className.replace(/ mv-sized\b/g, "");
  }, START_MS + GLIDE_MS);
}

/**
 * A row that moves its parts as `drawn` changes, which names what it shows. Parts are known by
 * their id or `data-k`. `of`: what the row is about; the row of another thing is there at once.
 */
export function Moves(props: {
  class: string;
  drawn: string;
  of?: string;
  children?: ComponentChildren;
}): VNode {
  const { drawn, of } = props;
  const box = useRef<HTMLDivElement>(null);
  const last = useRef({ drawn: drawn, of: of });
  const changes = last.current.drawn !== drawn && last.current.of === of;
  // (read before this drawing reaches the page)
  const before =
    changes && box.current && typeof box.current.animate === "function"
      ? parts(box.current).map(stood)
      : null;
  useLayoutEffect(() => {
    last.current = { drawn: drawn, of: of };
    const el = box.current;
    if (!before || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rtl = isRtl();
    // (every place is read before anything is written)
    const now = parts(el).map((part) => ({
      part: part,
      x: part.offsetLeft,
      y: part.offsetTop,
      w: part.offsetWidth,
      h: part.offsetHeight
    }));
    const stays: Stood[] = [];
    // (a glide asks the browser for its styles: all of them start before the page is written to)
    const writes: (() => void)[] = [];
    now.forEach(({ part, x, y, w, h: tall }) => {
      const was = before.find((b) => nameOf(b.el) === nameOf(part));
      const dy = was ? was.y - y + was.down : 0;
      const changed = was !== undefined && was.words !== part.textContent;
      if (!was || (changed && Math.abs(dy) > FAR * tall)) {
        writes.push(() => {
          fadeIn(part);
        });
        return;
      }
      stays.push(was);
      const dx = comesFrom(was, { x: x, w: w }, rtl);
      if ((dx !== 0 || dy !== 0) && !part.style.transform)
        part.animate(
          [
            { transform: "translate(" + String(dx) + "px," + String(dy) + "px)" },
            { transform: "none" }
          ],
          { duration: GLIDE_MS, delay: START_MS, easing: ev.ease, fill: "backwards" }
        );
      writes.push(() => {
        if (changed && !part.hasAttribute("data-own")) change(el, part, was, rtl ? w - was.w : 0);
        if (isButton(part) && Math.abs(was.w - w) > 2) resize(part, was, w, tall, rtl);
      });
    });
    writes.forEach((write) => {
      write();
    });
    before.forEach((was) => {
      if (!stays.includes(was)) fadeOut(el, was, was.off, was.down);
    });
  }, [drawn, of]);
  return h("div", { ref: box, class: ("mv " + props.class).trim() } as object, props.children);
}
