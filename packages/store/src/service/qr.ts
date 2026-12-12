// SPDX-License-Identifier: GPL-3.0-only
// The QR codes the page draws (POST /qr): byte mode (each character's low byte), error correction
// level M, the smallest version (1-40) that holds the text and the mask with the fewest penalty
// points. The modules match qrcode-generator's `qrcode(0, "M")` (test/qr.test.mjs compares them), in
// a fraction of its size: the store needs no other mode, level or renderer.

/** Level M per version: blocks of the first group, their data codewords, blocks of the second group (one more data codeword each), EC codewords per block. */
const BLOCKS = [
  1, 16, 0, 10, 1, 28, 0, 16, 1, 44, 0, 26, 2, 32, 0, 18, 2, 43, 0, 24, 4, 27, 0, 16, 4, 31, 0, 18,
  2, 38, 2, 22, 3, 36, 2, 22, 4, 43, 1, 26, 1, 50, 4, 30, 6, 36, 2, 22, 8, 37, 1, 22, 4, 40, 5, 24,
  5, 41, 5, 24, 7, 45, 3, 28, 10, 46, 1, 28, 9, 43, 4, 26, 3, 44, 11, 26, 3, 41, 13, 26, 17, 42, 0,
  26, 17, 46, 0, 28, 4, 47, 14, 28, 6, 45, 14, 28, 8, 47, 13, 28, 19, 46, 4, 28, 22, 45, 3, 28, 3,
  45, 23, 28, 21, 45, 7, 28, 19, 47, 10, 28, 2, 46, 29, 28, 10, 46, 23, 28, 14, 46, 21, 28, 14, 46,
  23, 28, 12, 47, 26, 28, 6, 47, 34, 28, 29, 46, 14, 28, 13, 46, 32, 28, 40, 47, 7, 28, 18, 47, 31,
  28
];

// GF(256) over x^8 + x^4 + x^3 + x^2 + 1
const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i += 1, x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1) {
  EXP[i] = x;
  LOG[x] = i;
}
const mul = (a: number, b: number): number => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** The `ec` error correction codewords of `data` (the remainder by the generator polynomial). */
function correction(data: number[], ec: number): number[] {
  let gen = [1];
  for (let i = 0; i < ec; i += 1) {
    const next = gen.concat(0);
    for (let j = 0; j < gen.length; j += 1) next[j + 1] ^= mul(gen[j], EXP[i]);
    gen = next;
  }
  const rest = data.slice();
  for (let i = 0; i < ec; i += 1) rest.push(0);
  for (let i = 0; i < data.length; i += 1) {
    const k = rest[i];
    for (let j = 0; j < gen.length; j += 1) rest[i + j] ^= mul(gen[j], k);
  }
  return rest.slice(data.length);
}

/** The BCH code of `data` with generator `g` (format and version information). */
function bch(data: number, g: number, shift: number): number {
  let d = data << shift;
  for (let bit = 30; bit >= shift; bit -= 1) if ((d >> bit) & 1) d ^= g << (bit - shift);
  return (data << shift) | d;
}

/** Centres of the alignment patterns of `version`. */
function alignment(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const last = version * 4 + 10;
  const step = version === 32 ? 26 : Math.ceil((last - 6) / (count - 1) / 2) * 2;
  const out = [6];
  for (let p = last - step * (count - 2); p <= last; p += step) out.push(p);
  return out;
}

function masked(mask: number, i: number, j: number): boolean {
  switch (mask) {
    case 0:
      return (i + j) % 2 === 0;
    case 1:
      return i % 2 === 0;
    case 2:
      return j % 3 === 0;
    case 3:
      return (i + j) % 3 === 0;
    case 4:
      return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
    case 5:
      return ((i * j) % 2) + ((i * j) % 3) === 0;
    case 6:
      return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
    default:
      return (((i * j) % 3) + ((i + j) % 2)) % 2 === 0;
  }
}

/** qrcode-generator's penalty points of a symbol drawn with blank format and version bits. */
function penalty(m: boolean[][]): number {
  const n = m.length;
  const at = (r: number, c: number): boolean => m[r][c];
  let lost = 0;
  let dark = 0;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      let same = 0;
      for (let dr = -1; dr <= 1; dr += 1)
        for (let dc = -1; dc <= 1; dc += 1) {
          const rr = r + dr;
          const cc = c + dc;
          if ((dr || dc) && rr >= 0 && rr < n && cc >= 0 && cc < n && at(rr, cc) === at(r, c))
            same += 1;
        }
      if (same > 5) lost += same - 2;
      if (at(r, c)) dark += 1;
      if (r < n - 1 && c < n - 1) {
        const k = +at(r, c) + +at(r + 1, c) + +at(r, c + 1) + +at(r + 1, c + 1);
        if (k === 0 || k === 4) lost += 3;
      }
      for (let way = 0; way < 2 && c < n - 6; way += 1) {
        const p = (k: number): boolean => (way ? at(c + k, r) : at(r, c + k));
        if (p(0) && !p(1) && p(2) && p(3) && p(4) && !p(5) && p(6)) lost += 40;
      }
    }
  }
  return lost + (Math.abs((100 * dark) / n / n - 50) / 5) * 10;
}

/** The modules of `text` (true = dark), rows top to bottom. Throws when no version holds it. */
export function qrModules(text: string): boolean[][] {
  let version = 0;
  let blocks: number[] = [];
  let capacity = 0;
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) bytes.push(text.charCodeAt(i) & 0xff);
  do {
    version += 1;
    if (version > 40) throw new Error("text too long for a QR code: " + String(bytes.length));
    blocks = BLOCKS.slice(version * 4 - 4, version * 4);
    capacity = blocks[0] * blocks[1] + blocks[2] * (blocks[1] + 1);
  } while (4 + (version < 10 ? 8 : 16) + bytes.length * 8 > capacity * 8);

  // the bit stream: mode, length, bytes, terminator, padding
  const bits: number[] = [];
  const put = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => {
    put(b, 8);
  });
  // Mode and length leave the stream 4 bits short of a byte, so the terminator always fits and
  // ends it on a byte boundary.
  put(0, 4);
  for (let pad = 0xec; bits.length < capacity * 8; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

  // split into blocks, then interleave data and correction codewords
  const dc: number[][] = [];
  const ec: number[][] = [];
  for (let b = 0, at = 0; b < blocks[0] + blocks[2]; b += 1) {
    const size = blocks[1] + (b < blocks[0] ? 0 : 1);
    dc.push(data.slice(at, at + size));
    ec.push(correction(dc[b], blocks[3]));
    at += size;
  }
  const codewords: number[] = [];
  for (const group of [dc, ec])
    for (let i = 0; i < blocks[1] + 1 || i < blocks[3]; i += 1)
      group.forEach((block) => {
        if (i < block.length) codewords.push(block[i]);
      });

  const n = version * 4 + 17;
  // One pass over the symbol, as the QR standard draws it: read whole, it matches the standard's
  // order; split, each part would need the matrix and the module counts passed around.
  const draw = (test: boolean, mask: number): boolean[][] => {
    const m: (boolean | null)[][] = [];
    for (let r = 0; r < n; r += 1) {
      m.push([]);
      for (let c = 0; c < n; c += 1) m[r].push(null);
    }
    for (const [row, col] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7]
    ])
      for (let r = -1; r <= 7; r += 1)
        for (let c = -1; c <= 7; c += 1)
          if (row + r >= 0 && row + r < n && col + c >= 0 && col + c < n)
            m[row + r][col + c] =
              (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
              (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
              (r >= 2 && r <= 4 && c >= 2 && c <= 4);
    const centres = alignment(version);
    for (const row of centres)
      for (const col of centres)
        if (m[row][col] === null)
          for (let r = -2; r <= 2; r += 1)
            for (let c = -2; c <= 2; c += 1)
              m[row + r][col + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1;
    for (let i = 8; i < n - 8; i += 1) {
      if (m[i][6] === null) m[i][6] = i % 2 === 0;
      if (m[6][i] === null) m[6][i] = i % 2 === 0;
    }
    const format = bch(mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i += 1) {
      const on = !test && ((format >> i) & 1) === 1;
      m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = on;
      m[8][i < 8 ? n - i - 1 : i < 9 ? 15 - i : 14 - i] = on;
    }
    m[n - 8][8] = !test;
    if (version >= 7) {
      const info = bch(version, 0x1f25, 12);
      for (let i = 0; i < 18; i += 1) {
        const on = !test && ((info >> i) & 1) === 1;
        m[Math.floor(i / 3)][(i % 3) + n - 11] = on;
        m[(i % 3) + n - 11][Math.floor(i / 3)] = on;
      }
    }
    // the codewords, two columns at a time, up and down from the bottom right
    let bit = 0;
    for (let col = n - 1, up = true; col > 0; col -= 2, up = !up) {
      if (col === 6) col -= 1;
      for (let k = 0; k < n; k += 1) {
        const row = up ? n - 1 - k : k;
        for (let c = 0; c < 2; c += 1) {
          if (m[row][col - c] !== null) continue;
          const on = ((codewords[bit >> 3] >>> (7 - (bit & 7))) & 1) === 1;
          m[row][col - c] = on !== masked(mask, row, col - c);
          bit += 1;
        }
      }
    }
    return m as boolean[][];
  };
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const lost = penalty(draw(true, mask));
    if (lost < least) {
      least = lost;
      best = mask;
    }
  }
  return draw(false, best);
}

/** The longest text a code holds here: version 40 at level M, in byte mode. */
export const QR_MAX = 2331;

/** The SVG path of the dark modules of `text`, and the module count per side. */
export function qrPath(text: string): { d: string; n: number } {
  const m = qrModules(text);
  const n = m.length;
  let d = "";
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (m[y][x]) d += "M" + String(x) + " " + String(y) + "h1v1h-1z";
    }
  }
  return { d: d, n: n };
}
