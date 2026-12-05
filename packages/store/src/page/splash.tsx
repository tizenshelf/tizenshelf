// SPDX-License-Identifier: GPL-3.0-only
// <Splash>: what the TV shows while the store service starts (a cold start takes 5-8 s). The mark
// assembles (tile, then the shelf, then the square settling in, on the store's one arrival curve),
// the "Starting" text fades in, and a shelf below keeps being stocked with app tiles in the mark's
// warm range until the store answers. Only transform and opacity move (composited on the TV). Nothing
// shows for the first 200 ms, so a warm start (the store answers at once) is not a flash. The
// resting style is the finished picture: with animations off the screen is complete. With reduced
// motion asked for, the same steps fade in place.

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { h, type VNode } from "preact";
import { addCss } from "./css";
import { t } from "./i18n";
import { At } from "./kit";
import { ev, shadows } from "./tokens";

const OUT = ev.ease; // the store's one arrival curve
// the shelf is stocked with tiles in the mark's own warm range, light to deep
const TILES = ["#ffd3a8", "#ffb07a", "#ff8a4c", "#f06a3a", "#e5532e", "#c4432a"];
const PERIOD = 4000; // one stocking of the shelf
const STAGGER = 160;

/** One animation: name, duration, delay (ms) and easing; `both` keeps the start state while waiting. */
const anim = (name: string, ms: number, delay: number, ease: string): string =>
  "animation:" + name + " " + ms + "ms " + ease + " " + delay + "ms both";

addCss(
  [
    ".os-sp-mark{position:relative;width:128px;height:128px}",
    ".os-sp-mark>*{position:absolute;left:0;top:0}",
    ".os-sp-tile{width:128px;height:128px;border-radius:30px;background:linear-gradient(135deg,#ffc58a,#ff8a4c 55%,#e5532e);" +
      anim("os-sp-in", 480, 200, OUT) +
      "}",
    ".os-sp-shelf{" + anim("os-sp-rise", 420, 380, OUT) + "}",
    ".os-sp-sq{left:49px;top:30px;width:30px;height:30px;border-radius:8px;background:#fff;" +
      anim("os-sp-drop", 340, 640, OUT) +
      "}",
    ".os-splash h1{" + anim("os-sp-fade", 420, 760, OUT) + "}",
    ".os-splash p{" + anim("os-sp-fade", 420, 860, OUT) + "}",
    // the shelf: a 4 px line under six 48 px tiles, centred under the text
    ".os-sp-row{position:absolute;left:708px;top:800px;width:504px;height:52px}",
    ".os-sp-line{position:absolute;left:0;top:48px;width:504px;height:4px;border-radius:2px;background:" +
      ev.hair +
      ";" +
      anim("os-sp-line", 640, 1000, OUT) +
      "}",
    ".os-sp-row i{position:absolute;top:0;width:48px;height:48px;border-radius:11px;box-shadow:" +
      shadows.icon +
      ";animation:os-sp-stock " +
      PERIOD +
      "ms linear infinite both}",
    "@keyframes os-sp-in{0%{opacity:0;transform:scale(.86)}100%{opacity:1;transform:none}}",
    "@keyframes os-sp-rise{0%{opacity:0;transform:translateY(12px)}100%{opacity:1;transform:none}}",
    "@keyframes os-sp-drop{0%{opacity:0;transform:translateY(-72px)}30%{opacity:1}100%{opacity:1;transform:none}}",
    "@keyframes os-sp-fade{0%{opacity:0}100%{opacity:1}}",
    "@keyframes os-sp-line{0%{transform:scaleX(0)}100%{transform:none}}",
    // placed (480 ms), on the shelf, taken off (400 ms), gone until the next round
    "@keyframes os-sp-stock{0%{opacity:0;transform:translateY(-40px);animation-timing-function:" +
      OUT +
      "}12%{opacity:1;transform:none}70%{opacity:1}80%{opacity:0}100%{opacity:0}}",
    "@keyframes os-sp-stock-r{0%{opacity:0}12%{opacity:1}70%{opacity:1}80%{opacity:0}100%{opacity:0}}",
    "@media (prefers-reduced-motion:reduce){" +
      ".os-sp-tile,.os-sp-shelf,.os-sp-sq,.os-sp-line{animation-name:os-sp-fade}" +
      ".os-sp-row i{animation-name:os-sp-stock-r}}"
  ].join("")
);

const SHELF =
  '<path d="M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round"/>';

export function Splash(): VNode {
  return (
    <At x={0} y={0} w={1920} h={1080} class="os-start os-splash">
      <div class="os-sp-mark">
        <div class="os-sp-tile" />
        {h("svg", {
          class: "os-sp-shelf",
          width: 128,
          height: 128,
          viewBox: "0 0 64 64",
          dangerouslySetInnerHTML: { __html: SHELF }
        } as object)}
        <div class="os-sp-sq" />
      </div>
      <h1>{t("start.title")}</h1>
      <p>{t("start.body")}</p>
      <div class="os-sp-row">
        <div class="os-sp-line" />
        {TILES.map((color, i) => (
          <i
            key={color}
            style={{
              left: 48 + i * 72,
              background: color,
              animationDelay: String(1300 + i * STAGGER) + "ms"
            }}
          />
        ))}
      </div>
    </At>
  );
}
