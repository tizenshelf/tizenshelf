// SPDX-License-Identifier: GPL-3.0-only
// What stands on the header's line and how it moves, as in the phone installer (Shelf.kt in
// installer-android): a clock and measures, and no drawing. Every measure starts from what it is now, so a
// change in the middle of a motion does not jump.

/** One box of the address, or a word. `room`: the text it will hold, for the size of the whole. */
export interface Part {
  text: string;
  typed: boolean;
  room: string;
}

/** What stands on the shelf (Shelf.kt, Thing). */
export type Thing =
  | { on: "empty" | "off" | "search" | "trusted" | "signature" }
  | { on: "found"; models: string[]; chosen: number }
  /** `bar`: the part with the TV's focus, or in red under all of a wrong address. */
  | { on: "near"; title: string | null; parts: Part[]; bar: number | "wrong" | null }
  | { on: "install"; share: number | null; whole: boolean; failed: boolean }
  | { on: "app"; full: boolean };

/** A measure on its way: sent anywhere at any time, it leaves from where it is. */
export interface Value {
  readonly at: number;
  set(value: number): void;
  go(to: number, ms: number, ease: (u: number) => number, delay?: number): void;
}

/** What a TV's screen shows: a model, a title with its parts, or the tick. */
export interface Face {
  key: string;
  thing: Thing;
  model: string;
  alpha: Value;
  drawn: Value;
  barFrom: Value;
  barTo: Value;
  bar: Value;
  changes: { before: Part; at: number; kept: number }[];
  /** How many digits wide each part is: it opens for a new one. */
  digits: Value[];
}
export interface Box {
  cx: number;
  w: number;
  h: number;
  r: number;
  stem: number;
}
export interface Tv {
  model: string;
  search: Search | null;
  cx: Value;
  w: Value;
  h: Value;
  r: Value;
  stem: Value;
  grow: Value;
  foot: Value;
  lit: Value;
  faces: Face[];
}
/** The TVs that pass by; `stop` is the one that comes to rest in the middle once the search is over. */
export interface Search {
  begin: number;
  up: Value;
  stop: number | null;
  taken: boolean;
}

export type Shelf = ReturnType<typeof startShelf>;

/** Runs in the browser from its own source (client.ts), so it uses nothing from outside itself. */
export function startShelf() {
  type Ease = (u: number) => number;
  const unit = (v: number): number => Math.min(1, Math.max(0, v));
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  const bezier =
    (a: number, b: number, c: number, d: number): Ease =>
    (u) => {
      if (u <= 0 || u >= 1) return unit(u);
      let low = 0;
      let high = 1;
      let m = 0.5;
      for (let i = 0; i < 22; i++) {
        m = (low + high) / 2;
        if (3 * (1 - m) * (1 - m) * m * a + 3 * (1 - m) * m * m * c + m * m * m < u) low = m;
        else high = m;
      }
      return 3 * (1 - m) * (1 - m) * m * b + 3 * (1 - m) * m * m * d + m * m * m;
    };
  const out = bezier(0.16, 1, 0.3, 1);
  const inOut = bezier(0.65, 0, 0.15, 1);
  const pan = bezier(0.55, 0, 0.2, 1);
  const fall = bezier(0.6, 0, 0.35, 1);
  const footDown = bezier(0.5, 0, 0.6, 1);
  const hand = bezier(0.35, 0, 0.3, 1);
  const soft: Ease = (u) => u * u * (3 - 2 * u);
  const even: Ease = (u) => u;

  let now = 0;
  let until = 0;

  const value = (start: number): Value => {
    let from = start;
    let to = start;
    let begin = 0;
    let long = 0;
    let ease = even;
    const at = (): number => {
      if (now >= begin + long) return to;
      return now <= begin ? from : mix(from, to, ease((now - begin) / long));
    };
    return {
      get at() {
        return at();
      },
      set(next) {
        from = to = next;
        long = 0;
      },
      go(next, ms, along, delay = 0) {
        if (next === to) return;
        from = at();
        to = next;
        begin = now + delay;
        long = ms;
        ease = along;
        until = Math.max(until, begin + ms);
      }
    };
  };

  const YOURS = [208, 118, 12, 16];
  const NEAR = [364, 206, 18, 0];
  const AGAIN = [232, 132, 13, 16];
  const TWO = [164, 93, 11, 14];
  const THREE = [118, 67, 9, 12];
  const HOUSE = [[172, 98, 11, 16], [236, 132, 14, 16], [140, 80, 10, 16], YOURS];
  const REST = 620;
  const BEAT = 1300;
  const GO = 1040;

  let thing: Thing = { on: "empty" };
  let drawnKey = "empty";
  let calmly = false;
  /** When what went last is down: the next kind of thing rises then. */
  let flat = 0;
  let searches: Search[] = [];
  let tvs: Tv[] = [];
  let drops: { at: number; height: number }[] = [];
  const written = value(0);
  const pulled = value(1);
  const edge = value(0);
  const share = value(0);
  const number = value(0);
  const wave = value(0);
  const known = value(0);
  const rest = value(0);
  const bad = value(0);
  /** The app takes the line in from both ends, until none is left under it. */
  const gone = value(0);
  const app = {
    grow: value(0),
    fill: value(0),
    rim: value(0),
    alpha: value(0),
    bag: value(0),
    handle: value(0)
  };

  const drop = (delay: number, height: number): void => {
    drops.push({ at: now + delay, height });
    until = Math.max(until, now + delay + 1400);
  };

  // ---- TVs --------------------------------------------------------------------------------

  const position = (search: Search): number => {
    const t = now - search.begin - REST;
    if (calmly || t <= 0) return 0;
    const n = Math.floor(t / BEAT);
    return Math.min(n + pan(unit((t - n * BEAT) / GO)), search.stop ?? Infinity);
  };
  /** Ends the search at the TV that comes next, or that rests. How long until it stands there. */
  const end = (search: Search): number => {
    const at = position(search);
    search.stop = Math.ceil(at);
    return at === search.stop ? 0 : search.begin + REST + (search.stop - 1) * BEAT + GO - now;
  };
  const place = (own: Box, away: number, up: number): Box => {
    const near = 1 - Math.abs(away);
    const e = soft(unit(near * 1.12));
    return {
      cx: own.cx + away * 250,
      w: own.w * mix(0.8, 1, e),
      h: own.h * e * up,
      r: own.r,
      stem: own.stem * soft(unit((near - 0.55) / 0.45)) * up
    };
  };
  const boxOf = (tv: Tv): Box => {
    const grown = tv.grow.at;
    const own = {
      cx: tv.cx.at,
      w: tv.w.at * mix(0.72, 1, grown),
      h: tv.h.at * grown,
      r: tv.r.at,
      stem: tv.stem.at * tv.foot.at
    };
    const { search } = tv;
    return search ? place(own, (search.stop ?? 0) - position(search), search.up.at) : own;
  };
  const lower = (tv: Tv, dark = false): void => {
    const delay = dark ? 230 : 0;
    for (const face of tv.faces) face.alpha.go(0, dark ? 170 : 130, even);
    tv.lit.go(0, 130, even, dark ? 140 : 0);
    tv.foot.go(0, 240, footDown, delay);
    tv.grow.go(0, 470, fall, 90 + delay);
    flat = Math.max(flat, now + delay + 560);
  };
  /** The search that goes on; one that has not begun to show is dropped. */
  const searching = (): Search | null => {
    const search = searches.find((one) => one.stop === null);
    if (!search || search.up.at > 0) return search ?? null;
    searches = searches.filter((one) => one !== search);
    return null;
  };
  const newTv = (size: number[], search: Search | null): Tv => {
    const [w, h, r, stem] = size.map((measure) => value(measure));
    const shown = search ? 1 : 0;
    const tv: Tv = {
      model: "",
      search,
      cx: value(0),
      w,
      h,
      r,
      stem,
      grow: value(shown),
      foot: value(shown),
      lit: value(0),
      faces: []
    };
    tvs.push(tv);
    return tv;
  };
  /** The TV that passes, brought to rest: it is his now. How long until it stands in the middle. */
  const take = (): [Tv, number] | null => {
    const search = searching();
    if (!search) return null;
    const arrives = end(search);
    search.taken = true;
    return [newTv(HOUSE[(search.stop ?? 0) % HOUSE.length], search), arrives];
  };
  const brightest = (): Tv[] => [...tvs].sort((a, b) => b.lit.at - a.lit.at);

  /**
   * Puts a TV at its size and place, lit or not, with a face on it. One that stands changes from what it is,
   * the width first and the height after it; one that does not rises after `wait`.
   */
  const show = (tv: Tv, size: number[], key: string, wait: number, cx = 0, lit = true): Face => {
    const stands = tv.grow.at > 0;
    const sized = tv.w.at === size[0];
    const bare = tv.faces.length === 0;
    [tv.w, tv.h, tv.r, tv.stem, tv.cx].forEach((measure, i) => {
      const to = i < 4 ? size[i] : cx;
      if (stands) measure.go(to, 760, inOut, i % 2 ? 70 : 0);
      else measure.set(to);
    });
    if (stands ? bare : size[3]) drop(wait + (stands ? 210 : 700), 5);
    tv.grow.go(1, 720, inOut, stands ? 0 : wait);
    tv.foot.go(1, 620, inOut, stands ? 0 : wait + 170);
    const light = !stands ? wait + 600 : bare ? wait : 0;
    tv.lit.go(lit ? 1 : 0, stands ? 500 : 420, out, light);
    tv.faces = tv.faces.filter((face) => face.key === key || face.alpha.at > 0);
    for (const face of tv.faces) if (face.key !== key) face.alpha.go(0, 150, even);
    const had = tv.faces.find((face) => face.key === key);
    if (had) {
      had.alpha.go(1, 360, out);
      return had;
    }
    // On a TV that grows, the words wait until it has room for them.
    const after = !stands ? wait + 730 : bare ? light + 120 : sized ? 120 : 470;
    const face: Face = {
      key,
      thing,
      model: tv.model,
      alpha: value(key === "tick" ? 1 : 0),
      drawn: value(0),
      barFrom: value(0),
      barTo: value(1),
      bar: value(0),
      changes: [],
      digits: []
    };
    face.alpha.go(1, thing.on === "found" ? 460 : 360, out, after);
    face.drawn.go(1, 460, inOut, after);
    tv.faces.push(face);
    return face;
  };

  const found = (models: string[], chosen: number, wait: number): void => {
    const taken = take();
    const last = models.length - 1;
    const size = [YOURS, TWO, THREE][last];
    let free = brightest();
    const claim = (fits: (tv: Tv) => boolean): Tv | null => {
      const tv = free.find(fits) ?? null;
      free = free.filter((one) => one !== tv);
      return tv;
    };
    // Each TV keeps its shape; the one that came in the search, or that stood alone, takes a middle place.
    const places = models.map((model) => claim((tv) => tv.model === model));
    places[last >> 1] ??= claim((tv) => !tv.model || !last);
    for (const tv of free) lower(tv);
    models.forEach((model, i) => {
      const tv = places[i] ?? newTv(size, null);
      tv.model = model;
      const cx = (i - last / 2) * (size[0] + (last === 1 ? 28 : 16));
      const comes = taken ? (taken[0] === tv ? Math.max(0, taken[1] - 150) : taken[1]) : wait;
      show(tv, size, "model " + model, comes, cx, i === chosen);
    });
  };
  /** The one TV that the steps are about; the others sink. */
  const main = (): Tv => {
    const tv = take()?.[0] ?? (tvs.length ? brightest()[0] : newTv(NEAR, null));
    for (const other of tvs) if (other !== tv) lower(other);
    return tv;
  };

  /** What the engine reports of the typing: the new digits drop in, the bar walks to the part with the focus. */
  const type = (face: Face, next: Extract<Thing, { on: "near" }>): void => {
    const old = face.thing.on === "near" ? face.thing.parts : next.parts;
    next.parts.forEach(({ text, typed }, i) => {
      (face.digits[i] ??= value(text.length)).go(text.length, 255, inOut);
      const before = old[i];
      if (before.text === text && before.typed === typed) return;
      let kept = 0;
      while (before.typed && kept < text.length && before.text[kept] === text[kept]) kept++;
      face.changes[i] = { before, at: now, kept };
      until = Math.max(until, now + 160);
    });
    face.thing = next;
    if (next.bar === null) {
      face.bar.go(0, 250, even);
      return;
    }
    const from = next.bar === "wrong" ? 0 : next.bar;
    const to = next.bar === "wrong" ? next.parts.length : next.bar + 1;
    if (face.bar.at === 0) {
      face.barFrom.set(from);
      face.barTo.set(to);
    }
    face.barFrom.go(from, 255, inOut);
    face.barTo.go(to, 255, inOut);
    face.bar.go(1, 250, even);
  };

  // ---- What goes, and what comes ---------------------------------------------------------------

  const leave = (next: Thing, before: Thing): void => {
    const { on } = next;
    const tv = on === "found" || on === "near" || on === "trusted";
    if (!tv) for (const one of tvs) lower(one, on === "off");
    const search = tv || on === "search" ? null : searching();
    if (search) {
      end(search);
      search.up.go(0, 470, fall, 90);
      flat = Math.max(flat, now + 560);
    }
    if (on !== "app") {
      if (app.grow.at > 0) flat = Math.max(flat, now + 560);
      else app.fill.set(0);
      app.alpha.go(0, 130, even);
      app.rim.go(0, 130, even);
      app.grow.go(0, 470, fall, 90);
      gone.go(0, 560, inOut);
    }
    if (on !== "install") {
      if (rest.at > 0) flat = Math.max(flat, now + 150);
      number.go(0, 150, even);
      for (const value of [wave, rest, bad]) value.go(0, 260, soft);
    }
    if (on !== "signature") {
      if (written.at === 0) written.set(0);
      else if (before.on === "signature" && pulled.at < 1) {
        pulled.go(1, 900, even);
        flat = Math.max(flat, now + 900);
      }
    }
  };
  const install = (next: Extract<Thing, { on: "install" }>, wait: number, after: Thing): void => {
    if (rest.at === 0) edge.set(0);
    if (next.whole) edge.go(1, 700, inOut, wait);
    else if (next.share !== null) edge.go(next.share, 260, out, wait);
    else if (!next.failed || edge.at === 0) edge.go(0.09, 500, out, wait);
    rest.go(1, 260, soft, wait);
    known.go(next.share === null ? 0 : 1, 300, soft, wait);
    wave.go(next.failed ? 0 : 1, 400, out, wait);
    bad.go(next.failed ? 1 : 0, 260, soft, wait);
    if (next.share === null || next.failed) {
      number.go(0, 150, even);
      return;
    }
    if (number.at === 0) share.set(0);
    share.go(next.share, 260, out, wait);
    // The number comes while the signature is still pulled straight.
    number.go(1, 460, out, after.on === "signature" ? Math.max(0, wait - 280) : wait);
  };
  const raiseApp = (full: boolean, wait: number): void => {
    const stands = app.grow.at > 0;
    const from = stands ? -430 : wait;
    const later = (ms: number): number => Math.max(0, from + ms);
    if (!stands) {
      for (const value of [app.bag, app.handle]) value.set(0);
      app.alpha.set(1);
    }
    app.alpha.go(1, 130, even);
    app.grow.go(1, 720, inOut, later(0));
    gone.go(1, 720, inOut, later(360));
    app.fill.go(full ? 1 : 0, 620, out, later(430));
    app.rim.go(full ? 1 : 0, 320, soft, later(760));
    app.bag.go(1, 620, out, later(820));
    app.handle.go(1, 700, out, later(1070));
  };

  const change = (next: Thing): void => {
    const before = thing;
    thing = next;
    tvs = tvs.filter((tv) => tv.grow.at > 0 || now < flat);
    searches = searches.filter(
      (one) => one.stop === null || (one.up.at > 0 && !(one.taken && position(one) === one.stop))
    );
    drops = drops.filter((one) => one.at <= now && now - one.at < 1400);
    leave(next, before);
    const wait = Math.max(0, flat - now);
    if (next.on === "search") {
      const search = { begin: now + wait, up: value(0), stop: null, taken: false };
      search.up.go(1, 900, out, wait);
      searches.push(search);
    } else if (next.on === "found") found(next.models.slice(0, 3), next.chosen, wait);
    else if (next.on === "near") {
      const rooms = next.parts.map((part) => part.room).join(".");
      const key = [next.title, rooms, next.bar === "wrong"].join(" ");
      type(show(main(), NEAR, key, wait), next);
    } else if (next.on === "trusted") show(main(), AGAIN, "tick", wait);
    else if (next.on === "signature") {
      if (pulled.at === 1) {
        written.set(0);
        pulled.set(0);
      }
      pulled.go(0, 700, inOut);
      written.go(1, 1750, hand, wait && wait + 40);
    } else if (next.on === "install") install(next, wait, before);
    else if (next.on === "app") raiseApp(next.full, wait);
  };

  /** Reduced motion: how far the new picture has come over the empty line. */
  const fade = value(1);
  return {
    ...{ unit, mix, soft, out, inOut, HOUSE, position, place, boxOf },
    ...{ written, pulled, edge, share, number, wave, known, rest, bad, gone, app, fade },
    now: () => now,
    tvs: () => tvs,
    searches: () => searches,
    drops: () => drops,
    moves: () =>
      now < until ||
      (!calmly && (thing.on === "search" || (thing.on === "install" && !thing.failed))),
    pass(ms: number) {
      now += ms;
    },
    /** `calm`: reduced motion, the end picture at once with a short fade. */
    put(next: Thing, calm: boolean) {
      const key = JSON.stringify(next);
      if (key === drawnKey && calm === calmly) return;
      const other = next.on !== thing.on;
      drawnKey = key;
      calmly = calm;
      change(next);
      if (!calm) return;
      now = Math.max(now, until);
      if (!other) return;
      fade.set(0);
      fade.go(1, 180, even);
    }
  };
}
