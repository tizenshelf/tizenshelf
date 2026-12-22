// SPDX-License-Identifier: GPL-3.0-only
/**
 * Runs `draw` once the next frame has begun; returns its cancel. For a screen that comes a part at a
 * time: each part then has a whole frame for itself, not what the part before left of its own.
 */
export function nextPart(draw: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(draw, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}
