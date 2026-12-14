// SPDX-License-Identifier: GPL-3.0-only
// The blur of the app page's soft backdrop (art.tsx), done once on its small canvas when it is
// drawn: three box passes each way come close to a gaussian. Nothing here runs per frame.

/**
 * Blurs the `w` x `hh` picture on `c` in place. A picture whose pixels cannot be read (served
 * without CORS) is blurred by scaling it down and up again instead, which shows blocks when
 * stretched to the screen.
 */
export function blurOnce(c: CanvasRenderingContext2D, w: number, hh: number): void {
  let d: ImageData;
  try {
    d = c.getImageData(0, 0, w, hh);
  } catch {
    const tiny = document.createElement("canvas");
    tiny.width = 60;
    tiny.height = 34;
    tiny.getContext("2d")?.drawImage(c.canvas, 0, 0, 60, 34);
    c.drawImage(tiny, 0, 0, w, hh);
    return;
  }
  for (let pass = 0; pass < 3; pass += 1) {
    boxBlur(d.data, w, hh, 1, w, 3);
    boxBlur(d.data, hh, w, w, 1, 3);
  }
  c.putImageData(d, 0, 0);
}

/**
 * A box blur of radius `r` along one direction of RGBA pixels `p`: `lines` lines of `n` pixels,
 * `step` pixels between neighbours on a line and `next` between lines. The edges repeat.
 */
function boxBlur(
  p: Uint8ClampedArray,
  n: number,
  lines: number,
  step: number,
  next: number,
  r: number
): void {
  const line = new Float32Array(n * 3);
  const span = 2 * r + 1;
  for (let l = 0; l < lines; l += 1) {
    const at = (i: number): number => (l * next + Math.min(n - 1, Math.max(0, i)) * step) * 4;
    for (let i = 0; i < n; i += 1) {
      const k = at(i);
      line[i * 3] = p[k];
      line[i * 3 + 1] = p[k + 1];
      line[i * 3 + 2] = p[k + 2];
    }
    const sum = [0, 0, 0];
    for (let i = -r; i <= r; i += 1) {
      const j = Math.min(n - 1, Math.max(0, i)) * 3;
      for (let k = 0; k < 3; k += 1) sum[k] += line[j + k];
    }
    for (let i = 0; i < n; i += 1) {
      const o = at(i);
      for (let k = 0; k < 3; k += 1) p[o + k] = sum[k] / span;
      const add = Math.min(n - 1, i + r + 1) * 3;
      const drop = Math.max(0, i - r) * 3;
      for (let k = 0; k < 3; k += 1) sum[k] += line[add + k] - line[drop + k];
    }
  }
}
