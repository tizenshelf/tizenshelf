// SPDX-License-Identifier: GPL-3.0-only
// page.css, generated from the tokens (Chromium 47 has no custom properties, so values are
// substituted here). The build fails on `var(`, `display: grid`, `gap:` and `backdrop-filter`.
// Class names are "os-*"; screens add their own rules in their own `css` export collected below
// via `addCss(text)` (call it at module load, using the same tokens).

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { colors, contrast, ev, move, type } from "./tokens";

const c = colors;
const extra: string[] = [];
/** Screens register their own CSS (a string built from tokens) at module load. */
export function addCss(text: string): void {
  extra.push(text);
}

/**
 * For a box that cuts its line: room over the letters for the scripts that are taller than Latin
 * (Chinese, Thai vowels, Arabic marks), taken from the space over it, so that nothing moves.
 */
export const tall = (marginTop = "0px", room = ".4em"): string =>
  "padding-top:" + room + ";margin-top:calc(" + marginTop + " - " + room + ")";

/**
 * The same for a box of one line, with room under it too: Arabic letters go lower than Latin ones.
 * (All of it comes from the margin over the box: two negative margins that meet are one.)
 */
export const tallLine = (marginTop = "0px"): string =>
  "position:relative;top:.2em;padding-top:.4em;padding-bottom:.2em;margin-top:calc(" +
  marginTop +
  " - .6em)";

const base = [
  '@font-face{font-family:"Overpass";src:url(overpass.woff2) format("woff2");font-weight:400 900}',
  // Vietnamese letters: without them the TV puts the second accent of "ế" on the next letter (a
  // name of its own: a page start adds "Overpass" once more, which would go before this part)
  '@font-face{font-family:"Overpass Vietnamese";src:url(overpass-vi.woff2) format("woff2");font-weight:400 900;unicode-range:U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+1EA0-1EF9}',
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
  // a block of text cut to a number of lines (-webkit-line-clamp, set where it is used)
  ".os-clamp{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}",
  ".os-label{font-size:" + String(type.secondary) + "px;font-weight:600;color:" + c.muted + "}",
  // words in the attention colour, one rule for every screen's
  ".ap-r .g.w,.ma-l.warn,.ma-row.x .ma-l.warn,.os-li em.warn,.os-hr.w b{color:" +
    ev.attention +
    "}",
  // Focus, one recipe per kind. A row (a list line, a setting) takes a translucent plate, its
  // icon lifts and its text brightens; only buttons and keys turn white, so the one white thing
  // on screen is always small. Only the icon's transform animates.
  ".os-row.f{background:" + ev.plate + "}",
  // high contrast (tokens.ts): the focus is one white ring, at the plate's edge, inside it
  "html.os-hc .os-row.f{box-shadow:inset 0 0 0 4px #fff}",
  // the icon grows from its start edge, which stays on the margin
  ".os-row .os-appicon{transform-origin:0 50%;transition:" + move("transform", ev.ms.focus) + "}",
  "html[dir=rtl] .os-row .os-appicon{transform-origin:100% 50%}",
  // a row's icon, focused, as a card's: grown, in the ring
  ".os-row.f .os-appicon{transform:scale(" +
    String(ev.lift.icon) +
    ");box-shadow:" +
    ev.ring +
    "!important}",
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
  // the shadow reaches past the button, so even unseen it overlaps the button beside it, and the
  // browser makes that one a layer of its own: hidden while the button has no focus (once its
  // fade has ended)
  ".os-btn:before{box-shadow:" +
    ev.shadow.button +
    ";opacity:0;visibility:hidden;transition:" +
    move("transform", ev.ms.focus) +
    "," +
    move("opacity", ev.ms.focus) +
    ",visibility 0s linear " +
    String(ev.ms.focus) +
    "ms}",
  ".os-btn:after{background:" + ev.fill + "}",
  ".os-btn.f{color:" + ev.ink + "}",
  ".os-btn.f:before,.os-btn.f:after{transform:scale(" + String(ev.lift.button) + ")}",
  ".os-btn.f:before{opacity:1;visibility:visible;transition-delay:0s}",
  ".os-btn.f:after{background:" + ev.text + "}",
  // pressed: back down to its size at rest, at once (keys.ts takes the class off again)
  ".os-btn.f.p:before,.os-btn.f.p:after{transform:scale(1);transition-duration:" +
    String(ev.ms.press) +
    "ms}",
  ".os-btn>*+*{margin-left:14px}",
  // Overpass's ascender is taller than its descender, so a line centred in a box sits about
  // .1 em high (3 px on a 30 px label). The words of buttons and tabs come down by that much;
  // icons beside them are drawn on the centre already and stay.
  ".os-tab>span:not(.os-rail-ic),.os-tab>b{position:relative;top:.1em}",
  // a button no wider than its row: its label then ends in an ellipsis (a marquee when focused)
  // the primary action keeps its whole label; the buttons beside it give way
  ".os-btn.pri{flex-shrink:0}",
  // one-line labels (kit Label): ellipsis at rest, the inner span slides while focused (focusable.tsx)
  ".os-mq{display:block;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;" +
    tallLine() +
    "}",
  // (the letters of a button, set lower as above)
  ".os-btn>.os-mq{top:.3em}",
  ".os-mq[dir]{text-align:-webkit-match-parent}",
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
    " backwards}.os-scr.still{animation:none}",
  // Home under another screen is moved off the frame, not taken out of the page: its
  // boxes and its layers stay, so Back lays nothing out and draws nothing again (a TV's Back key
  // laid out 290 boxes and drew 27 tiles again, 100 ms before Home showed)
  // (under an app's page only its parts move: home.tsx, .under)
  '.os-scr[data-held="1"]{animation:none;transform:translateX(-1920px)}.os-scr.under[data-held="1"]{transform:none}',
  // the item the TV's Voice Guide reads has DOM focus too (tv-settings.ts): the page draws its focus
  ".os-frame :focus{outline:0}",
  // words for Voice Guide alone (kit Spoken): in the page, not on the screen
  ".os-sr{position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}",
  // reduced motion: things change in place; only the backdrop still crossfades
  "@media (prefers-reduced-motion:reduce){.os-scr{animation:none}.os-btn,.ev *,.os-bar *{transition-duration:0s!important}}",
  ".os-appicon{display:flex;align-items:center;justify-content:center;overflow:hidden;color:#fff;font-weight:900}",
  // the letter comes down by Overpass's .1 em of extra ascent, onto the tile's centre
  ".os-appicon>span{position:relative;top:.1em}",
  ".os-rail-ic{display:flex}",
  // a full-screen message (nothing to show, a start that cannot finish): on the grid where a
  // screen's title sits, the sentence under it, the actions under that
  ".os-empty h1{margin:0 0 16px;font-size:" +
    type.title +
    "px;letter-spacing:-.03em;line-height:1.1}",
  ".os-empty p{margin:0;max-width:1100px;line-height:1.4;color:" + ev.muted + "}",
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
      // a rule that sets both sides alike reads the same both ways, and so does a box the frame's
      // full width at its start
      const full = value === "0" && own.width === "1920px";
      if (SIDES.test(name) && own[swap(name)] !== value && !full) {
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

/**
 * The right-to-left rules written by hand that only set sides the build's twin of the same
 * selector already sets: written twice, the second copy is dead weight.
 */
export function repeatedTwins(css: string): string[] {
  const made = new Set(
    mirrored(css)
      .split("\n")
      .map((rule) => rule.slice(0, rule.indexOf("{")))
  );
  const out: string[] = [];
  for (const rule of css.split("}")) {
    const open = rule.indexOf("{");
    const selector = rule.slice(0, open).trim();
    if (open < 0 || !selector.startsWith("html[dir=rtl]") || !made.has(selector)) continue;
    const names = rule
      .slice(open + 1)
      .split(";")
      .map((decl) => decl.slice(0, decl.indexOf(":")).trim())
      .filter((name) => name !== "");
    if (names.every((name) => /^(margin|padding)(-left|-right)?$|^(left|right)$/.test(name)))
      out.push(selector);
  }
  return out;
}

/**
 * The whole stylesheet (page.css), without the right-to-left twins. Only <html> takes a dir="rtl"
 * (i18n.ts), so a rule written for right to left names it by the attribute alone: 4 bytes less.
 */
export function pageCss(): string {
  const css = base.concat(extra).join("\n");
  // the rules written for high contrast by hand go last: they win over the twins of the same rule
  const byHand = /[^{}]*os-hc[^{}]*\{[^{}]*\}/g;
  const all = [css.replace(byHand, ""), contrastTwins(css)].concat(css.match(byHand) ?? []);
  return shared(all.join("\n").replace(/html\[dir=rtl\] /g, "[dir=rtl] ")) + "\n";
}

/**
 * The high-contrast twins (tokens.ts `contrast`): each property that a contrast value changes
 * (colour, background, shadow) is written again, in every rule that sets it, under html.os-hc.
 * Every twin is one class and one element more specific than its rule, so the twins beat every
 * rule and among themselves they keep the cascade of the rules. Borders keep their hairlines. A
 * rule written for high contrast by hand (html.os-hc in it) and at-rules have no twin.
 */
export function contrastTwins(css: string): string {
  const rules: [string, string[]][] = [];
  for (let at = 0, depth = 0, start = 0; at < css.length; at++) {
    if (css[at] === "{") depth += 1;
    else if (css[at] === "}" && --depth === 0) {
      const rule = css.slice(start, at);
      const open = rule.indexOf("{");
      const sel = rule.slice(0, open).trim();
      if (!sel.startsWith("@") && !sel.includes("os-hc"))
        rules.push([sel, rule.slice(open + 1).split(";")]);
      start = at + 1;
    }
  }
  const family = (decl: string): string =>
    decl
      .slice(0, decl.indexOf(":"))
      .trim()
      .replace(/^-webkit-/, "")
      .split("-")[0];
  const swap = (decl: string): string =>
    Object.keys(contrast).reduce((out, from) => out.split(from).join(contrast[from]), decl);
  const changed = new Set<string>();
  rules.forEach(([, decls]) => {
    decls.forEach((decl) => {
      if (swap(decl) !== decl && family(decl) !== "border") changed.add(family(decl));
    });
  });
  const out: string[] = [];
  rules.forEach(([sel, decls]) => {
    const twin = decls.filter((decl) => changed.has(family(decl))).map(swap);
    if (twin.length === 0) return;
    const prefixed = sel
      .split(",")
      .map((one) => {
        const part = one.trim();
        return part.startsWith("html") ? "html.os-hc" + part.slice(4) : "html.os-hc " + part;
      })
      .join(",");
    out.push(prefixed + "{" + twin.join(";") + "}");
  });
  return out.join("\n");
}

/**
 * The right-to-left twins of the stylesheet (page-rtl.css, which i18n.ts loads only for a
 * right-to-left language, after page.css), named the same way.
 */
export function rtlCss(): string {
  const css = base.concat(extra).join("\n");
  const twice = repeatedTwins(css);
  if (twice.length > 0)
    throw new Error("right-to-left rules the build already makes: " + twice.join(", "));
  return shared(mirrored(css).replace(/html\[dir=rtl\] /g, "[dir=rtl] ")) + "\n";
}

/**
 * Rules with the same declarations become one rule with both selectors, at the place of the
 * first, when no rule between them sets any of those properties (or their longhands): the
 * cascade is the same. At-rules (keyframes) stay as written, and nothing moves across them.
 */
export function shared(css: string): string {
  const rules: { sel: string; body: string; names: string[] }[] = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    const sel = css.slice(at, open).trim();
    let end = css.indexOf("}", open);
    if (sel.startsWith("@")) {
      // to the brace that closes the block
      for (let depth = 0, i = open; i < css.length; i++) {
        depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
        if (depth === 0) {
          end = i;
          break;
        }
      }
      rules.push({ sel: sel, body: css.slice(open + 1, end), names: ["@"] });
    } else {
      const body = css.slice(open + 1, end);
      const names = body.split(";").map(
        (decl) =>
          decl
            .slice(0, decl.indexOf(":"))
            .trim()
            .replace(/^-webkit-/, "")
            .split("-")[0]
      );
      rules.push({ sel: sel, body: body, names: names });
    }
    at = end + 1;
  }
  const open: Record<string, number> = {}; // body -> the rule that may still take more selectors
  const kept: (typeof rules)[number][] = [];
  for (const rule of rules) {
    const plain = rule.names[0] !== "@";
    if (plain && rule.body in open) {
      kept[open[rule.body]].sel += "," + rule.sel;
      continue;
    }
    for (const body in open) {
      if (!plain || kept[open[body]].names.some((name) => rule.names.includes(name)))
        delete open[body];
    }
    if (plain) open[rule.body] = kept.length;
    kept.push(rule);
  }
  return kept.map((rule) => rule.sel + "{" + rule.body + "}").join("\n");
}
