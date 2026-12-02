// The page's stylesheet, written once from the tokens.
// Written for TizenShelf (GPL-3.0).

import { color, font, rail, size } from "./tokens";

function px(value: number): string {
  return String(value) + "px";
}

function pct(value: number): string {
  return String(value) + "%";
}

/** The stylesheet; `fontUrl` is the embedded Overpass file as a data address, or null. */
export function stylesheet(fontUrl: string | null): string {
  const face = fontUrl
    ? `@font-face{font-family:"Overpass";font-weight:${font.weightRange};src:url("${fontUrl}") format("woff2")}\n`
    : "";
  const outline = `${px(size.outline)} solid ${color.accent}`;
  return (
    face +
    `
*{box-sizing:border-box}
body{margin:0;padding:${px(size.pagePadding)};background:${color.page};color:${color.text};font-family:${font.family}}
.win{max-width:${px(size.windowMaxWidth)};margin:0 auto;border-radius:${px(size.windowRadius)};overflow:hidden;background:${color.window};box-shadow:0 ${px(size.shadowY)} ${px(size.shadowBlur)} ${color.shadow}}
.win svg{display:block}
.tb{height:${px(size.titleBarHeight)};background:${color.titleBar};display:flex;align-items:center;padding:0 ${px(size.gap)};gap:${px(size.titleGap)};font-size:${px(size.titleFont)};color:${color.textMuted}}
.tb i{width:${px(size.titleDot)};height:${px(size.titleDot)};border-radius:50%;background:${color.line}}
.tb span{margin-left:${px(size.titleLabelGap)}}
.bd{display:grid;grid-template-columns:${px(size.sideWidth)} minmax(0,1fr);min-height:${px(size.windowMinHeight)}}
.side{background:${color.side};padding:${px(size.sidePadding)} ${px(size.sideInset)};position:relative;display:flex;flex-direction:column}
.lg{display:flex;align-items:center;gap:${px(size.logoGap)};font-weight:${font.weightBold};font-size:${px(size.logoFont)};margin-bottom:${px(size.logoBottom)}}
.lg svg{width:${px(size.logoIcon)};height:${px(size.logoIcon)}}
.vs{position:relative;display:grid;gap:${px(size.stopGap)}}
.vs::before{content:"";position:absolute;left:${px(size.railLeft)};top:${px(size.railInset)};bottom:${px(size.railInset)};width:${px(size.stopRail)};border-radius:${px(size.railRadius)};background:linear-gradient(${color.ok} 0 ${pct(rail.done)},${color.accent} ${pct(rail.done)} ${pct(rail.now)},${color.line} ${pct(rail.now)})}
.vs.all::before{background:${color.ok}}
.vs div{display:grid;grid-template-columns:${px(size.stopDot)} 1fr;column-gap:${px(size.gap)};align-items:start;position:relative}
.vs i{width:${px(size.stopDot)};height:${px(size.stopDot)};border-radius:50%;background:${color.side};border:${px(size.stopRing)} solid ${color.line};margin-top:${px(size.stopNudge)}}
.vs .d i{border-color:${color.ok}}
.vs .n i{border-color:${color.accent};background:${color.accent}}
.vs b{font-size:${px(size.bodyFont)}}
.vs span{grid-column:2;font-size:${px(size.smallFont)};color:${color.textMuted}}
.vs .n b{color:${color.accent}}
.upd{margin-top:auto;font-size:${px(size.smallFont)};color:${color.textMuted}}
.upd a{color:${color.accent}}
.main{padding:${px(size.mainPadding)} ${px(size.mainInset)};min-width:0}
h2{margin:0;font-size:${px(size.headingFont)};font-weight:${font.weightBlack};letter-spacing:${font.trackingTight}}
.main>p{font-size:${px(size.bodyFont)};color:${color.textSoft};margin:${px(size.paragraphTop)} 0 ${px(size.blockBottom)};max-width:${String(size.paragraphWidthCh)}ch;line-height:${font.leading}}
.card{display:flex;align-items:center;gap:${px(size.gap)};padding:${px(size.cardPadding)} ${px(size.cardPadX)};border-radius:${px(size.cardRadius)};background:${color.panel};margin-bottom:${px(size.gap)};font-size:${px(size.bodyFont)};color:${color.text};width:100%;border:0;font-family:inherit;text-align:left}
button.card{cursor:pointer}
button.card:hover,button.card:focus-visible{outline:${outline}}
.card svg{width:${px(size.iconBox)};height:${px(size.iconBox)};color:${color.ok};flex:none}
.card b{font-size:${px(size.bodyFont)}}
.card span{color:${color.textMuted}}
.card.bad svg{color:${color.danger}}
.card.bad{align-items:flex-start}
ol{margin:0 0 ${px(size.blockBottom)};padding:0;list-style:none;counter-reset:s;display:grid;gap:${px(size.stepGap)}}
ol li{counter-increment:s;display:grid;grid-template-columns:${px(size.stepColumn)} 1fr;column-gap:${px(size.stepGap)};font-size:${px(size.bodyFont)};line-height:${font.leading};color:${color.textSoft}}
ol li::before{content:counter(s);width:${px(size.stepBadge)};height:${px(size.stepBadge)};border-radius:50%;background:${color.chip};color:${color.text};font-weight:${font.weightBold};display:flex;align-items:center;justify-content:center;font-size:${px(size.noteFont)}}
kbd{font-family:inherit;font-weight:${font.weightBold};background:${color.chip};border-radius:${px(size.chipRadius)};padding:${px(size.kbdPadY)} ${px(size.kbdPadX)};color:${color.text}}
.ip{display:inline-flex;align-items:center;gap:${px(size.ipGap)};margin-top:${px(size.ipPadY)};padding:${px(size.ipPadY)} ${px(size.ipPadX)};border-radius:${px(size.ipRadius)};background:${color.titleBar};font-size:${px(size.ipFont)};font-weight:${font.weightBold};letter-spacing:${font.trackingWide};color:${color.accent}}
.chip{font:inherit;font-size:${px(size.smallFont)};font-weight:${font.weightStrong};color:${color.textMuted};background:${color.chip};border:0;border-radius:${px(size.chipRadius)};padding:${px(size.chipPadY)} ${px(size.chipPadX)};cursor:pointer;letter-spacing:0}
.wait{margin-top:${px(size.waitTop)};display:flex;align-items:center;gap:${px(size.gap)};flex-wrap:wrap;font-size:${px(size.noteFont)};color:${color.textMuted}}
.wait i{width:${px(size.waitDot)};height:${px(size.waitDot)};border-radius:50%;background:${color.accent}}
.btn{height:${px(size.buttonHeight)};padding:0 ${px(size.buttonPadX)};border-radius:${px(size.buttonRadius)};font:inherit;font-size:${px(size.bodyFont)};font-weight:${font.weightBold};display:inline-flex;align-items:center;background:${color.surface};color:${color.onLight};border:0;cursor:pointer;text-decoration:none}
.btn.quiet{background:${color.chip};color:${color.text}}
.btn:focus-visible{outline:${outline};outline-offset:${px(size.outlineOffset)}}
.right{margin-left:auto}
.row{display:flex;gap:${px(size.gap)};flex-wrap:wrap;align-items:center;margin-top:${px(size.gap)}}
.note{margin:0 0 ${px(size.paragraphTop)};font-size:${px(size.bodyFont)};color:${color.textSoft};line-height:${font.leading}}
.link{background:none;border:0;padding:0;font:inherit;font-size:${px(size.noteFont)};color:${color.textMuted};text-decoration:underline;cursor:pointer}
textarea{width:100%;height:${px(size.fieldHeight)};border-radius:${px(size.cardRadius)};border:${px(size.outline)} solid ${color.line};background:${color.titleBar};color:${color.text};font:inherit;font-size:${px(size.noteFont)};padding:${px(size.cardPadding)};resize:vertical}
textarea:focus{outline:${outline};border-color:transparent}
progress{display:block;width:100%;height:${px(size.progressHeight)};margin-top:${px(size.gap)};accent-color:${color.accent}}
@media (max-width:${px(size.mobileBreak)}){.bd{grid-template-columns:1fr}.main{padding:${px(size.sidePadding)} ${px(size.sideInset)}}}
`
  );
}
