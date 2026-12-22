// SPDX-License-Identifier: GPL-3.0-only
// The two scenes of the home page, as CSS: the opening (the store's Home on the TV) and the three
// steps. Each value is one CSS animation over the whole scene, so all of them stay in step; only
// transform and opacity move. The page's own styles hold the state before and after: without a
// script, or with less motion, no scene runs. site.js adds "set" (the first moment) and "play".

/** The places on the TV's screen, in its own pixels (1920 x 1080): left, top, width, height. */
const PLACES = {
  words: [84, 220, 1020, 236],
  status: [84, 552, 700, 48],
  buttons: [72, 448, 520, 116],
  tile: [1424, 156, 400, 400],
  "focus-nuvio": [81, 649, 278, 278],
  "focus-tizentube": [377, 649, 278, 278]
};

const FADE = "var(--fade)";
const OUT = "var(--out)";
const RING = "cubic-bezier(.2, .9, .25, 1)";

/**
 * A scene of `total` ms that plays in `root`. The function it returns adds one part's moves in one
 * property: its first value, then [at ms, for ms, to, easing] for each move.
 */
function scene(root, total) {
  const rules = [];
  const parts = new Map();
  const at = (ms) => `${((ms / total) * 100).toFixed(2)}%`;
  const move = (selector, property, first, moves) => {
    const name = `${root}-${String(rules.length)}`;
    let now = first;
    let frames = `0% { ${property}: ${String(now)} }`;
    for (const [start, length, to, easing = FADE] of moves) {
      frames += ` ${at(start)} { ${property}: ${String(now)}; animation-timing-function: ${easing} }`;
      frames += ` ${at(start + Math.max(length, 1))} { ${property}: ${String(to)} }`;
      now = to;
    }
    rules.push(`@keyframes ${name} { ${frames} 100% { ${property}: ${String(now)} } }`);
    parts.set(selector, [...(parts.get(selector) ?? []), `${name} ${String(total)}ms linear both`]);
  };
  const css = () =>
    [
      ...rules,
      ...[...parts].map(([part, runs]) => `.${root}.set ${part} { animation: ${runs.join(", ")} }`)
    ].join("\n");
  return {
    fade: (selector, first, moves) => move(selector, "opacity", first, moves),
    shift: (selector, first, moves) => move(selector, "transform", first, moves),
    css
  };
}

/** Down at 700, to the shelf; Right at 1300, to the next app: the words, the picture and the light follow. */
function opening() {
  const { fade, shift, css } = scene("hero", 2200);
  // of each app: from when to when the focus is on its card, and when what it shows is there
  const stops = [
    ["nuvio", 700, 1300],
    ["tizentube", 1300]
  ];
  stops.forEach(([app, from, to], i) => {
    const comes = from + 160;
    const goes = to + 160;
    const shown = i ? 0 : 1;
    // the light of the app, on the TV and on the page round it
    fade(`.light-${app}`, shown, [
      ...(i ? [[comes, 360, 1]] : []),
      ...(to ? [[goes, 360, 0]] : [])
    ]);
    for (const part of ["words", "status"])
      fade(`.${part}-${app}`, shown, [
        ...(i ? [[comes, 200, 1]] : []),
        ...(to ? [[to, 90, 0]] : [])
      ]);
    // the next picture comes over this one, which then goes
    fade(`.tile-${app}`, shown, [
      ...(i ? [[comes, 240, 1]] : []),
      ...(to ? [[goes + 240, 1, 0]] : [])
    ]);
    fade(`.focus-${app}`, 0, [[from, 1, 1], ...(to ? [[to, 1, 0]] : [])]);
    shift(`.focus-${app} img`, "scale(.9)", [[from, 240, "none", RING]]);
  });
  fade(".buttons-install", 1, [[700, 1, 0]]);
  fade(".buttons-rest", 0, [[700, 1, 1]]);
  return css();
}

/** Developer mode opens at 1300; the TV restarts at 3000; Home is back with the new tile. */
function steps() {
  const { fade, shift, css } = scene("steps", 4600);
  [100, 1300, 3000].forEach((start, i) => {
    shift(`li:nth-child(${String(i + 1)}) .segment i`, "scaleX(0)", [[start, 420, "none", OUT]]);
  });
  fade(".scrim", 0, [
    [1300, 200, 0.72],
    [3000, 200, 1],
    [3450, 420, 0]
  ]);
  fade(".dialog", 0, [
    [1400, 120, 1],
    [3000, 120, 0]
  ]);
  shift(".dialog", "scale(.94)", [[1400, 340, "none", OUT]]);
  fade(".after", 0, [[3220, 1, 1]]);
  fade(".new-tile", 0, [[3560, 120, 1]]);
  shift(".new-tile", "scale(.91)", [[3560, 460, "none", OUT]]);
  return css();
}

const percent = (value, of) => `${((value / of) * 100).toFixed(3)}%`;
const places = Object.entries(PLACES).map(
  ([name, [left, top, width, height]]) =>
    `.screen .${name} { left: ${percent(left, 1920)}; top: ${percent(top, 1080)}; width: ${percent(width, 1920)}; height: ${percent(height, 1080)} }`
);

export const filmCss = `${places.join("\n")}
@media (prefers-reduced-motion: no-preference) {
${opening()}
${steps()}
.set:not(.play) * { animation-play-state: paused !important }
}
`;
