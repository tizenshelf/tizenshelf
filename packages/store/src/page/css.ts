// SPDX-License-Identifier: GPL-3.0-only
// page.css, generated from the tokens (Chromium 47 has no custom properties, so values are
// substituted here). The build fails on `var(`, `display: grid`, `gap:` and `backdrop-filter`.
// Class names are "os-*"; screens add their own rules in their own `css` export collected below
// via `addCss(text)` (call it at module load, using the same tokens).

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { colors, ev, move, type } from "./tokens";

const c = colors;
const extra: string[] = [];
/** Screens register their own CSS (a string built from tokens) at module load. */
export function addCss(text: string): void {
  extra.push(text);
}

const base = [
  '@font-face{font-family:"Overpass";src:url(overpass.woff2) format("woff2");font-weight:400 900}',
  "html,body{margin:0;height:100%;overflow:hidden;background:" + c.ground + "}",
  "*{box-sizing:border-box}",
  ".os-frame{position:relative;width:1920px;height:1080px;overflow:hidden;background:" +
    c.ground +
    ";color:" +
    c.text +
    ";font-family:" +
    type.family +
    ";font-size:" +
    type.body +
    "px;line-height:1.3;font-variant-numeric:tabular-nums}",
  ".os-ic{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}",
  ".os-mark{stroke:none}",
  // right-to-left: arrows flip
  "html[dir=rtl] .os-flip{transform:scaleX(-1)}",
  ".os-mu{color:" + c.muted + "}",
  ".os-label{font-size:" + String(type.secondary) + "px;font-weight:600;color:" + c.muted + "}",
  ".os-caps{font-size:" +
    type.caps +
    "px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:" +
    c.muted +
    "}",
  ".os-stub{position:absolute;left:96px;top:200px;font-size:64px;color:" + c.muted + "}",
  // Focus, one recipe per kind. A row (a list line, a setting) takes a translucent plate, its
  // icon lifts and its text brightens; only buttons and keys turn white, so the one white thing
  // on screen is always small. Only the icon's transform animates.
  ".os-row.f{background:" + ev.plate + ";color:" + ev.text + "}",
  // the icon grows from its start edge, which stays on the margin
  ".os-row .os-appicon{transform-origin:0 50%;transition:" + move("transform", ev.ms.focus) + "}",
  "html[dir=rtl] .os-row .os-appicon{transform-origin:100% 50%}",
  ".os-row.f .os-appicon{transform:scale(" + String(ev.lift.icon) + ")}",
  ".os-row.f .os-mu,.os-row.f .os-label{color:" + ev.mutedLit + "}",
  // facts set side by side: a 1 px hairline, 24 px clear on each side, in place of a dot
  ".os-sep{display:inline-block;width:1px;height:20px;margin:0 24px;vertical-align:middle;background:" +
    ev.sep +
    "}",
  // buttons: a light fill at rest; focused, the one white plate on screen, lifted. The
  // plate and the text swap at once; only the scale and the shadow layer's opacity move. The
  // plate (:after) and its shadow (:before) lift, behind the words: the words never move or
  // scale, so a label stays exactly where it was (a scaled label is drawn again at its new size
  // when the lift ends, and its line lands a pixel off on the TV).
  // 78 px high, body type, at least 220 px wide; a component's own size (a square, a row's
  // action) is one class after this, so it wins by order
  ".os-btn{position:relative;z-index:0;display:inline-flex;align-items:center;justify-content:center;height:78px;min-width:220px;max-width:100%;padding:0 48px;border-radius:" +
    ev.radius.button +
    "px;font-size:" +
    type.body +
    "px;font-weight:600;letter-spacing:-.01em;white-space:nowrap;color:" +
    ev.text +
    "}",
  ".os-btn:before,.os-btn:after{content:'';position:absolute;z-index:-1;left:0;top:0;right:0;bottom:0;border-radius:" +
    ev.radius.button +
    "px;transition:" +
    move("transform", ev.ms.focus) +
    "," +
    move("opacity", ev.ms.focus) +
    "}",
  ".os-btn:before{box-shadow:" + ev.shadow.button + ";opacity:0}",
  ".os-btn:after{background:" + ev.fill + "}",
  ".os-btn.f{color:" + ev.ink + "}",
  ".os-btn.f:before,.os-btn.f:after{transform:scale(" + String(ev.lift.button) + ")}",
  ".os-btn.f:before{opacity:1}",
  ".os-btn.f:after{background:" + ev.text + "}",
  ".os-btn>*+*{margin-left:14px}",
  // Overpass's ascender is taller than its descender, so a line centred in a box sits about
  // .1 em high (3 px on a 30 px label). The words of buttons and tabs come down by that much;
  // icons beside them are drawn on the centre already and stay.
  ".os-btn>.os-mq,.os-tab>span:not(.os-rail-ic),.os-tab>em,.os-tab>b{position:relative;top:.1em}",
  // a button no wider than its row: its label then ends in an ellipsis (a marquee when focused)
  // the primary action keeps its whole label; the buttons beside it give way
  ".os-btn.pri{flex-shrink:0}",
  // one-line labels (kit Label): ellipsis at rest, the inner span slides while focused (focusable.tsx)
  ".os-mq{display:block;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}",
  ".os-mq.run{text-overflow:clip}",
  ".os-mq.run>span{display:inline-block}",
  // a screen comes in: it rises a little. Only by transform: a fading full screen is drawn off
  // screen every frame (measured: a third of the frames lost under 6x throttling)
  "@keyframes os-in{from{transform:translateY(28px)}to{transform:none}}",
  // (a box of its own the size of the frame: while it moves, it is what its boxes are placed in)
  ".os-scr{position:absolute;left:0;top:0;width:1920px;height:1080px;animation:os-in " +
    ev.ms.enter +
    "ms " +
    ev.ease +
    " backwards}",
  // reduced motion: things change in place; only the backdrop still crossfades
  "@media (prefers-reduced-motion:reduce){.os-scr{animation:none}.os-btn,.ev *,.os-bar *{transition-duration:0s!important}}",
  // badge, meta
  ".os-badge{display:inline-flex;align-items:center}",
  ".os-badge>*+*{margin-left:12px}",
  ".os-meta{display:flex;align-items:center;font-size:24px;font-weight:600;color:" +
    c.muted +
    ";white-space:nowrap}",
  ".os-meta>span{display:flex;align-items:center;flex:none}",
  ".os-meta>.os-meta-x{display:block;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}",
  ".os-meta>span>*+*{margin-left:12px}",
  ".os-meta>*+*{margin-left:30px}",
  ".os-appicon{display:flex;align-items:center;justify-content:center;overflow:hidden;color:#fff;font-weight:900}",
  // the letter comes down by Overpass's .1 em of extra ascent, onto the tile's centre
  ".os-appicon>span{position:relative;top:.1em}",
  ".os-rail-ic{display:flex}",
  // a status line under a message's buttons (kit Empty)
  ".os-empty-st{display:flex;align-items:center;margin-top:40px;font-size:" +
    type.secondary +
    "px;color:" +
    ev.muted +
    "}.os-empty-st>*+*{margin-left:18px}",
  // the starting screen: the one centred screen, the mark over its line
  ".os-start{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 96px;text-align:center}",
  ".os-start h1{margin:44px 0 16px;font-size:" +
    type.title +
    "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
  ".os-start p{margin:0;max-width:1100px;font-size:" +
    type.body +
    "px;line-height:1.4;color:" +
    ev.muted +
    "}",
  // a full-screen message (nothing to show, a start that cannot finish): on the grid where a
  // screen's title sits, the sentence under it, the actions under that
  ".os-empty h1{margin:0 0 16px;font-size:" +
    type.title +
    "px;font-weight:700;letter-spacing:-.03em;line-height:1.1}",
  ".os-empty p{margin:0;max-width:1100px;font-size:" +
    type.body +
    "px;line-height:1.4;color:" +
    ev.muted +
    "}",
  ".os-empty .os-acts{display:flex;margin-top:48px}"
];

const SIDES = /^(margin|padding)-(left|right)$|^(left|right)$/;
const swap = (name: string): string =>
  name.replace(/left|right/, (m) => (m === "left" ? "right" : "left"));

/**
 * The right-to-left twin of every rule that names a side: `margin-left:14px` gets
 * `html[dir=rtl] sel{margin-right:14px;margin-left:0}`, `right:-8px` gets `left:-8px;right:auto`,
 * and `text-align:left|right` swaps. Screens write their rules once, left-to-right.
 */
export function mirrored(css: string): string {
  const out: string[] = [];
  for (const rule of css.split("}")) {
    const open = rule.indexOf("{");
    // at-rules, and rules written for right-to-left already, have no twin
    if (open < 0 || rule.trim().startsWith("@") || rule.includes("html[dir=rtl]")) continue;
    const own: Record<string, string> = {};
    for (const decl of rule.slice(open + 1).split(";")) {
      const colon = decl.indexOf(":");
      if (colon > 0) own[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim();
    }
    const decls: string[] = [];
    for (const name in own) {
      const value = own[name];
      // a rule that sets both sides alike reads the same both ways
      if (SIDES.test(name) && own[swap(name)] !== value) {
        decls.push(swap(name) + ":" + value);
        // the side the rule used to set is cleared, unless the rule sets both sides itself
        if (!(swap(name) in own)) {
          decls.push(name + ":" + (name === "left" || name === "right" ? "auto" : "0"));
        }
      } else if (name === "text-align" && (value === "left" || value === "right")) {
        decls.push("text-align:" + swap(value));
      }
    }
    if (decls.length === 0) continue;
    const selector = rule
      .slice(0, open)
      .split(",")
      .map((part) => "html[dir=rtl] " + part.trim())
      .join(",");
    out.push(selector + "{" + decls.join(";") + "}");
  }
  return out.join("\n");
}

/** The whole stylesheet, followed by its right-to-left twins. */
export function pageCss(): string {
  const css = base.concat(extra).join("\n");
  return css + "\n" + mirrored(css) + "\n";
}
