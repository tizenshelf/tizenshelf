// The page's stylesheet, written once from the tokens.
// Written for TizenShelf (GPL-3.0).

import { color, font, motion, size } from "./tokens";

function px(value: number): string {
  return String(value) + "px";
}

function ms(value: number): string {
  return String(value) + "ms";
}

/**
 * A distance from a screen edge plus the system bar or cutout there. The WebView's env() is read
 * first; Capacitor's --safe-area-inset-* covers WebViews that report none.
 */
function inset(side: string, value: number): string {
  return (
    "calc(" +
    px(value) +
    " + max(env(safe-area-inset-" +
    side +
    "," +
    px(0) +
    "),var(--safe-area-inset-" +
    side +
    "," +
    px(0) +
    ")))"
  );
}

/** The stylesheet; `fontUrl` is the embedded Overpass file as a data address, or null. */
export function stylesheet(fontUrl: string | null): string {
  const face = fontUrl
    ? `@font-face{font-family:"Overpass";font-weight:${font.weightRange};src:url("${fontUrl}") format("woff2")}\n`
    : "";
  const outline = `${px(size.outline)} solid ${color.accent}`;
  const dotTop = size.stopDot + size.stopNudge + size.railGap;
  const pressable = "button.card,.btn,.chip,.link";
  return (
    face +
    `
*{box-sizing:border-box}
html{color-scheme:dark;overscroll-behavior:none;scrollbar-color:${color.chip} ${color.page}}
::selection{background:${color.accent};color:${color.onLight}}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:${px(size.pagePadding)};background:${color.page} radial-gradient(ellipse 90% 70% at 50% 0%,${color.side},${color.page} 70%) no-repeat fixed;color:${color.text};font-family:${font.family};-webkit-font-smoothing:antialiased}
.win{width:100%;max-width:${px(size.windowMaxWidth)};border-radius:${px(size.windowRadius)};overflow:hidden;background:${color.window};box-shadow:0 ${px(size.shadowY)} ${px(size.shadowBlur)} ${color.shadow};display:flex;flex-direction:column}
.win svg{display:block}
#app{display:flex;flex-direction:column;flex:1}
.tb{height:${px(size.titleBarHeight)};flex:none;background:${color.titleBar};display:flex;align-items:center;padding:0 ${px(size.gap)};gap:${px(size.titleGap)};font-size:${px(size.titleFont)};color:${color.textMuted}}
.tb i{width:${px(size.titleDot)};height:${px(size.titleDot)};border-radius:50%;background:${color.line}}
.tb span{margin-left:${px(size.titleLabelGap)}}
.bd{flex:1;display:grid;grid-template-columns:${px(size.sideWidth)} minmax(0,1fr);min-height:${px(size.windowMinHeight)};height:min(${px(size.windowMaxHeight)},calc(100vh - ${px(2 * size.pagePadding + size.titleBarHeight)}));height:min(${px(size.windowMaxHeight)},calc(100dvh - ${px(2 * size.pagePadding + size.titleBarHeight)}))}
.side{background:linear-gradient(${color.side} 40%,${color.sideDeep});padding:${px(size.sidePadding)} ${px(size.sideInset)};position:relative;display:flex;flex-direction:column}
.lg{display:flex;align-items:center;gap:${px(size.logoGap)};font-weight:${font.weightBold};font-size:${px(size.logoFont)};margin-bottom:${px(size.logoBottom)}}
.lg svg{width:${px(size.logoIcon)};height:${px(size.logoIcon)}}
.vs{display:grid;gap:${px(size.stopGap)}}
.vs>div{display:grid;grid-template-columns:${px(size.stopDot)} 1fr;column-gap:${px(size.gap)};align-items:start;position:relative}
.vs>div:not(:last-child)::after{content:"";position:absolute;left:${px(size.railLeft)};top:${px(dotTop)};height:calc(100% + ${px(size.stopGap - size.stopDot - 2 * size.railGap)});width:${px(size.stopRail)};border-radius:${px(size.railRadius)};background:${color.line} linear-gradient(${color.ok},${color.ok}) no-repeat 0 0/100% 0}
.vs>.d:not(:last-child)::after{background-size:100% 100%}
.vs i{width:${px(size.stopDot)};height:${px(size.stopDot)};border-radius:50%;background:${color.side};border:${px(size.stopRing)} solid ${color.line};margin-top:${px(size.stopNudge)};transition:background-color ${ms(motion.state)},border-color ${ms(motion.state)}}
.vs .d i{border-color:${color.ok}}
.vs .n i{border-color:${color.accent};background:${color.accent}}
.vs b{font-size:${px(size.bodyFont)}}
.vs span{grid-column:2;font-size:${px(size.smallFont)};color:${color.textMuted}}
.vs .n b{color:${color.accent}}
.scene{margin:auto 0 0;padding-top:${px(size.blockBottom)};display:grid;justify-items:center}
.scr{width:${px(size.sceneWidth)};max-width:100%;aspect-ratio:16/9;border:${px(size.sceneBezel)} solid ${color.chip};border-radius:${px(size.sceneRadius)};background:${color.glass};display:grid;place-items:center;transition:box-shadow ${ms(motion.fill)} ${motion.standard},background-color ${ms(motion.fill)}}
.scr svg{width:${px(size.sceneMark)};height:${px(size.sceneMark)};opacity:0.25;filter:grayscale(1);transition:opacity ${ms(motion.fill)},filter ${ms(motion.fill)}}
.scene::after{content:"";width:${px(size.sceneStand)};height:${px(size.sceneLeg)};margin-top:${px(size.railGap)};border-radius:0 0 ${px(size.railRadius * 2)} ${px(size.railRadius * 2)};background:${color.chip}}
.scene:not([data-scene=find]) .scr{box-shadow:0 0 ${px(size.sceneGlow)} ${color.accentHalo}}
.scene:not([data-scene=find]) .scr svg{opacity:0.6;filter:none}
.scene[data-scene=done] .scr{background-color:${color.side};box-shadow:0 0 ${px(size.sceneGlow)} ${color.okHalo}}
.scene[data-scene=done] .scr svg{opacity:1}
.upd{margin-top:${px(size.gap)};font-size:${px(size.smallFont)};color:${color.textMuted}}
.upd a{color:${color.accent};text-underline-offset:${font.underlineOffset}}
.main{padding:${px(size.mainPadding)} ${px(size.mainInset)};min-width:0;display:flex;flex-direction:column;overflow:auto}
.foot{margin-top:auto;padding-top:${px(size.blockBottom)}}
.foot>.wait{margin-top:0}
h2{margin:0;font-size:${px(size.headingFont)};font-weight:${font.weightBlack};letter-spacing:${font.trackingTight};line-height:${font.leadingTight};text-wrap:balance}
.main>p{font-size:${px(size.bodyFont)};color:${color.textSoft};margin:${px(size.paragraphTop)} 0 ${px(size.blockBottom)};max-width:${String(size.paragraphWidthCh)}ch;line-height:${font.leading}}
.card{display:flex;align-items:center;gap:${px(size.gap)};padding:${px(size.cardPadding)} ${px(size.cardPadX)};border-radius:${px(size.cardRadius)};background:${color.panel};margin-bottom:${px(size.gap)};font-size:${px(size.bodyFont)};color:${color.text};width:100%;border:0;font-family:inherit;text-align:left;flex:none}
button.card{cursor:pointer;min-height:${px(size.touchTarget)}}
button.card::before{content:"";order:2;margin-left:auto;flex:none;width:${px(size.chevron)};height:${px(size.chevron)};border:solid ${color.textMuted};border-width:${px(size.outline)} ${px(size.outline)} 0 0;transform:rotate(45deg);transition:transform ${ms(motion.state)} ${motion.standard},border-color ${ms(motion.state)}}
.card svg{width:${px(size.iconBox)};height:${px(size.iconBox)};color:${color.ok};flex:none}
.card b{font-size:${px(size.bodyFont)}}
.card span{color:${color.textMuted}}
.card.tv svg{color:${color.textSoft}}
button.card.tv:hover svg{color:${color.accent}}
.card.bad svg{color:${color.danger}}
.card.bad{align-items:flex-start}
ol{margin:0 0 ${px(size.blockBottom)};padding:0;list-style:none;counter-reset:s;display:grid;gap:${px(size.stepGap)}}
ol li{counter-increment:s;display:grid;grid-template-columns:${px(size.stepColumn)} 1fr;column-gap:${px(size.stepGap)};font-size:${px(size.bodyFont)};line-height:${font.leading};color:${color.textSoft}}
ol li::before{content:counter(s);width:${px(size.stepBadge)};height:${px(size.stepBadge)};border-radius:50%;background:${color.chip};color:${color.text};font-weight:${font.weightBold};display:flex;align-items:center;justify-content:center;font-size:${px(size.noteFont)}}
kbd{font-family:inherit;font-weight:${font.weightBold};background:${color.chip};border-radius:${px(size.chipRadius)};padding:${px(size.kbdPadY)} ${px(size.kbdPadX)};color:${color.text}}
.ip{display:inline-flex;align-items:center;gap:${px(size.ipGap)};margin-top:${px(size.ipPadY)};padding:${px(size.ipPadY)} ${px(size.ipPadX)};border-radius:${px(size.ipRadius)};background:${color.titleBar};font-size:${px(size.ipFont)};font-weight:${font.weightBold};letter-spacing:${font.trackingWide};color:${color.accent};font-variant-numeric:tabular-nums}
.chip{font:inherit;font-size:${px(size.smallFont)};font-weight:${font.weightStrong};color:${color.textMuted};background:${color.chip};border:0;border-radius:${px(size.chipRadius)};padding:${px(size.chipPadY)} ${px(size.chipPadX)};cursor:pointer;letter-spacing:0}
.chip.ok{background:${color.ok};color:${color.onLight}}
.wait{margin-top:${px(size.waitTop)};display:flex;align-items:center;gap:${px(size.gap)};flex-wrap:wrap;font-size:${px(size.noteFont)};color:${color.textMuted}}
.wait i{flex:none;width:${px(size.spinner)};height:${px(size.spinner)};border-radius:50%;border:${px(size.outline)} solid ${color.line};border-top-color:${color.accent};animation:spin ${ms(motion.loop / 2)} linear infinite;animation-delay:var(--phase,0ms)}
.btn{height:${px(size.buttonHeight)};padding:0 ${px(size.buttonPadX)};border-radius:${px(size.buttonRadius)};font:inherit;font-size:${px(size.bodyFont)};font-weight:${font.weightBold};display:inline-flex;align-items:center;justify-content:center;background:${color.surface};color:${color.onLight};border:0;cursor:pointer;text-decoration:none}
.btn.quiet{background:${color.chip};color:${color.text}}
.btn:disabled{opacity:0.5;cursor:default}
.right{margin-left:auto}
.row{display:flex;gap:${px(size.gap)};flex-wrap:wrap;align-items:center;margin-top:${px(size.gap)}}
.note{margin:0 0 ${px(size.paragraphTop)};font-size:${px(size.bodyFont)};color:${color.textSoft};line-height:${font.leading}}
.link{background:none;border:0;padding:${px(size.kbdPadX)} ${px(size.linkPadX)};border-radius:${px(size.chipRadius)};font:inherit;font-size:${px(size.noteFont)};color:${color.textMuted};text-decoration:underline;text-underline-offset:${font.underlineOffset};cursor:pointer}
textarea{width:100%;height:${px(size.fieldHeight)};flex:none;border-radius:${px(size.cardRadius)};border:${px(size.outline)} solid ${color.line};background:${color.titleBar};color:${color.text};caret-color:${color.accent};font:inherit;font-size:${px(size.noteFont)};padding:${px(size.cardPadding)};resize:vertical;transition:border-color ${ms(motion.state)}}
textarea::placeholder{color:${color.textMuted}}
textarea:focus{outline:${outline};border-color:transparent}
progress{-webkit-appearance:none;appearance:none;display:block;width:100%;height:${px(size.progressHeight)};margin-top:${px(size.gap)};border:0;border-radius:${px(size.progressHeight)};overflow:hidden;background:${color.line};color:${color.accent}}
progress::-webkit-progress-bar{background:transparent}
progress::-webkit-progress-value{border-radius:${px(size.progressHeight)};background:${color.accent};transition:width ${ms(motion.state)} ${motion.standard}}
progress::-moz-progress-bar{border-radius:${px(size.progressHeight)};background:${color.accent}}
progress:not([value]){background:${color.line} linear-gradient(${color.accent},${color.accent}) no-repeat;background-size:40% 100%;animation:slide ${ms(motion.loop)} ${motion.standard} infinite;animation-delay:var(--phase,0ms)}
progress:not([value])::-moz-progress-bar{background:transparent}
.yay{width:${px(size.yay)};height:${px(size.yay)};border-radius:50%;margin-bottom:${px(size.blockBottom)};color:${color.ok};flex:none}
.yay svg{width:100%;height:100%}
.yay circle,.yay path{fill:none;stroke:currentColor;stroke-width:${String(size.yayRing)};stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;stroke-dashoffset:0}

${pressable}{position:relative;overflow:hidden;-webkit-tap-highlight-color:transparent;touch-action:manipulation;transition:background-color ${ms(motion.state)} ${motion.standard},color ${ms(motion.state)} ${motion.standard},box-shadow ${ms(motion.state)} ${motion.standard}}
.rip::after{content:"";position:absolute;left:var(--rx,50%);top:var(--ry,50%);width:var(--rs,0);height:var(--rs,0);margin:calc(var(--rs,0) / -2) 0 0 calc(var(--rs,0) / -2);border-radius:50%;background:currentColor;opacity:${String(motion.pressedOpacity)};pointer-events:none;animation:ripple ${ms(motion.ripple)} ${motion.decelerate};transition:opacity ${ms(motion.state)} linear}
.rip.up::after{opacity:0}
:focus-visible{outline:${outline};outline-offset:${px(size.outlineGap)}}
button.card:focus-visible{outline-offset:0}
@media (hover:hover){
.btn:hover{box-shadow:0 0 0 ${px(size.halo / 2)} ${color.chip}}
.btn.quiet:hover,.chip:hover{background:${color.hover};color:${color.text}}
button.card:hover{background:${color.chip}}
button.card:hover::before{border-color:${color.accent};transform:translateX(${px(size.chevronShift)}) rotate(45deg)}
.link:hover{color:${color.text}}
}
@media (min-width:${px(size.wideBreak)}){
.main{padding-top:${px(size.wideMainTop)}}
.main>:not(.yay){width:100%;max-width:${px(size.columnMax)}}
h2{font-size:${px(size.wideHeadingFont)}}
.main>p{margin-top:${px(size.stepGap)};margin-bottom:${px(size.mainPadding)};font-size:${px(size.bodyFont + 1)}}
}
@media (pointer:coarse){.chip{min-height:${px(size.touchTarget)};padding:0 ${px(size.chipTouchPadX)}}.link{min-height:${px(size.touchTarget)}}}

.in .main{animation:fade ${ms(motion.state)} ${motion.standard}}
.in .vs .d:has(+.n)::after,.in .vs.all>div:nth-last-child(2)::after{animation:fill ${ms(motion.fill)} ${motion.standard} both}

@keyframes fade{from{opacity:0}}
@keyframes fill{from{background-size:100% 0}}
@keyframes fillx{from{background-size:0 100%}}
@keyframes ripple{from{transform:scale(0.1)}}
@keyframes spin{to{transform:rotate(1turn)}}
@keyframes slide{from{background-position:-60% 0}to{background-position:160% 0}}

button,.lg,.vs,.wait{-webkit-user-select:none;user-select:none}
.app body::before{content:"";position:fixed;z-index:1;top:0;left:0;right:0;height:${inset("top", 0)};background:${color.page}}
@media (min-width:${px(size.mobileBreak + 1)}){
.app body{display:block;padding:0;background:${color.page}}
.app .win{max-width:none;border-radius:0;box-shadow:none;min-height:100vh;min-height:100dvh;zoom:1}
.app .tb{display:none}
.app .bd{height:auto;min-height:0}
.app .side{padding:${inset("top", size.sidePadding)} ${px(size.sideInset)} ${inset("bottom", size.sidePadding)} ${inset("left", size.sideInset)}}
.app .main{padding:${inset("top", size.mainPadding)} ${inset("right", size.mainInset)} ${inset("bottom", size.gap)} ${px(size.mainInset)}}
}
@media (max-height:${px(size.windowMinHeight)}){.app .scene{display:none}}
@media (max-width:${px(size.mobileBreak)}){
body{display:block;padding:0;background:${color.page}}
.win{max-width:none;border-radius:0;box-shadow:none;min-height:100vh;min-height:100dvh}
.tb,.vs span,.scene{display:none}
.bd{grid-template-columns:1fr;grid-template-rows:auto 1fr;min-height:0;height:auto}
.side{background:none;padding:${inset("top", size.appBarTop)} ${inset("right", size.sideInset)} 0 ${inset("left", size.sideInset)}}
.lg{height:${px(size.appBar)};margin:0;font-size:${px(size.appBarFont)}}
.lg svg{width:${px(size.appBarIcon)};height:${px(size.appBarIcon)}}
.vs{grid-template-columns:repeat(4,minmax(0,1fr));gap:${px(size.segmentGap)}}
.vs>div{display:block;height:${px(size.stopRail)};border-radius:${px(size.railRadius)};background:${color.line};transition:background-color ${ms(motion.state)} ${motion.standard}}
.vs>.d{background:${color.ok}}
.vs>.n{background:${color.accent}}
.vs>div::after{display:none}
.vs i,.vs b{position:absolute;width:${px(1)};height:${px(1)};overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.main{padding:${px(size.sideInset)} ${inset("right", size.sideInset)} ${inset("bottom", size.gap)} ${inset("left", size.sideInset)};overflow:visible}
h2{font-size:${px(size.headingFont - 4)}}
.foot .btn{flex:1 1 100%}
.wait .right{margin-left:0}
}
@media (min-width:${px(size.largeBreak)}) and (min-height:${px(size.largeBreakHeight)}){.win{zoom:${String(size.largeZoom)}}}
@media (prefers-reduced-motion:reduce){
.in .vs .d:has(+.n)::after,.in .vs.all>div:nth-last-child(2)::after{animation:none}
.rip::after{animation:none}
}
@media (forced-colors:active){
${pressable},textarea{border:${px(size.outline / 2)} solid ButtonText}
.rip::after{display:none}
progress:not([value]){background:Highlight}
.vs>div::after{background:GrayText}
.vs>.d::after,.vs .n i{background:Highlight}
:focus-visible{outline-color:Highlight}
}
`
  );
}
