// SPDX-License-Identifier: GPL-3.0-only
// What smooth.mjs (the page in the harness) and a recorder of the page on a TV both do and
// read: the scenarios as keys, and a probe put into the page that writes down, in the page's own
// clock (performance.now), every animation frame, every key, every focus change, each hero picture
// (or its icon's colour) shown (under its veil, in the backdrop's slot that shows) and each card's art shown. Both sides
// summarize the probe's records the same way, so a TV recording and a harness run compare line by
// line.

/** The probe, ES5 (it runs on a TV's Chromium too); window.__sm holds what it saw. */
export const PROBE = `(function () {
  if (window.__sm) return;
  var sm = window.__sm = { raf: [], keys: [], focus: [], hero: [], art: {}, marks: [], calls: [], bare: [] };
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
    // a frame with a hero's picture, or its icon's colour, and no veil over its edge
    var slot = document.querySelector(".os-bd-l.on");
    if (slot && slot.querySelector(".pic.on,.tint.on") && !slot.querySelector(".veil.on")) sm.bare.push(t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  document.addEventListener("keydown", function (e) { sm.keys.push([now(), e.keyCode]); }, true);
  var has = function (el, c) { return (" " + el.className + " ").indexOf(" " + c + " ") >= 0; };
  var seen = function (el, t) {
    if (el.nodeType !== 1 || typeof el.className !== "string") return;
    if (el.id && el.id.indexOf("f-") === 0 && has(el, "f")) sm.focus.push([t, el.id.slice(2)]);
    // a hero shows: its picture or its icon's colour itself, its veil or its backdrop's slot turned on, and now all three are
    // (a picture that decodes late in the slot that is hidden is not one a person sees)
    if (has(el, "pic") || has(el, "tint") || has(el, "veil") || has(el, "os-bd-l")) {
      var slot = el;
      while (slot && !has(slot, "os-bd-l")) slot = slot.parentNode && slot.parentNode.nodeType === 1 ? slot.parentNode : null;
      var pic = slot && has(slot, "on") && slot.querySelector(".veil.on") ? slot.querySelector(".pic.on,.tint.on") : null;
      // (one just drawn is a canvas, with no address: a name of its own)
      if (pic) sm.hero.push([t, pic.getAttribute("src") || (pic.smName = pic.smName || "drawn " + sm.hero.length)]);
    }
    if (has(el, "os-art") && has(el, "on")) {
      var card = el.parentNode && el.parentNode.parentNode && el.parentNode.parentNode.parentNode;
      if (card && card.id) (sm.art[card.id] = sm.art[card.id] || []).push(t);
    }
  };
  var watch = function () {
    new MutationObserver(function (list) {
      var t = now();
      for (var i = 0; i < list.length; i += 1) {
        var m = list[i];
        if (m.type === "attributes") seen(m.target, t);
        else for (var j = 0; j < m.addedNodes.length; j += 1) {
          var added = m.addedNodes[j];
          seen(added, t);
          // a screen drawn whole with its focus already on an item inside it
          var lit = added.nodeType === 1 && added.querySelector && added.querySelector(".f[id^='f-']");
          if (lit) sm.focus.push([t, lit.id.slice(2)]);
        }
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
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
  },
  // Search opened from the top bar for the first time: its keyboard and the phone's code come with it
  {
    name: "search",
    setup: times(3, "up", 800).concat([step("end", 1500)]),
    keys: [step("end", 2500)]
  },
  // Settings opened from the top bar for the first time: its panes come with it
  { name: "settings", keys: [step("end", 2500)] }
];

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
    unveiled: (sm.bare ?? []).filter((t) => t >= from && t <= to).length,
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
