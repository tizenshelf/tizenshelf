// SPDX-License-Identifier: GPL-3.0-only
// The page's stylesheet, written once from the tokens.

import { OVERPASS_WOFF2 } from "./font";
import { dark, font, light, motion, size, tv, type Scheme } from "./tokens";

function px(value: number): string {
  return String(value) + "px";
}

function ms(value: number): string {
  return String(value) + "ms";
}

/** The scheme as custom properties; the page follows the system's light or dark setting. */
function scheme(colors: Scheme): string {
  return (
    `--g:${colors.ground};--r:${colors.raised};--o:${colors.overlay};--t:${colors.text};` +
    `--t2:${colors.text2};--m:${colors.muted};--h:${colors.hair};--a:${colors.accent};` +
    `--l:${colors.link};--pl:${colors.plate};--onpl:${colors.onPlate};--ok:${colors.ok};--bad:${colors.bad}`
  );
}

/** A colour at a share of its strength, for state layers. */
function mix(color: string, percent: number): string {
  return "color-mix(in srgb," + color + " " + String(percent) + "%,transparent)";
}

/** The stylesheet. */
export function stylesheet(): string {
  const focus = `${px(size.focus)} solid var(--t)`;
  const enter = `${ms(motion.fadeIn)} ${motion.decelerate}`;
  return `
@font-face{font-family:Overpass;src:url(data:font/woff2;base64,${OVERPASS_WOFF2}) format("woff2");font-weight:400 900;font-display:swap}
:root{${scheme(light)};color-scheme:light}
@media (prefers-color-scheme:dark){:root{${scheme(dark)};color-scheme:dark}}
*{box-sizing:border-box}
html{background:var(--g);color:var(--t);font-family:${font.family};font-size:${px(size.body)};line-height:${font.leading};-webkit-font-smoothing:antialiased;accent-color:var(--t);caret-color:var(--t);scrollbar-color:var(--o) var(--g)}
::selection{background:var(--o);color:var(--t)}
body{margin:0}
#app{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column}
p{margin:0}
b{font-weight:${font.strong};color:var(--t)}
a{color:var(--l)}
.sr{position:absolute;width:${px(size.hairline)};height:${px(size.hairline)};overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ic{width:${px(size.icon)};height:${px(size.icon)};fill:currentColor;flex:none;display:block}

.bar{height:${px(size.bar)};flex:none;display:flex;align-items:center;gap:${px(size.space2)};width:100%;max-width:${px(size.page)};margin:0 auto;padding:0 ${px(size.space3)}}
.fill{flex:1}
.pos{color:var(--m);font-size:${px(size.small)}}
.bar .sec,.bar .ref{font-size:${px(size.small)}}
.sl{height:${px(size.stepLine)};width:calc(100% - ${px(size.space6)});max-width:${px(size.page - size.space6)};margin:0 auto;background:var(--h);flex:none}
.sl i{display:block;height:100%;background:var(--t);transform-origin:0 0;transition:transform ${ms(motion.art)} ${motion.decelerate}}
[dir=rtl] .sl i{transform-origin:100% 0}
.sl .s1{transform:scaleX(0.2)}.sl .s2{transform:scaleX(0.4)}.sl .s3{transform:scaleX(0.6)}.sl .s4{transform:scaleX(0.8)}.sl .s5{transform:scaleX(1)}

.stage{flex:1;width:100%;max-width:${px(size.page)};margin:0 auto;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:clamp(${px(size.space6)},5vw,${px(size.space9)});align-content:center;align-items:center;padding:${px(size.space3)} ${px(size.space11)} ${px(size.space6)}}
.art{position:relative;isolation:isolate;aspect-ratio:360/220;width:100%;filter:drop-shadow(0 ${px(size.shadowY)} ${px(size.shadowBlur)} ${tv.shadow})}
.art svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;font-family:${font.family}}
.swap{animation:fadein ${ms(motion.art)} ${motion.decelerate}}
#app[data-ack] .on-ready,#app:not([data-ack]) .on-work{display:none}

.words{min-width:0}
.hl{font-size:${px(size.headline)};font-weight:${font.heavy};line-height:${font.leadingTight};letter-spacing:${font.tracking};margin:0 0 ${px(size.space1 + 2)};text-wrap:balance}
.hl:focus{outline:none}
.body{color:var(--t2);margin-bottom:${px(size.space2)};max-width:${px(size.line)};text-wrap:pretty}
.nw{white-space:nowrap}
.mini{font-size:${px(size.small)};color:var(--m);margin-bottom:${px(size.space2)};max-width:${px(size.line)}}
.note,.err{margin:${px(size.space1 / 4)} 0 ${px(size.space2)};color:var(--t2);max-width:${px(size.line)}}
.nt{font-weight:${font.strong};color:var(--t)}
.err{display:flex;gap:${px(size.space1 + 2)}}
.err .ic{fill:var(--bad);margin-top:${px(size.space1 / 4 + 1)}}
#app:not([data-late]) .if-late,#app[data-late] .if-early,#app:not([data-still]) .if-still,#app[data-still] .if-waiting,#app:not([data-noanswer]) .if-noanswer,#app[data-noanswer] .if-answer,#app:not([data-tab]) .if-tab,#app[data-tab] .if-notab{display:none}

.steps{list-style:none;margin:${px(size.space1)} 0 ${px(size.space1)};padding:0;counter-reset:s}
.steps>li{counter-increment:s;position:relative;padding-inline-start:${px(size.stepBadge + size.space1 + 2)};margin-bottom:${px(size.space2 - 2)};color:var(--t2)}
.steps>li::before{content:counter(s);position:absolute;inset-inline-start:0;top:${px(1)};width:${px(size.stepBadge)};height:${px(size.stepBadge)};border-radius:50%;background:var(--r);color:var(--t);display:grid;place-items:center;font-size:${px(size.small - 2)};font-weight:${font.strong};line-height:1}
.att{color:var(--t);font-size:${px(size.small)};margin-top:${px(size.space1 / 2)}}
.steps>li.lead::before{top:${px((size.control - size.stepBadge) / 2)}}
.answer{display:grid;margin-top:${px(size.space1 + 4)}}
.answer>*{grid-area:1/1;min-width:0}
.lines{display:grid;gap:${px(size.space1 + 4)}}
.keep{visibility:hidden}
.status{min-height:${px(size.quiet)};margin-top:${px(size.space2)}}
/* In the place of the presses, while the keys go. */
.content+.status{margin-top:${px(size.space3 + 4)}}
.status .mini{margin:0}
.said{display:flex;gap:${px(size.space1 + 4)};color:var(--t)}
.said .ic{width:${px(size.mark)};height:${px(size.mark)};margin-top:${px(size.space1 / 4 + 1)}}
.said.ask .ic{fill:var(--a)}.said.ok .ic{fill:var(--ok)}.said.bad .ic{fill:var(--bad)}
.dot{flex:none;width:${px(size.space1)};height:${px(size.space1)};margin:${px(size.space1)} ${px(5)} 0;border-radius:50%;background:var(--a)}
kbd{font:inherit;font-size:${px(size.small - 2)};font-weight:${font.strong};display:inline-block;min-width:${font.keyWidth};text-align:center;line-height:1.6;padding:0 ${px(size.space1 - 1)};margin:0 ${px(size.hairline)};border-radius:${px(size.keyRadius)};background:var(--o);color:var(--t)}
.addr{display:flex;align-items:center;gap:${px(size.space1)};margin-top:${px(size.space1 + 6)};max-width:${px(size.line)};padding-block:${px(size.space1 / 2)};padding-inline:${px(size.space2)} ${px(size.space1 / 2)};border-radius:${px(size.radius - 2)};background:var(--r)}
.addr>div{flex:1;min-width:0;display:flex;align-items:center;gap:${px(size.space1)}}
.lbl{font-size:${px(size.small - 2)};color:var(--m);margin-inline-end:auto}
.ip{font-size:${px(size.address)};font-variant-numeric:tabular-nums;-webkit-user-select:all;user-select:all}
.addr.big .ip{font-size:${px(size.addressLarge)};font-weight:${font.heavy};line-height:${font.leadingTight}}
.waiting{display:flex;align-items:center;gap:${px(size.space1 / 2)};min-height:${px(size.quiet)};color:var(--m);font-size:${px(size.small)}}
.waiting .dot{margin:0 ${px(size.space1 + 4)} 0 ${px(5)}}
.body.after{margin-top:${px(size.space3 - 4)}}
.icon{width:${px(size.touch)};height:${px(size.touch)};flex:none;border:0;border-radius:50%;background:none;color:var(--m);display:grid;place-items:center;cursor:pointer}
.icon .c1,.icon.copied .c0{display:none}
.icon.copied .c1{display:block;fill:var(--ok)}

.list{display:grid;gap:${px(size.space1 + 2)};margin:${px(size.space2 + 2)} 0 0;padding:0;border:0;min-width:0;max-width:${px(size.line)}}
.list.one,.tvrow{padding:${px(size.space2 - 2)} ${px(size.space2)};border-radius:${px(size.radius)};background:var(--r)}
.list.one{box-shadow:inset 0 0 0 ${px(size.focus)} var(--t)}
.tvn{display:block;font-weight:${font.strong}}
.tvm{display:block;font-size:${px(size.small)};color:var(--m)}
.tvrow{display:block;cursor:pointer}
.tvrow:has(input:checked){box-shadow:inset 0 0 0 ${px(size.focus)} var(--t)}
.tvrow input{position:absolute;opacity:0}
.tvrow:has(input:focus-visible){outline:${focus};outline-offset:${px(size.focus)}}

.stages{display:flex;gap:${px(size.space2 + 2)};margin-top:${px(size.space2 - 2)};font-size:${px(size.small - 1)};color:var(--m)}
.stages .on{color:var(--t)}
.phases{list-style:none;margin:${px(size.space1)} 0 ${px(size.space2)};padding:0}
.phases li{display:flex;gap:${px(size.space1 + 4)};padding:${px(size.space1 - 2)} 0;color:var(--t)}
.phases .miss{font-weight:${font.strong}}
.phases .ic{width:${px(size.mark)};height:${px(size.mark)};margin-top:${px(size.space1 / 4 + 1)};fill:var(--ok)}
.phases .miss .ic{fill:var(--bad)}

.acts{display:flex;flex-wrap:wrap;align-items:center;gap:${px(size.space1 + 4)} ${px(size.space3)};margin-top:${px(size.space3 + 4)}}
.acts.stack{flex-direction:column;align-items:flex-start}
.acts.stack .mini{margin:0}
.btn{font:inherit;font-weight:${font.strong};display:inline-flex;align-items:center;justify-content:center;gap:${px(size.space1 + 2)};border:0;text-decoration:none;white-space:nowrap;cursor:pointer;font-variant-numeric:tabular-nums}
.pri{position:relative;min-width:${px(size.controlWidth)};min-height:${px(size.control)};padding:0 ${px(size.space3 + 4)};border-radius:${px(size.radius)};background:var(--pl);color:var(--onpl);transition:box-shadow ${ms(motion.state)},background-color ${ms(motion.state)}}
.ton{min-height:${px(size.quiet)};padding:0 ${px(size.space2 + 4)};border-radius:${px(size.radius)};background:var(--o);color:var(--t)}
/* Another answer: a button of the same size as the main one, drawn by its edge. */
.sec{min-width:${px(size.controlWidth)};min-height:${px(size.control)};padding:0 ${px(size.space3 + 4)};border-radius:${px(size.radius)};background:transparent;color:var(--t);border:${px(size.focus)} solid var(--m)}
/* A page to read (help, release notes), and a press in the bar: a link with a touch-size target, no edge. */
.ref,.bar .sec{min-width:0;min-height:${px(size.touch)};padding:0 ${px(size.space1 + 2)};border:0;color:var(--l)}
.inline{margin:0 0 ${px(size.space1)}}
.trail{width:${px(size.space2)};height:${px(size.space2)}}
.btn:disabled{opacity:0.38;cursor:default}
.btn.held:disabled,.btn.held{opacity:1;background:var(--o);color:var(--t);cursor:default}
.pb{position:absolute;left:${px(size.space2 + 4)};right:${px(size.space2 + 4)};bottom:${px(size.space1)};height:${px(size.progress)};border-radius:${px(size.progress / 2)};background:${mix("currentColor", 18)};overflow:hidden}
.pb i{position:absolute;inset:0;border-radius:inherit;background:currentColor;transform-origin:0 0;transform:scaleX(var(--p,0));transition:transform ${ms(motion.share)} linear}
[dir=rtl] .pb i{transform-origin:100% 0}
.btn.withbar{padding-bottom:${px(size.space1)}}
:focus-visible{outline:${focus};outline-offset:${px(size.focus)}}
@media (hover:hover){
.btn:not(:disabled):hover,.icon:hover,.tvrow:hover{box-shadow:inset 0 0 0 ${px(size.page)} ${mix("currentColor", 8)}}
.ref:hover,.bar .sec:hover{box-shadow:none;text-decoration:underline;text-underline-offset:${px(size.underline)}}
}
.pri:not(:disabled):active,.sec:not(:disabled):active,.ton:not(:disabled):active,.icon:active{box-shadow:inset 0 0 0 ${px(size.page)} ${mix("currentColor", 12)}}

.offline{display:none;position:fixed;left:50%;bottom:${px(size.space6)};transform:translateX(-50%);max-width:${px(size.words)};margin:0;padding:${px(size.space2)} ${px(size.space3)};border-radius:${px(size.radius)};background:var(--t);color:var(--g);font-size:${px(size.small)}}
#app[data-offline]+.offline{display:block}
#app[data-step=done]+.offline{display:none}
.sheet{display:none}
#app[data-open=address] [data-form=address],#app[data-open=paste] [data-form=paste],.sheet.open{display:block}
#app[data-open] .own,#app[data-open=address] .content,#app[data-open=paste] .content[data-idle]{display:none}
input:not([type=radio]),textarea{display:block;width:100%;max-width:${px(size.line)};margin:${px(size.space2 + 2)} 0 0;font:inherit;font-variant-numeric:tabular-nums;color:var(--t);background:var(--r);border:0;box-shadow:inset 0 0 0 ${px(size.hairline)} var(--h);border-radius:${px(size.radius)};min-height:${px(size.control)};padding:0 ${px(size.space2 + 2)}}
textarea{padding:${px(size.space2 - 2)} ${px(size.space2 + 2)};resize:vertical;min-height:${px(size.space8 * 2)}}
input::placeholder,textarea::placeholder{color:var(--m)}
input:not([type=radio]):focus,textarea:focus{outline:none;box-shadow:inset 0 0 0 ${px(size.focus)} var(--t)}
[aria-invalid=true]{box-shadow:inset 0 0 0 ${px(size.focus)} var(--bad)!important}
.help{color:var(--t2);margin-top:${px(size.space1 + 2)};max-width:${px(size.line)}}
.help.bad{display:flex;gap:${px(size.space1 + 2)}}
.help.bad .ic{fill:var(--bad);margin-top:${px(3)}}

.out .words{opacity:0;transform:translateY(-${px(motion.leaveRise)});transition:opacity ${ms(motion.fadeOut)} linear,transform ${ms(motion.fadeOut)} ${motion.accelerate}}
.in .words{animation:fadein ${enter} var(--since,0ms) both,rise ${enter} var(--since,0ms) backwards}
@keyframes fadein{from{opacity:0}}
@keyframes rise{from{transform:translateY(${px(motion.enterRise)})}}

@media (max-width:${px(size.narrow)}){
.stage{grid-template-columns:minmax(0,1fr);align-content:start;row-gap:${px(size.space3)};padding:${px(size.space3)} ${px(size.space3)} ${px(size.space6)}}
/* Short windows (and text zoomed in) keep the heading in sight under the drawing. */
.art{max-width:min(${px(size.words)},56vh);justify-self:center}
.words{max-width:${px(size.words)};width:100%;justify-self:center}
.hl{font-size:${px(size.narrowHeadline)}}
}
@media (max-width:${px(size.words)}){.acts .pri,.acts .sec{width:100%;min-width:0}}
/* A 27-inch 1440p screen at 100 %: the same layout, a quarter larger, so it is not a small island. */
@media (min-width:${px(size.wide)}) and (min-height:${px(size.wideHeight)}){.bar,.sl,.stage{zoom:1.25}}
/* Reduced motion: opacity only, nothing slides. */
@media (prefers-reduced-motion:reduce){
.out .words{transform:none}
.in .words{animation:fadein ${enter} var(--since,0ms) both}
.sl i,.pb i{transition:none}
}
@media (forced-colors:active){
.btn,.icon,.list.one,.tvrow,.offline,.sl{border:${px(size.hairline)} solid ButtonText}
.pb i,.sl i{background:Highlight}
:focus-visible{outline-color:Highlight}
.steps>li::before,kbd{border:${px(size.hairline)} solid CanvasText}
}
`;
}
