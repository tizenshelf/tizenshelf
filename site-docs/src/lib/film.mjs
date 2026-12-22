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
  bar: [124, 524, 384, 4],
  tile: [1424, 156, 400, 400],
  card: [96, 664, 248, 248],
  sub: [84, 970, 260, 44],
  "focus-nuvio": [81, 649, 278, 278],
  "focus-tizentube": [377, 649, 278, 278],
  "focus-jellyfin": [673, 649, 278, 278]
};

const FADE = "var(--fade)";
const OUT = "var(--out)";
const RING = "cubic-bezier(.2, .9, .25, 1)";
const EVEN = "linear";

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

/** OK on Install at 700; Down at 1500; Right at 1900 and 2900; Nuvio is installed at 3650. */
function opening() {
  const { fade, shift, css } = scene("hero", 4500);
  // the light of the app with the focus, on the TV and on the page round it
  fade(".light-nuvio", 1, [
    [770, 300, 0.3],
    [900, 600, 0.5, EVEN],
    [2060, 360, 0]
  ]);
  fade(".light-tizentube", 0, [
    [2060, 360, 1],
    [3060, 360, 0]
  ]);
  fade(".light-jellyfin", 0, [[3060, 360, 1]]);

  fade(".words-nuvio", 1, [[1900, 90, 0]]);
  fade(".words-tizentube", 0, [
    [2060, 200, 1],
    [2900, 90, 0]
  ]);
  fade(".words-jellyfin", 0, [[3060, 200, 1]]);

  fade(".status-nuvio", 1, [[770, 1, 0]]);
  fade(".status-down", 0, [
    [770, 200, 1],
    [1900, 90, 0]
  ]);
  fade(".status-tizentube", 0, [
    [2060, 200, 1],
    [2900, 90, 0]
  ]);
  fade(".status-jellyfin", 0, [[3060, 200, 1]]);

  fade(".tile-nuvio", 1, [[2300, 1, 0]]);
  fade(".tile-tizentube", 0, [
    [2060, 240, 1],
    [3300, 1, 0]
  ]);
  fade(".tile-jellyfin", 0, [[3060, 240, 1]]);

  // Install becomes the download's bar; the focus leaves it on Down
  fade(".buttons-install", 1, [[770, 1, 0]]);
  fade(".buttons-well", 0, [
    [770, 120, 1],
    [1500, 1, 0]
  ]);
  fade(".buttons-down", 0, [
    [1500, 1, 1],
    [1980, 80, 0]
  ]);
  fade(".bar", 0, [
    [770, 120, 1],
    [1980, 80, 0]
  ]);
  fade(".buttons-rest", 0, [[2060, 200, 1]]);

  const focus = { nuvio: [1500, 1900], tizentube: [1900, 2900], jellyfin: [2900] };
  for (const [app, [from, to]] of Object.entries(focus)) {
    fade(`.focus-${app}`, 0, [[from, 1, 1], ...(to ? [[to, 1, 0]] : [])]);
    shift(`.focus-${app} img`, "scale(.9)", [[from, 240, "none", RING]]);
  }

  // the download: the bar fills, and the dark copy slides off the tile and the card
  const filled = [
    [950, 9],
    [1170, 20],
    [1400, 33],
    [1640, 45],
    [1950, 58],
    [2300, 72],
    [2650, 86],
    [3000, 100]
  ];
  const each = (value) => filled.map(([start, percent]) => [start, 180, value(percent), EVEN]);
  shift(
    ".bar i",
    "scaleX(0)",
    each((percent) => `scaleX(${String(percent / 100)})`)
  );
  fade(".fill.tile", 0, [
    [770, 240, 1],
    [2060, 200, 0]
  ]);
  fade(".fill.card", 0, [[770, 240, 1]]);
  shift(
    ".fill > div",
    "none",
    each((percent) => `translateY(${String(-percent)}%)`)
  );
  shift(
    ".fill > div > img",
    "none",
    each((percent) => `translateY(${String(percent)}%)`)
  );

  fade(".sub-video", 1, [[770, 1, 0]]);
  fade(".sub-down", 0, [
    [770, 200, 1],
    [3650, 1, 0]
  ]);
  fade(".sub-in", 0, [[3650, 200, 1]]);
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
