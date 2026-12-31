// SPDX-License-Identifier: GPL-3.0-only
// A row (or a list) whose parts change: one that stays glides from its old place to its new one, one that
// leaves fades where it stood, and one that comes fades in. Nothing goes in one frame: words that change
// fade out before the new ones fade in, and a button has one plate, which takes its new size on the way.
// Only layers move and fade.

import { h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { addCss } from "./css";
import { isRtl } from "./i18n";
import { ev } from "./tokens";

export const GLIDE_MS = 360;
/** Everything stands this long: the first frame draws the new parts, and takes longer than one. */
export const START_MS = 50;
const OUT_MS = 100;
const IN_MS = 220;
/** Until the old words are gone: two words never lie over each other. */
const WAIT_MS = START_MS + OUT_MS;

const fades = (name: string, ms: number, fill: string): string =>
  "{animation:" + [name, String(ms) + "ms", ev.fadeEase, fill].join(" ") + "}";
addCss(
  "@keyframes mv-in{from{opacity:0}}@keyframes mv-out{to{opacity:0}}" +
    // (a button's words and its plate, each on its own: the box holds layers; "one" is words alone)
    // (marks are attributes: the page writes a button's class again as the focus comes or goes)
    "[data-mv-in]>*,[data-mv-in]:after" +
    fades("mv-in", IN_MS, String(WAIT_MS) + "ms backwards") +
    ".mv-out.one,.mv-out:not(.one)>*,.mv-out:not(.one):before,.mv-out:not(.one):after" +
    fades("mv-out", OUT_MS, String(START_MS) + "ms forwards") +
    // under the buttons that glide over it
    ".mv{position:relative;z-index:0}.mv-out{position:absolute!important;top:0;margin:0!important;z-index:-1!important}.mv>:not(.mv)>.mv-out{z-index:0!important}" +
    // the plate on its way stands for the button's own
    ".mv-plate{position:absolute;z-index:-1;margin:0!important;border-radius:" +
    String(ev.radius.button) +
    "px}.os-btn[data-mv-sized]:before{opacity:0}.os-btn[data-mv-sized]:after{visibility:hidden}.os-btn[data-mv-same]:before,.os-btn[data-mv-same]:after{transition:none}" +
    "@media (prefers-reduced-motion:reduce){[data-mv-in]>*,[data-mv-in]:after{animation:none!important}}"
);

interface Box {
  x: number;
  y: number;
  w: number;
}
interface Named {
  name: string;
  words: string | null;
  button: boolean;
}
interface Copy extends Box {
  el: HTMLElement;
  words: string | null;
  color: string;
  /** Less than 1 while it still comes. */
  opacity: string;
  copy: HTMLElement;
}
interface Stood extends Copy, Named {
  /** Its words' places are measured from it, not from the row. */
  holds: boolean;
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

const named = (el: HTMLElement): Named => ({
  name: nameOf(el),
  words: el.textContent,
  button: isButton(el)
});

const copied = (el: HTMLElement, { color, opacity }: CSSStyleDeclaration): Copy => ({
  el: el,
  x: el.offsetLeft,
  y: el.offsetTop,
  w: el.offsetWidth,
  words: el.textContent,
  color: color,
  opacity: opacity,
  copy: el.cloneNode(true) as HTMLElement
});

/** `whole`: its words are not looked at. */
function stood(el: HTMLElement, whole = false): Stood {
  const style = getComputedStyle(el);
  const { transform, position } = style;
  // (one that has a place of its own by transform is not moved here)
  const css = el.style.transform ? "" : transform;
  const moved = (/matrix\(([^)]+)\)/.exec(css)?.[1] ?? "").split(",").map(Number);
  return {
    ...copied(el, style),
    ...named(el),
    holds: position !== "static",
    off: moved[4] || 0,
    down: moved[5] || 0,
    inner: whole ? [] : parts(el).map((words) => copied(words, getComputedStyle(words)))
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

interface Way {
  /** Its top before and now, and its height. */
  from: number;
  to: number;
  h: number;
  changed: boolean;
}
/**
 * The parts that glide. One that would go over another fades: of two alike the one that says
 * something else now, then of the rest the smaller (a heading that a row passes).
 */
export function glides(all: Way[]): Way[] {
  const over = (one: Way, other: Way): boolean => (one.from - other.from) * (one.to - other.to) < 0;
  const alike = all.filter(
    (one) => !(one.changed && all.some((other) => other.h === one.h && over(one, other)))
  );
  return alike.filter((one) => !alike.some((other) => other.h > one.h && over(one, other)));
}

/**
 * Where each part stood before. A button is the one that said the same, wherever it is in the row now;
 * any other part, or a button that says something new, is the one of its name, if that is still free.
 */
export function pairs<Was extends Named>(before: Was[], now: Named[]): (Was | undefined)[] {
  const same = now.map(
    (part) => part.button && before.find((was) => was.button && was.words === part.words)
  );
  return now.map(
    (part, i) =>
      same[i] || before.find((was) => was.name === part.name && !same.includes(was)) || undefined
  );
}

/** Leaves in `box` the copy of what stood there, which fades. */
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
  ["data-mv-in", "data-mv-sized"].forEach((name) => {
    copy.removeAttribute(name);
  });
  copy.classList.add("mv-out");
  if (words) {
    copy.classList.add("one");
    copy.style.opacity = old.opacity;
  }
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

function mark(part: HTMLElement, name: string, ms: number): void {
  part.setAttribute(name, "");
  setTimeout(() => {
    part.removeAttribute(name);
  }, ms);
}

function fadeIn(part: HTMLElement, words = part.children.length === 0): void {
  // (words can change again before they are in: each change starts its own)
  if (words) {
    part.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: IN_MS,
      delay: WAIT_MS,
      easing: ev.fadeEase,
      fill: "backwards"
    });
    return;
  }
  mark(part, "data-mv-in", IN_MS + WAIT_MS);
}

/** The words in `part` that changed: the old ones fade out as the new ones fade in. */
function change(part: HTMLElement, was: Stood, shift: number): void {
  const now = parts(part);
  const same = now.length === was.inner.length;
  // (they stay in it: it may be on its way, and what they look like is its style)
  if (!was.holds) part.style.position = "relative";
  now.forEach((words, i) => {
    if (same && was.inner[i].words === words.textContent) return;
    fadeIn(words, true);
  });
  was.inner.forEach((words, i) => {
    // (an icon has no place of its own to leave a copy at)
    if (!(words.el instanceof HTMLElement)) return;
    if (same && words.words === now[i].textContent) return;
    if (was.holds) fadeOut(part, words, shift);
    else fadeOut(part, words, shift - was.x, -was.y);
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
  part.setAttribute("data-mv-sized", "");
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
    if (!part.querySelector(".mv-plate")) part.removeAttribute("data-mv-sized");
  }, START_MS + GLIDE_MS);
}

/**
 * A row that moves its parts as `drawn` changes, which names what it shows. Parts are known by
 * their id or `data-k`, buttons by their words first. `of`: what the row is about; the row of another thing is there at once.
 * `whole`: a list, whose parts go to their places and show at once what they say now.
 */
export function Moves(props: {
  class: string;
  drawn: string;
  of?: string;
  whole?: boolean;
  children?: ComponentChildren;
}): VNode {
  const { drawn, of } = props;
  const box = useRef<HTMLDivElement>(null);
  const last = useRef({ drawn: drawn, of: of });
  const changes = last.current.drawn !== drawn && last.current.of === of;
  // (read before this drawing reaches the page)
  const before =
    changes && box.current && typeof box.current.animate === "function"
      ? parts(box.current).map((el) => stood(el, props.whole))
      : null;
  useLayoutEffect(() => {
    last.current = { drawn: drawn, of: of };
    const el = box.current;
    if (!before || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rtl = isRtl();
    // (every place is read before anything is written)
    const shown = parts(el);
    const stoodAt = pairs(before, shown.map(named));
    const now = shown.map((part, i) => ({
      part: part,
      was: stoodAt[i],
      x: part.offsetLeft,
      y: part.offsetTop,
      w: part.offsetWidth,
      h: part.offsetHeight
    }));
    const ways: (Way | null)[] = now.map(({ part, was, y, h: tall }) =>
      was ? { from: was.y, to: y, h: tall, changed: was.words !== part.textContent } : null
    );
    const gliding = glides(ways.filter((way): way is Way => way !== null));
    const stays: Stood[] = [];
    // (a glide asks the browser for its styles: all of them start before the page is written to)
    const writes: (() => void)[] = [];
    now.forEach(({ part, was, x, y, w, h: tall }, i) => {
      const way = ways[i];
      if (!was || !way || !gliding.includes(way)) {
        writes.push(() => {
          fadeIn(part);
        });
        return;
      }
      stays.push(was);
      const dy = was.y - y + was.down;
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
        // (drawn anew in another place of the row: it does not lift again)
        if (part !== was.el && isButton(part)) mark(part, "data-mv-same", START_MS);
        if (way.changed && !props.whole && !part.hasAttribute("data-own"))
          change(part, was, rtl ? w - was.w : 0);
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
