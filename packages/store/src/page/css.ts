// page.css, generated from the tokens (Chromium 47 has no custom properties, so values are
// substituted here). The build fails on `var(`, `display: grid`, `gap:` and `backdrop-filter`.
// Class names are "os-*"; screens add their own rules in their own `css` export collected below
// via `addCss(text)` (call it at module load, using the same tokens).
// Written for TizenShelf (GPL-3.0).

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { colors, radius, shadows, type } from "./tokens";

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
  // right-to-left: numbers, versions and times keep their direction inside a mirrored row; arrows flip
  ".os-ltr{direction:ltr;unicode-bidi:embed}",
  "html[dir=rtl] .os-flip{transform:scaleX(-1)}",
  ".os-mu{color:" + c.muted + "}",
  ".os-label{font-size:22px;font-weight:600;color:" + c.muted + "}",
  ".os-caps{font-size:" +
    type.caps +
    "px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:" +
    c.muted +
    "}",
  ".os-stub{position:absolute;left:184px;top:200px;font-size:64px;color:" + c.muted + "}",
  // focus: ring (stacked shadows) plus lift; only transform animates
  ".os-btn,.os-rail-item,.os-tile,.os-row{transition:transform .18s}",
  ".os-btn.f,.os-rail-item.f{transform:scale(1.05);box-shadow:" +
    shadows.focusRing +
    "," +
    shadows.focusLift +
    "}",
  ".os-tile.f{transform:scale(1.06)}",
  ".os-tile.f .os-appicon{box-shadow:" + shadows.focusRing + "," + shadows.focusTileLift + "}",
  ".os-row.f{box-shadow:" + shadows.focusRingInset + ";background:" + c.overlay + "}",
  // buttons
  ".os-btn{display:inline-flex;align-items:center;height:76px;padding:0 36px;border-radius:" +
    radius.m +
    "px;font-size:28px;font-weight:700;white-space:nowrap;background:" +
    c.overlay +
    ";color:" +
    c.text +
    ";box-shadow:" +
    shadows.control +
    "}",
  ".os-btn>*+*{margin-left:14px}",
  // a button shrinks to its row's width; its label then ends in an ellipsis (a marquee when focused)
  ".os-btn{min-width:0;max-width:100%}",
  // the primary action keeps its whole label; the buttons beside it give way
  ".os-btn.pri{flex-shrink:0}",
  // one-line labels (kit Label): ellipsis at rest, the inner span slides while focused (focusable.tsx)
  ".os-mq{display:block;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}",
  ".os-mq.run{text-overflow:clip}",
  ".os-mq.run>span{display:inline-block}",
  ".os-btn.pri{background:" + c.text + ";color:" + c.onPlate + "}",
  ".os-btn.pri.f{background:" + c.focus + "}",
  // roundel, badge, meta
  ".os-line{display:inline-block;flex:none;border-radius:50%;font-weight:800;color:" +
    c.onPlate +
    ";text-align:center}",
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
  // ambient field
  ".os-amb{position:absolute;left:0;top:0;pointer-events:none}",
  ".os-amb-fade{position:absolute;left:0;top:0;right:0;bottom:0;background:linear-gradient(180deg,transparent 55%," +
    c.ground +
    " 100%)}",
  // rail
  ".os-rail{z-index:3;background:linear-gradient(90deg," +
    c.ground +
    " 0," +
    c.ground +
    " 55%,transparent)}",
  ".os-rail-item{position:relative;width:64px;height:64px;border-radius:" +
    radius.m +
    "px;display:flex;align-items:center;justify-content:center;color:" +
    c.muted +
    "}",
  ".os-rail-item.on{background:" +
    c.text +
    ";color:" +
    c.onPlate +
    ";box-shadow:0 8px 20px " +
    shadows.sh +
    "}",
  // the selected item's own shadow must not hide the focus ring when it is also focused
  ".os-rail-item.on.f{box-shadow:" + shadows.focusRing + "," + shadows.focusLift + "}",
  ".os-rail-badge{position:absolute;top:-6px;right:-8px}" +
    ".os-rail-item em{display:block;min-width:28px;height:28px;padding:0 7px;border-radius:14px;background:" +
    c.text +
    ";color:" +
    c.onPlate +
    ";font:800 18px/28px " +
    type.family +
    ";font-style:normal;text-align:center;box-shadow:0 0 0 3px " +
    c.ground +
    "}",
  ".os-rail-ic{display:flex}",
  ".os-rail-tip{display:none;position:absolute;left:84px;top:8px;height:48px;padding:0 20px;border-radius:" +
    radius.s +
    "px;background:" +
    c.raised +
    ";color:" +
    c.text +
    ";font-size:24px;font-weight:700;line-height:48px;white-space:nowrap;box-shadow:" +
    shadows.panel +
    "}",
  ".os-rail-item.f .os-rail-tip{display:block}",
  ".os-rail-phone{width:64px;height:64px;display:flex;align-items:center;justify-content:center;color:" +
    c.ok +
    "}",
  // empty states (kit Empty): the first-run step layout
  ".os-empty h1{margin:0;font-size:" +
    type.title +
    "px;font-weight:900;letter-spacing:-.03em;line-height:1.1}",
  ".os-empty p{margin:20px 0 0;max-width:1100px;font-size:" +
    type.body +
    "px;line-height:1.4;color:" +
    c.text2 +
    "}",
  ".os-empty .os-acts{display:flex;margin-top:56px}.os-empty .os-acts>*+*{margin-left:22px}",
  ".os-empty-st{display:flex;align-items:center;margin-top:40px;font-size:26px;color:" +
    c.muted +
    "}.os-empty-st>*+*{margin-left:18px}",
  // start screen
  // centred in the content span, so a long title wraps inside the safe area
  ".os-start{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 184px;text-align:center}",
  ".os-start h1{margin:36px 0 8px;font-size:" + type.title + "px;font-weight:900;line-height:1.1}",
  ".os-start p{margin:0;max-width:1100px;font-size:32px;line-height:1.4;color:" + c.text2 + "}",
  // a start that cannot finish: its one action sits under the sentence, as in the empty states
  ".os-start .os-acts{display:flex;margin-top:56px}"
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
    if (open < 0 || rule.trim().startsWith("@")) continue;
    const own: Record<string, string> = {};
    for (const decl of rule.slice(open + 1).split(";")) {
      const colon = decl.indexOf(":");
      if (colon > 0) own[decl.slice(0, colon).trim()] = decl.slice(colon + 1).trim();
    }
    const decls: string[] = [];
    for (const name in own) {
      const value = own[name];
      if (SIDES.test(name)) {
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
