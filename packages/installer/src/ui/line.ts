// SPDX-License-Identifier: GPL-3.0-only
// The header of every step, as the phone installer draws it (Line.kt in installer-android): one line, a shelf.
// What stands on it says where the person is: TVs that pass, the TV with its name, the address as it is
// typed, a signature, the install, the app. One canvas, each shape built from its own measures (shelf.ts).

import type { Box, Face, Shelf, Thing, Tv } from "./shelf";

/** The little of a canvas and its 2D context the drawing uses; the package builds without the DOM types. */
export interface Pen {
  globalAlpha: number;
  lineWidth: number;
  strokeStyle: unknown;
  fillStyle: unknown;
  lineCap: string;
  lineJoin: string;
  font: string;
  textAlign: string;
  letterSpacing?: string;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arcTo(ax: number, ay: number, bx: number, by: number, r: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect(x: number, y: number, w: number, h: number, r: number): void;
  setLineDash(dash: number[]): void;
  clip(): void;
  stroke(path?: unknown): void;
  fill(path?: unknown): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  save(): void;
  restore(): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
}

/** What the drawing needs of the page: its size in CSS pixels, its colours and its next frame. */
export interface Page {
  pen: Pen;
  size(): { width: number; height: number; density: number };
  colours(): { line: string; screen: string; muted: string; bar: string; bad: string };
  family: string;
  /** The app icon: its tile, and the ink bag and its handle on it as Path2Ds of 64 x 64 units. */
  mark: { tile: string; ink: string; bag: unknown; handle: unknown };
  percent(share: number): string;
  rtl(): boolean;
  frame(draw: (ms: number) => void): void;
}

export interface Line {
  put(thing: Thing, calm: boolean): void;
  draw(): void;
}

/** Runs in the browser from its own source (client.ts), so it uses nothing from outside itself. */
export function startLine(page: Page, shelf: Shelf): Line {
  const { unit, mix, soft, out, inOut, HOUSE, position, place, boxOf } = shelf;
  const { written, pulled, edge, share, number, wave, known, rest, bad, gone, app, fade } = shelf;
  const { now, tvs, searches, drops } = shelf;
  const { pen } = page;
  let ink = page.colours();
  let w = 412;
  let middle = 206;
  let foot = 262;
  let margin = 24;
  let rtl = false;
  let alpha = 1;

  const mirrored = (x: number): number => (rtl ? w - x : x);
  const paint = (colour: unknown, strength: number, width = 0): void => {
    pen.globalAlpha = alpha * strength;
    if (width) {
      pen.lineWidth = width;
      pen.strokeStyle = colour;
      pen.stroke();
    } else {
      pen.fillStyle = colour;
      pen.fill();
    }
  };
  const px = (length: number): string => String(length) + "px";
  const font = (size: number, weight = 800): void => {
    pen.font = `${String(weight)} ${px(size)} ${page.family}`;
    pen.letterSpacing = px(0);
  };
  const wide = (text: string): number => pen.measureText(text).width;
  const write = (text: string, x: number, y: number, colour: string, strength: number): void => {
    pen.globalAlpha = alpha * strength;
    pen.fillStyle = colour;
    pen.fillText(text, x, y);
  };
  const ripple = (x: number): number => {
    let y = 0;
    for (const one of drops()) {
      const s = (now() - one.at) / 1000;
      if (s <= 0 || s > 1.4) continue;
      const d = Math.abs(x - middle);
      const off = (d - s * 420) / 34;
      y += one.height * Math.exp(-s * 3.4 - off * off) * soft(unit(d / 70));
    }
    return y;
  };
  const run = (from: number, to: number, height: number): void => {
    const step =
      height || drops().some((one) => now() > one.at && now() - one.at < 1400) ? 2 : to - from;
    pen.beginPath();
    for (let x = from; ; x = Math.min(to, x + step)) {
      const swing = height * Math.sin((x - now() * 0.045) / 6.4) * unit((to - x) / 18);
      pen.lineTo(mirrored(x), foot + ripple(x) + swing);
      if (x >= to) return;
    }
  };
  const drawLine = (): void => {
    const end = w * edge.at;
    const muted = rest.at;
    if (!muted && !wave.at) {
      run(0, w, 0);
      paint(ink.line, 1, 3);
      return;
    }
    const born = soft(unit(edge.at / 0.06)) * (1 - soft(unit((edge.at - 0.92) / 0.08)));
    const from = Math.min(w, end + (edge.at < 0.985 ? 9 * muted : 0));
    if (from < w) {
      run(from, w, 0);
      paint(ink.line, mix(1, 0.2, muted), 3);
    }
    if (!end) return;
    run(0, end, 4.5 * wave.at * mix(1, born, known.at));
    paint(ink.line, 1, 3);
    if (bad.at) paint(ink.bad, bad.at, 3);
  };

  /** The signature's points, how far along it each one is, and the width they are for. */
  let signature: { x: number; up: number; along: number }[] = [];
  let signed = 0;
  const POINTS = 600;
  const sign = (): void => {
    if (signed === w) return;
    signed = w;
    signature = [];
    const heights = [128, 36, 50, 32, 92, 30];
    const widths = [20, 12, 13, 11, 15, 10];
    const side = middle - 206;
    for (let i = 0; i < POINTS; i++) {
      const u = i / (POINTS - 1);
      const v = (u - 0.13) / 0.75;
      let x = v < 0 ? (u / 0.13) * (88 + side) : mix(326 + side, w, (v - 1) * 6.25);
      let up = 0;
      if (v >= 0 && v <= 1) {
        const letter = Math.min(6, Math.floor(v * 6.9));
        const turn = (v * 6.9 - letter) * Math.PI * 2;
        const high = letter < 6 ? (heights[letter] * (1 - Math.cos(turn))) / 2 : 0;
        const across = letter < 6 ? widths[letter] * Math.sin(turn) * Math.min(1, v * 12) : 0;
        x = side + mix(88, 326, v) - across + high * 0.3;
        up = high + (letter < 6 ? 0 : 9 * Math.sin(turn / 2));
      }
      const last = signature[i - 1] ?? { x, up, along: 0 };
      signature.push({ x, up, along: last.along + Math.hypot(x - last.x, up - last.up) });
    }
  };
  const drawSignature = (): void => {
    sign();
    const at = written.at * (signature[POINTS - 1].along + 60) - 30;
    pen.beginPath();
    signature.forEach((point, i) => {
      const u = i / (POINTS - 1);
      const straight = inOut(unit(pulled.at * 1.55 - u * 0.55));
      const k = soft(unit((at - point.along) / 26)) * (1 - straight);
      pen.lineTo(mirrored(mix(u * w, point.x, k)), foot - point.up * k);
    });
    paint(ink.line, 1, 3);
  };

  const outline = (box: Box): void => {
    const r = Math.min(box.r, box.h / 2, box.w / 2);
    const x = mirrored(middle + box.cx) - box.w / 2;
    pen.beginPath();
    pen.roundRect(x, foot - box.stem - box.h, box.w, box.h, r);
  };
  const stand = (box: Box, lit: number): void => {
    if (box.h < 0.4) return;
    outline(box);
    if (lit) paint(ink.screen, lit * 0.83);
    paint(ink.line, 1, 3);
    if (!box.stem) return;
    const x = mirrored(middle + box.cx);
    pen.beginPath();
    pen.moveTo(x, foot);
    pen.lineTo(x, foot - box.stem);
    paint(ink.line, 1, 3);
  };
  /** As much of a path as is drawn already, `long` being its whole length. */
  const drawn = (long: number, much: number, colour: string, strength: number, w: number): void => {
    pen.setLineDash([long * much, long * 2]);
    paint(colour, strength, w);
    pen.setLineDash([]);
  };
  /** The models in a row have one size, the smallest that any needs; a TV that comes brings it with it. */
  const modelSize = (): number => {
    font(26);
    const sizes = tvs().flatMap((tv) =>
      tv.faces
        .filter((face) => face.thing.on === "found")
        .map(({ model }) => mix(1, Math.min(1, (boxOf(tv).w - 24) / wide(model)), tv.grow.at))
    );
    return 26 * Math.min(1, ...sizes);
  };
  const drawModel = (face: Face, box: Box, x: number, size: number): void => {
    font(size);
    const y = foot - box.stem - box.h / 2 + size * 0.35 + (1 - face.alpha.at) * 6;
    write(face.model, x - wide(face.model) / 2, y, ink.line, face.alpha.at);
  };
  const drawNear = (face: Face, near: Extract<Thing, { on: "near" }>, x: number): void => {
    const strength = face.alpha.at;
    if (near.title) {
      font(16, 600);
      write(near.title, x - wide(near.title) / 2, foot - 146, ink.muted, strength);
    }
    const y = foot - (near.title ? 84 : 90);
    const count = near.parts.length;
    const across = (widths: number[], size: number): number =>
      widths.reduce((a, b) => a + b, 0) + size * 0.52 * (count - 1);
    font(39);
    const most = near.parts.map(({ room, text }) => Math.max(wide(room), wide(text)));
    const size = 39 * Math.min(1, 332 / across(most, 39));
    font(size);
    const first = (text: string, digits: number): number =>
      wide(text.slice(0, digits)) + Math.max(0, digits - text.length) * wide("0");
    const widths = near.parts.map(({ text }, i) => {
      const digits = face.digits[i].at;
      const whole = Math.floor(digits);
      return mix(first(text, whole), first(text, whole + 1), digits - whole);
    });
    const starts: number[] = [];
    let left = x - across(widths, size) / 2;
    near.parts.forEach((part, i) => {
      starts.push(left);
      const change = face.changes[i] as Face["changes"][number] | undefined;
      const since = change ? unit((now() - change.at) / 160) : 1;
      if (change && since < 1 && !change.before.typed && part.typed) {
        write(change.before.text, left, y, ink.muted, strength * (1 - since));
      }
      const kept = change && since < 1 ? change.kept : part.text.length;
      const colour = part.typed ? ink.line : ink.muted;
      const old = part.text.slice(0, kept);
      write(old, left, y, colour, strength);
      const add = part.text.slice(kept);
      if (add) {
        // It shows as its place opens, so it never stands on the dot after it.
        const open = unit((widths[i] - wide(old)) / wide(add));
        const drop = (1 - out(since)) * 7;
        write(add, left + wide(old), y + drop, colour, strength * out(since) * open);
      }
      left += widths[i];
      if (i < count - 1) write(".", left + (size * 0.52 - wide(".")) / 2, y, ink.muted, strength);
      left += size * 0.52;
    });
    if (!face.bar.at) return;
    // The bar's ends walk over the parts: a whole step is a part and the dot after it.
    const along = (list: number[], of: number): number => {
      const i = Math.min(count - 1, Math.max(0, Math.floor(of)));
      return mix(list[i], list[Math.min(count - 1, i + 1)], unit(of - i));
    };
    const from = along(starts, face.barFrom.at);
    const to = along(starts, face.barTo.at - 1) + along(widths, face.barTo.at - 1);
    pen.beginPath();
    pen.roundRect(from, foot - 64, to - from, 3, 1.5);
    paint(near.bar === "wrong" ? ink.bad : ink.bar, face.bar.at * strength);
  };
  const drawTv = (tv: Tv, size: number): void => {
    const box = boxOf(tv);
    if (box.h < 0.4) return;
    stand(box, tv.lit.at);
    const x = mirrored(middle + box.cx);
    for (const face of tv.faces) {
      if (!face.alpha.at) continue;
      if (face.thing.on === "near") drawNear(face, face.thing, x);
      else if (face.key !== "tick") drawModel(face, box, x, size);
      else if (face.drawn.at) {
        pen.beginPath();
        pen.moveTo(x - 23, foot - 81);
        pen.lineTo(x - 7, foot - 65);
        pen.lineTo(x + 24, foot - 98);
        drawn(67.9, face.drawn.at, ink.line, face.alpha.at, 5);
      }
    }
  };
  const drawApp = (): void => {
    const grow = app.grow.at;
    const box = { cx: 0, w: 150 * mix(0.72, 1, grow), h: 150 * grow, r: 35.2, stem: 0 };
    if (box.h < 0.4) return;
    const left = middle - 75;
    const top = foot - 150;
    const fill = app.fill.at;
    outline(box);
    if (fill) {
      pen.save();
      pen.clip();
      pen.beginPath();
      pen.rect(left, foot - box.h * fill, 150, box.h * fill);
      paint(page.mark.tile, 1);
      pen.restore();
      outline(box);
    }
    // Under a whole rim the line would still show as a hair at both its edges.
    if (app.rim.at < 1) paint(ink.line, 1, 3);
    if (app.rim.at) paint(page.mark.tile, app.rim.at, 3.8);
    if (!app.bag.at || !app.alpha.at) return;
    const marks: [string, number][] = [
      [ink.line, app.alpha.at * (1 - fill)],
      [page.mark.ink, app.alpha.at * fill]
    ];
    pen.save();
    pen.translate(left, top);
    pen.scale(150 / 64, 150 / 64);
    pen.save();
    pen.translate(0, (app.bag.at - 1) * 10);
    for (const [colour, strength] of marks) {
      pen.globalAlpha = alpha * strength * unit(app.bag.at * 5);
      pen.fillStyle = colour;
      pen.fill(page.mark.bag);
    }
    pen.restore();
    if (app.handle.at) {
      // It ends flat on the bag's top edge, and round where it is open.
      pen.beginPath();
      pen.rect(0, 0, 64, 24.2);
      pen.clip();
      pen.lineWidth = 2.54;
      pen.setLineDash([26.1 * app.handle.at, 53]);
      for (const [colour, strength] of marks) {
        pen.globalAlpha = alpha * strength;
        pen.strokeStyle = colour;
        pen.stroke(page.mark.handle);
      }
    }
    pen.restore();
  };

  const drawAll = (): void => {
    if (written.at > 0 && pulled.at < 1) drawSignature();
    else if (gone.at < 1) {
      pen.save();
      pen.beginPath();
      pen.rect(middle * gone.at, 0, w * (1 - gone.at), foot * 2);
      pen.clip();
      drawLine();
      pen.restore();
    }
    for (const search of searches()) {
      const at = position(search);
      for (let i = Math.floor(at); i <= Math.ceil(at); i++) {
        if (search.taken && i === search.stop) continue;
        const [w, h, r, stem] = HOUSE[i % HOUSE.length];
        stand(place({ cx: 0, w, h, r, stem }, i - at, search.up.at), 0);
      }
    }
    const size = modelSize();
    for (const tv of tvs()) drawTv(tv, size);
    drawApp();
    if (!number.at) return;
    font(104);
    pen.letterSpacing = px(-4);
    const text = page.percent(share.at);
    const y = foot - 48 + (1 - number.at) * 10;
    write(text, rtl ? w - margin - wide(text) : margin, y, ink.line, number.at);
  };

  const draw = (): void => {
    const { width, height, density } = page.size();
    if (!width) return;
    // A low window takes the empty space over the largest TV before the size of anything.
    const k = Math.min(width / 412, height / 284);
    rtl = page.rtl();
    ink = page.colours();
    w = width / k;
    middle = w / 2;
    foot = height / k - 58;
    margin = 24 / k;
    pen.setTransform(density * k, 0, 0, density * k, 0, 0);
    pen.clearRect(0, 0, w, height / k);
    pen.lineCap = pen.lineJoin = "round";
    pen.textAlign = "left";
    alpha = 1 - fade.at;
    if (alpha) {
      run(0, w, 0);
      paint(ink.line, 1, 3);
    }
    alpha = fade.at;
    drawAll();
  };

  let last = 0;
  let running = false;
  const frame = (ms: number): void => {
    // A frame that came late moves the clock by two at most, so that nothing leaps.
    if (last) shelf.pass(Math.min(ms - last, 34));
    last = ms;
    draw();
    running = shelf.moves();
    if (running) page.frame(frame);
    else last = 0;
  };

  return {
    draw,
    put(next, calm) {
      shelf.put(next, calm);
      if (running) return;
      running = true;
      page.frame(frame);
    }
  };
}
