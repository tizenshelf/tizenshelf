// SPDX-License-Identifier: GPL-3.0-only
// The page's frame clock: it takes every move of the page (a CSS transition or animation, or one
// made in script) from the browser's own timer and advances it one step each time the browser
// calls for an animation frame, by the mean time between the last calls. It does not ask how much
// time passed. A TV's display can run at another rate than the browser's frame timer (50 Hz
// against 60): a move left to the timer loses one of its frames in six on the display, which
// shows as a beat. While the page changes something in every call, the browser holds the next
// call back until the display took the frame before, so one call is one frame shown and a step
// per call moves evenly. The moves keep their own curves, durations and delays (the style sheet's).
// A browser that cannot list its animations (before Chromium 84) runs them itself, as before.

/** How long a shown frame lasts, ms: the mean of `gaps`, the times between the last calls. */
let frame = 1000 / 60;
const gaps: number[] = [];
let last = 0;
let running = false;
/** When each move ends in its own time (not asked again in every frame). */
const ends = new WeakMap<Animation, number>();
/** The elements a move is on now. Each has a layer of its own meanwhile: a step redraws nothing. */
let layered: HTMLElement[] = [];

function step(): void {
  const now = performance.now();
  let passed = frame;
  if (last) {
    const gap = now - last;
    // the page stood still for frames on end: the moves leave those out, as frames not shown are
    if (gap > 2.5 * frame) passed = Math.floor(gap / frame) * frame;
    gaps.push(gap);
    if (gaps.length > 60) gaps.shift();
    // (the mean: single gaps differ by half a frame on a TV, their sum does not)
    if (gaps.length >= 10) frame = gaps.reduce((sum, one) => sum + one, 0) / gaps.length;
  }
  last = now;
  let moving = false;
  const moved: HTMLElement[] = [];
  // eslint-disable-next-line compat/compat -- wake() starts the steps only where the browser has it
  for (const move of document.getAnimations()) {
    const effect = move.effect as KeyframeEffect | null;
    let end = ends.get(move);
    if (end === undefined) {
      end = Number(effect?.getComputedTiming().endTime);
      ends.set(move, end);
    }
    // (one with no end, a loading line or a long name passing by, stays the browser's)
    if (move.playState === "finished" || !(end < Infinity)) continue;
    const at = Number(move.currentTime) + passed;
    if (at >= end) {
      move.finish();
      continue;
    }
    move.pause();
    move.currentTime = at;
    moving = true;
    // (a pseudo-element has no style of its own to set: the style sheet gives it its layer)
    const el = effect?.pseudoElement ? null : (effect?.target as HTMLElement | null);
    if (!el) continue;
    if (!layered.includes(el)) el.style.willChange = "transform,opacity";
    moved.push(el);
  }
  // (a move over, or dropped by the browser for another: its element needs the layer no more)
  for (const el of layered) if (!moved.includes(el)) el.style.willChange = "";
  layered = moved;
  if (moving) {
    requestAnimationFrame(step);
  } else {
    running = false;
    last = 0;
  }
}

/** A move began: the clock steps it, and every other one, from the next frame on. */
export function wake(): void {
  if (running || !("getAnimations" in document)) return;
  running = true;
  requestAnimationFrame(step);
}

/** Wakes the clock for every transition and animation the style sheet starts. */
export function followMoves(): void {
  document.addEventListener("transitionrun", wake, true);
  document.addEventListener("animationstart", wake, true);
}
