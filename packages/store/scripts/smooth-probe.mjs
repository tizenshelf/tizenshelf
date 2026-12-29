// SPDX-License-Identifier: GPL-3.0-only
// What smooth.mjs (the page in the harness) and a recorder of the page on a TV both do and
// read: the scenarios as keys, played the same way over the DevTools protocol, and a probe put
// into the page that writes down, in the page's own clock (performance.now), every animation
// frame, every key, every focus change, each large picture shown (room.tsx) and each card's art
// shown. Both sides summarize the
// probe's records the same way, and name the work in each late frame of a DevTools trace the same
// way, so a TV recording and a harness run compare line by line.

/** The probe, ES5 (it runs on a TV's Chromium too); window.__sm holds what it saw. */
export const PROBE = `(function () {
  if (window.__sm) return;
  var sm = window.__sm = { raf: [], keys: [], focus: [], hero: [], art: {}, marks: [], calls: [], tile: "" };
  var now = function () { return performance.now(); };
  // the page's own encodes and pixel reads on its thread: when, and which
  var count = function (owner, name) {
    var own = owner && owner[name];
    if (typeof own !== "function") return;
    owner[name] = function () {
      sm.calls.push([now(), name]);
      return own.apply(this, arguments);
    };
  };
  if (window.HTMLCanvasElement) count(HTMLCanvasElement.prototype, "toDataURL");
  if (window.CanvasRenderingContext2D) count(CanvasRenderingContext2D.prototype, "getImageData");
  count(window, "atob");
  var loop = function (t) {
    sm.raf.push(t);
    if (sm.raf.length > 40000) sm.raf.splice(0, 20000);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  document.addEventListener("keydown", function (e) { sm.keys.push([now(), e.keyCode]); }, true);
  var has = function (el, c) { return (" " + el.className + " ").indexOf(" " + c + " ") >= 0; };
  var seen = function (el, t) {
    if (el.nodeType !== 1 || typeof el.className !== "string") return;
    if (el.id && el.id.indexOf("f-") === 0 && has(el, "f")) sm.focus.push([t, el.id.slice(2)]);
    // the large picture that shows: the upper of the two places that is not clear
    if (has(el, "room-s") || (el.parentNode && has(el.parentNode, "room-s"))) {
      var at = has(el, "room-s") ? el.parentNode : el.parentNode.parentNode;
      var top = at.childNodes[at.childNodes[1].style.opacity > 0 ? 1 : 0];
      var pic = +top.style.opacity > 0 && top.firstChild;
      // (one just drawn is a canvas, with no address: a name of its own)
      var name = pic ? pic.src || (pic.smName = pic.smName || "drawn " + sm.hero.length) : "";
      if (name && name !== sm.tile) sm.hero.push([t, name]);
      sm.tile = name;
    }
    if (has(el, "os-art") && has(el, "on")) {
      var card = el.parentNode;
      while (card && card.nodeType === 1 && !has(card, "hm-card")) card = card.parentNode;
      if (card && card.id) (sm.art[card.id] = sm.art[card.id] || []).push(t);
    }
  };
  var watch = function () {
    new MutationObserver(function (list) {
      var t = now();
      for (var i = 0; i < list.length; i += 1) {
        var m = list[i];
        if (m.type === "attributes") {
          if (m.attributeName === "class" || has(m.target, "room-s")) seen(m.target, t);
        }
        else for (var j = 0; j < m.addedNodes.length; j += 1) {
          var added = m.addedNodes[j];
          seen(added, t);
          // a screen drawn whole with its focus already on an item inside it
          var lit = added.nodeType === 1 && added.querySelector && added.querySelector(".f[id^='f-']");
          if (lit) sm.focus.push([t, lit.id.slice(2)]);
        }
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
  };
  if (document.documentElement) watch(); else document.addEventListener("DOMContentLoaded", watch);
})();`;

/** The cards whose box is on the screen now (page-side, ES5): their element ids. */
export const VISIBLE_CARDS = `(function () {
  return Array.prototype.filter.call(document.querySelectorAll(".hm-card"), function (el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
  }).map(function (el) { return el.id; });
})()`;

/**
 * Whether OK may be pressed with focus on the element of this id: only on a Home card (it opens the
 * app's page), never on a button that installs or removes an app.
 */
export const okOpensApp = (id) => /^f-home-(card|all)-/.test(id ?? "");

// Keys by the TV's codes: "end" is Right, or Left right to left.
export const KEYS = { up: 38, down: 40, left: 37, right: 39, ok: 13, back: 10009 };
const step = (key, wait) => ({ key, wait });
const times = (n, key, wait) => Array.from({ length: n }, () => step(key, wait));
// a held key on the remote: the time between its repeated presses. Not measured on a TV yet: 50 ms
// until it is (the time between two keydown events of one held key)
const HELD = 50;

/**
 * The scenarios, in the order one run plays them from Home at rest after its start (each one starts
 * where the one before left the focus). `setup` keys are played before the measured window.
 */
export const SCENARIOS = [
  { name: "lift", setup: [step("down", 1500)], keys: [step("end", 1500)] },
  { name: "walk-rest", keys: times(4, "end", 400).concat([step(null, 1500)]) },
  { name: "walk-held", keys: times(5, "start", 100).concat([step(null, 1500)]) },
  { name: "hero", keys: [step("end", 2500)] },
  {
    name: "all-apps",
    keys: [step("down", 900), step("down", 900), step("up", 900), step("up", 1200)]
  },
  { name: "app-back", keys: [step("ok", 2000), step("back", 2000)] },
  // the same app page once more: what the first visit made and kept is not made again
  { name: "app-again", keys: [step("ok", 2000), step("back", 2000)] },
  {
    name: "tab",
    setup: [step("up", 800), step("up", 800)],
    keys: [step("end", 1500), step("start", 1500)]
  },
  // a quick walk, as a person crosses the shelf: from Home's button down to the first card, then
  // five cards at 130 ms a key; with the showcase's art three of them have a hero picture, the
  // last one too, so its picture decodes inside the window
  {
    name: "walk-paced",
    setup: [step("down", 1500), step("down", 1500)],
    keys: times(5, "end", 130).concat([step(null, 2500)])
  }
];
// From the top bar on, on a start of its own (Home's button has the focus, as at each start)
export const TABS = [
  // Search opened from the top bar for the first time: its keyboard and the phone's code come with it
  {
    name: "search",
    setup: times(3, "up", 800).concat([step("end", 1500)]),
    keys: [step("end", 2500)]
  },
  // Settings opened from the top bar for the first time: its panes come with it
  { name: "settings", keys: [step("end", 2500)] },
  // tab after tab as fast as a held key goes, each one before the screen before it is in: from
  // Settings to Home, to Settings, and back to Home
  {
    name: "hammer-tabs",
    keys: times(3, "start", HELD)
      .concat(times(3, "end", HELD), times(3, "start", HELD))
      .concat([step(null, 1500)])
  },
  // Down held from Home's top to its last row and Up held back to the top bar (more presses than
  // rows: a person holds on at either end, and a TV's own catalog has more rows)
  {
    name: "hammer-rows",
    setup: [step("down", 1500)],
    keys: times(8, "down", HELD)
      .concat(times(8, "up", HELD))
      .concat([step(null, 1500)])
  },
  // Right held 2 s along the first row and let go: the backdrop changes once, after the rest
  {
    name: "hold-right",
    setup: [step("down", 1500), step("down", 1500)],
    keys: times(40, "end", HELD).concat([step(null, 1500)])
  }
];

/** The place Testing, for who turned it on (bench-store.mjs), with 79 apps in its list. */
export const TESTING = [
  // opened from the top bar for the first time
  {
    name: "testing",
    setup: [step("up", 800), step("up", 800), step("end", 1500)],
    keys: [step("end", 2500)]
  },
  // from New to All, to the next one and back: the tiles change under the field
  {
    name: "testing-choose",
    setup: [step("down", 1500)],
    keys: [step("end", 1200), step("end", 1200), step("start", 1500)]
  },
  {
    name: "testing-walk",
    setup: [step("down", 1500)],
    keys: times(4, "end", 400).concat([step(null, 1500)])
  },
  {
    name: "testing-rows",
    keys: times(12, "down", HELD).concat([step(null, 900)], times(12, "up", HELD), [
      step(null, 1500)
    ])
  },
  {
    name: "testing-page",
    setup: [step("down", 1500)],
    keys: [step("ok", 2500), step("back", 2000)]
  },
  // Home with 81 apps: Down held through its rows and Up held back (the first Up of the way there
  // is Back's place in the list, the next the choices, then the bar)
  {
    name: "home-rows",
    setup: times(4, "up", 800).concat(times(2, "start", 1500), times(3, "down", 900)),
    keys: times(12, "down", HELD).concat([step(null, 900)], times(12, "up", HELD), [
      step(null, 1500)
    ])
  }
];

/**
 * An app's page with screenshots, from its first screenful down to its end and back up, a key at a
 * time as a person reads it: the focus goes over a screenshot both ways, and the page glides. It is
 * the second visit: the pictures are the kept copies, as on a TV (the first draws them itself).
 */
export const PAGE = [
  {
    name: "page-scroll",
    setup: [step("down", 1500), step("end", 1500), step("ok", 3000), step("back", 1500)].concat(
      step("ok", 2500)
    ),
    keys: times(7, "down", 450).concat(times(7, "up", 450), [step(null, 700)])
  },
  // an install from the app's page to its end: the buttons, the line and the steps change places
  {
    name: "install",
    setup: [step("back", 1500), step("ok", 2500)],
    keys: [step("ok", 3600)]
  },
  // the same with My apps opened on the way: the row goes to its new group
  {
    name: "install-list",
    setup: [step("back", 1500), step("end", 1500), step("ok", 2500)],
    keys: [step("ok", 1700), step("ok", 2400)]
  }
];

/**
 * Plays `steps` through the DevTools protocol's `send` as a remote sends them: each key `wait` ms
 * after the one before was sent, not after the page answered it. `rtl` turns "end" and "start"
 * around. `beforeOk` runs when the keys before OK are answered (a recorder checks the focus there).
 */
export async function play(send, steps, rtl, beforeOk = async () => undefined) {
  const sent = [];
  for (const s of steps) {
    if (s.key === "ok") {
      await Promise.all(sent);
      await beforeOk();
    }
    const side = { end: rtl ? KEYS.left : KEYS.right, start: rtl ? KEYS.right : KEYS.left };
    const code = side[s.key] ?? KEYS[s.key];
    if (code)
      for (const type of ["rawKeyDown", "keyUp"])
        sent.push(
          send("Input.dispatchKeyEvent", {
            type,
            windowsVirtualKeyCode: code,
            nativeVirtualKeyCode: code
          })
        );
    await new Promise((ok) => setTimeout(ok, s.wait));
  }
  await Promise.all(sent);
}

const pct = (xs, p) => {
  if (xs.length === 0) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const round = (x, k = 1) => (x === null || x === undefined ? null : Math.round(x * k) / k);

/**
 * The probe's records between `from` and `to` (page clock, ms): frame times from the animation
 * frames, key to focus drawn (the first frame after the focus moved), rest to hero picture shown
 * (from the last key), and art shown on cards.
 */
export function summarizeProbe(sm, from, to) {
  const raf = sm.raf.filter((t) => t >= from && t <= to);
  const deltas = raf.slice(1).map((t, i) => t - raf[i]);
  const keys = sm.keys.filter(([t]) => t >= from && t <= to);
  const drawnAfter = (t) => sm.raf.find((f) => f > t) ?? null;
  const keyToFocus = [];
  for (let k = 0; k < keys.length; k += 1) {
    const t = keys[k][0];
    // the focus this key moved: before the next key (one it did not move is no record of it)
    const next = k + 1 < keys.length ? keys[k + 1][0] : to;
    const moved = sm.focus.find(([ft]) => ft >= t && ft < next);
    const drawn = moved ? drawnAfter(moved[0]) : null;
    if (drawn !== null && drawn <= to) keyToFocus.push(drawn - t);
  }
  const lastKey = keys.length ? keys[keys.length - 1][0] : from;
  // (the picture that shows last: one of the stop before can still come in after the last key)
  const heroes = sm.hero.filter(([t]) => t >= lastKey && t <= to);
  const hero = heroes.find(([, src]) => src === heroes[heroes.length - 1][1]);
  const heroDrawn = hero ? drawnAfter(hero[0]) : null;
  return {
    frames: deltas.length,
    rafP50: round(pct(deltas, 50)),
    rafP95: round(pct(deltas, 95)),
    rafMax: round(deltas.length ? Math.max(...deltas) : null),
    rafOver17Pct: round(
      deltas.length ? (100 * deltas.filter((d) => d > 16.7 * 1.5).length) / deltas.length : null
    ),
    rafOver33Pct: round(
      deltas.length ? (100 * deltas.filter((d) => d > 33.4 * 1.25).length) / deltas.length : null
    ),
    // (an engine with toBlob never encodes on the page's thread; a start with kept art reads
    // pixels only of what has no file: letter tiles)
    encodes: (sm.calls ?? []).filter(
      ([t, name]) => t >= from && t <= to && (name === "toDataURL" || name === "atob")
    ).length,
    pixelReads: (sm.calls ?? []).filter(
      ([t, name]) => t >= from && t <= to && name === "getImageData"
    ).length,
    keyToFocusP50: round(pct(keyToFocus, 50)),
    keyToFocusMax: round(keyToFocus.length ? Math.max(...keyToFocus) : null),
    restToHero: heroDrawn === null ? null : round(heroDrawn - lastKey)
  };
}

/**
 * When the last of `cards` showed its last art before `to` (its icon, once kept: a letter tile or a
 * plate shows first), in ms after `firstHome` (page clock); null when one showed none.
 */
export function cardsShown(sm, cards, firstHome, to) {
  const times = cards.map((id) => {
    const shown = (sm.art[id] ?? []).filter((t) => t <= to);
    return shown.length ? shown[shown.length - 1] : null;
  });
  if (times.length === 0 || times.some((t) => t === null)) return null;
  return round(Math.max(...times) - firstHome);
}

// the work in a trace, by its event's name: what a slow frame waited for
const KIND = {
  FunctionCall: "script",
  EvaluateScript: "script",
  EventDispatch: "script",
  TimerFire: "script",
  FireAnimationFrame: "script",
  FireIdleCallback: "script",
  // (a network answer's handler: the page's first drawing of Home runs in one)
  XHRLoad: "script",
  XHRReadyStateChange: "script",
  RunMicrotasks: "script",
  "v8.callFunction": "script",
  "V8.Execute": "script",
  MajorGC: "gc",
  MinorGC: "gc",
  "BlinkGC.AtomicPauseMarkTransitiveClosure": "gc",
  ParseHTML: "parse",
  UpdateLayoutTree: "style",
  RecalculateStyles: "style",
  Layout: "layout",
  PrePaint: "paint",
  Paint: "paint",
  PaintImage: "paint",
  Layerize: "paint",
  UpdateLayer: "paint",
  UpdateLayerTree: "paint",
  Commit: "commit",
  ImageDecodeTask: "decode",
  "Decode Image": "decode",
  RasterTask: "raster",
  GPUTask: "gpu",
  "Display::DrawAndSwap": "draw"
};
// (work the page's own thread does; the others are counted on any thread)
const PAGE_KINDS = new Set(["script", "gc", "parse", "style", "layout", "paint", "commit"]);
const ms1 = (us) => Math.round(us / 100) / 10;

/**
 * The frames over one at 60 Hz in a trace between `from` and `to` (trace clock, us), and what ran
 * while each was due: the work by kind (script, gc, parse, style, layout, paint, commit on the
 * page's thread; decode, raster, gpu (the graphics chip's work) and draw (the compositor drawing
 * the frame: the graphics chip on a TV, software in a headless browser) on any thread; what tasks ran
 * beside the work named: "engine" on the page's thread, "compositor" on the compositor's, "gpu" on
 * the graphics chip's, which includes its wait for the screen; "wait": the time that work off the
 * page's thread did not run, as a decode that waits for a processor while a draw has it), longest
 * first, summed over the threads (raster runs on several at once), and the scripts by function. A frame is late
 * when the compositor dropped the frames before it (PipelineReporter); its window is from one
 * frame before the first dropped one to the one shown.
 * Returns [{ at (ms after `from`), ms, work: [[kind, ms]], scripts: [name ms], line }].
 */
export function frameWork(events, from, to) {
  // the page's thread: the renderer's main thread busiest in the window (a TV runs it in-process)
  const busiest = new Map();
  const names = new Map(
    events
      .filter((e) => e.ph === "M" && e.name === "thread_name")
      .map((e) => [e.pid + ":" + e.tid, e.args?.name])
  );
  for (const e of events)
    if (e.ts >= from && e.ts <= to && e.ph === "X") {
      const key = e.pid + ":" + e.tid;
      if (/^(CrRendererMain|Chrome_InProcRendererThread)$/.test(names.get(key) ?? ""))
        busiest.set(key, (busiest.get(key) ?? 0) + 1);
    }
  const page = [...busiest.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  // the frames, by their sequence: shown when one of its reporters was not dropped
  const seqs = new Map();
  for (const e of events) {
    const rep =
      e.ts >= from &&
      e.ts <= to &&
      e.name === "PipelineReporter" &&
      e.ph === "b" &&
      (e.args?.frame_reporter || e.args?.chrome_frame_reporter);
    if (!rep || !rep.state || rep.state === "STATE_NO_UPDATE_DESIRED") continue;
    const seen = seqs.get(rep.frame_sequence);
    seqs.set(rep.frame_sequence, {
      at: Math.min(seen?.at ?? e.ts, e.ts),
      shown: (seen?.shown ?? false) || rep.state !== "STATE_DROPPED"
    });
  }
  const late = [];
  let dropped = null;
  let missed = 0;
  for (const k of [...seqs.keys()].sort((a, b) => a - b)) {
    const f = seqs.get(k);
    if (!f.shown) {
      dropped ??= f.at;
      missed += 1;
      continue;
    }
    if (missed) late.push({ a: dropped - 16700, b: f.at, ms: ms1((missed + 1) * 16700) });
    dropped = null;
    missed = 0;
  }
  // each thread's events in the window, by start, nested: an event's own time is what its
  // children left. A late frame's events are found by a binary search: those that start in it,
  // and those that started at most a thread's longest event before it.
  const byThread = new Map();
  const longest = new Map();
  for (const e of events) {
    if (e.ph !== "X" || !(e.dur > 0) || e.ts >= to || e.ts + e.dur <= from - 16700) continue;
    const key = e.pid + ":" + e.tid;
    if (!byThread.has(key)) byThread.set(key, []);
    byThread.get(key).push(e);
    longest.set(key, Math.max(longest.get(key) ?? 0, e.dur));
  }
  for (const list of byThread.values()) list.sort((x, y) => x.ts - y.ts || y.dur - x.dur);
  const firstAt = (list, t) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].ts < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return late.map(({ a, b, ms }) => {
    const clip = (e) => Math.max(0, Math.min(e.ts + e.dur, b) - Math.max(e.ts, a));
    const work = new Map();
    const scripts = new Map();
    for (const [key, list] of byThread) {
      const inWindow = [];
      for (let i = firstAt(list, a - longest.get(key)); i < list.length && list[i].ts < b; i += 1)
        if (list[i].ts + list[i].dur > a) inWindow.push(list[i]);
      const own = inWindow.map(clip);
      // a task's own time: the page's engine, the compositor, or the graphics chip's thread
      const thread = names.get(key) ?? "";
      const task =
        key === page
          ? "engine"
          : /Gpu/.test(thread)
            ? "gpu"
            : /^(Compositor|VizCompositorThread)$/.test(thread)
              ? "compositor"
              : null;
      // an event with no kind of its own counts for the one it runs in (a draw's quads for the
      // draw, v8's work for its call), and a script for its function
      const kind = [];
      const label = [];
      const open = [];
      inWindow.forEach((e, i) => {
        while (open.length) {
          const p = inWindow[open[open.length - 1]];
          if (p.ts + p.dur > e.ts) break;
          open.pop();
        }
        const up = open.length ? open[open.length - 1] : null;
        const d = e.args?.data ?? {};
        kind[i] = KIND[e.name] ?? (/RunTask$/.test(e.name) ? task : up === null ? null : kind[up]);
        label[i] =
          e.name === "FunctionCall"
            ? (d.functionName || "(anonymous)") +
              (d.url
                ? " " + d.url.replace(/^.*\//, "") + ":" + String((d.lineNumber ?? 0) + 1)
                : "")
            : KIND[e.name] === "script" && !(/^v8\./i.test(e.name) && up !== null && label[up])
              ? e.name + (d.type ? " " + d.type : "")
              : up === null
                ? null
                : label[up];
        if (up !== null) own[up] -= clip(e);
        open.push(i);
      });
      inWindow.forEach((e, i) => {
        const k = kind[i];
        if (!k || (PAGE_KINDS.has(k) && key !== page) || own[i] <= 0) return;
        // off the page's thread, only the share of its time the event ran (its thread's time):
        // the rest it waited, for a processor mostly
        const ran = key === page || !(e.tdur >= 0) ? 1 : Math.min(1, e.tdur / e.dur);
        work.set(k, (work.get(k) ?? 0) + own[i] * ran);
        if (ran < 1) work.set("wait", (work.get("wait") ?? 0) + own[i] * (1 - ran));
        if (k === "script") scripts.set(label[i], (scripts.get(label[i]) ?? 0) + own[i]);
      });
    }
    const sorted = (m) =>
      [...m.entries()].filter(([, us]) => us >= 1000).sort((x, y) => y[1] - x[1]);
    const named = sorted(work).map(([kind, us]) => [kind, ms1(us)]);
    const fns = sorted(scripts)
      .slice(0, 3)
      .map(([name, us]) => name + " " + String(ms1(us)));
    const at = Math.round((b - from) / 1000);
    return {
      at,
      ms,
      work: named,
      scripts: fns,
      line:
        String(ms) +
        " ms at " +
        String(at) +
        ": " +
        (named.map(([kind, t]) => kind + " " + String(t)).join(", ") ||
          "no work over 1 ms on the page's threads (the display's own)") +
        (fns.length ? " (" + fns.join(", ") + ")" : "")
    };
  });
}
