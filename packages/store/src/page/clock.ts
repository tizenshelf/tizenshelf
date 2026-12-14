// SPDX-License-Identifier: GPL-3.0-only
// The page's frame clock: a move that takes its value from it advances one step each time the
// browser calls for an animation frame, by the mean time between the last calls. It does not ask
// how much time passed. A TV's display can run at another rate than the browser's own frame timer
// (50 Hz against 60): a CSS transition follows the timer, and the display leaves out one of its
// frames in six, which shows as a beat. While the page changes something in every call, the
// browser holds the next call back until the display took the frame before, so one call is one
// frame shown and a step per call moves evenly. On a display in step with the timer this is a
// plain script animation.

interface Move {
  ms: number;
  /** When it began, as if its first step had been one frame long (0: not stepped yet). */
  from: number;
  at: number;
  draw: (done: number) => void;
}

/** How long a shown frame lasts, ms: the mean of `gaps`, the times between the last calls. */
let frame = 1000 / 60;
const gaps: number[] = [];
let last = 0;
let moves: Move[] = [];

function step(): void {
  const now = performance.now();
  if (last) {
    gaps.push(now - last);
    if (gaps.length > 60) gaps.shift();
    // (the mean: single gaps differ by half a frame on a TV, their sum does not)
    if (gaps.length >= 10) frame = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  }
  last = now;
  for (const move of moves.slice()) {
    if (!move.from) move.from = now - frame;
    move.at += frame;
    // the page stood still for frames on end: those are left out, as frames not shown are
    const behind = now - move.from - move.at;
    if (behind > 2.5 * frame) move.at += Math.floor(behind / frame) * frame;
    if (move.at >= move.ms) moves = moves.filter((other) => other !== move);
    move.draw(Math.min(1, move.at / move.ms));
  }
  if (moves.length > 0) requestAnimationFrame(step);
  else last = 0;
}

/**
 * Calls `draw` once per frame shown for `ms`, with how much of the move is done (the last call
 * with 1), or once with 1 where motion is reduced. The function it returns stops the move where
 * it is.
 */
export function run(ms: number, draw: (done: number) => void): () => void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    draw(1);
    return () => undefined;
  }
  const move = { ms: ms, from: 0, at: 0, draw: draw };
  if (moves.length === 0) requestAnimationFrame(step);
  moves.push(move);
  return () => {
    moves = moves.filter((other) => other !== move);
  };
}

/** A CSS `cubic-bezier(x1,y1,x2,y2)` as a function: how far a move is when `done` of its time is. */
export function curve(css: string): (done: number) => number {
  const p = (css.match(/[\d.]+/g) ?? []).map(Number);
  const along = (a: number, b: number, t: number): number =>
    3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  return (done) => {
    if (done >= 1) return 1;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 24; i += 1) {
      const mid = (low + high) / 2;
      if (along(p[0], p[2], mid) < done) low = mid;
      else high = mid;
    }
    return along(p[1], p[3], (low + high) / 2);
  };
}
