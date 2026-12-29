// SPDX-License-Identifier: GPL-3.0-only
// The page's stylesheet, written once from the tokens.

import { OVERPASS_WOFF2 } from "./font";
import { dark, font, light, motion, size, type Scheme } from "./tokens";

function px(value: number): string {
  return String(value) + "px";
}

/** A size of text, or of what stands in a line of it: it follows the system's text size. */
function rem(value: number): string {
  return String(value / 16) + "rem";
}

/** The same for a width in a media query, where the page's own font size does not count. */
function em(value: number): string {
  return String(value / 16) + "em";
}

/** A size for a phone-wide window (390) as a share of it: an address is one line at every text size. */
function share(value: number): string {
  return String(Math.floor((value / 390) * 1000) / 10) + "vw";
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
  const expo = motion.decelerate;
  const enter = `${ms(motion.fadeIn)} ${expo}`;
  // The parts of new words enter one after the other: the first five, 40 ms apart.
  let stagger = "";
  for (let i = 1; i <= 5; i++) {
    stagger += `.in .words>:nth-child(${String(i)}),.in .content>:nth-child(${String(i)}){animation-delay:calc(var(--since,0ms) + ${ms(100 + (i - 1) * motion.stagger)})}`;
  }
  return `
@font-face{font-family:Overpass;src:url(data:font/woff2;base64,${OVERPASS_WOFF2}) format("woff2");font-weight:400 900;font-display:swap}
:root{${scheme(light)};color-scheme:light}
@media (prefers-color-scheme:dark){:root{${scheme(dark)};color-scheme:dark}}
*{box-sizing:border-box}
html{background:var(--g);color:var(--t);font-family:${font.family};line-height:${font.leading};-webkit-font-smoothing:antialiased;accent-color:var(--t);caret-color:var(--t);scrollbar-color:var(--o) var(--g);font-variant-numeric:tabular-nums}
::selection{background:var(--o);color:var(--t)}
body{margin:0;font-size:${rem(size.body)}}
#app{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column}
p{margin:0}
b{font-weight:${font.strong};color:var(--t)}
a{color:var(--l)}
.sr{position:absolute;width:${px(size.hairline)};height:${px(size.hairline)};overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.defs{position:absolute}
.ic{width:${rem(size.icon)};height:${rem(size.icon)};fill:currentColor;flex:none;display:block}

.bar{min-height:${px(size.bar)};flex:none;display:flex;align-items:center;gap:${px(size.space2)};width:100%;padding:0 ${px(size.space4)} 0 ${px(size.space6 - 8)}}
.fill{flex:1}
.pos{color:var(--t2);font-size:${rem(15)};font-weight:${font.strong};letter-spacing:${font.trackingLabel}}
.bar .sec,.bar .ref{font-size:${rem(15)};color:var(--t2)}

/* Words on the left, the line on the right, up to the window's edge. */
.stage{flex:1;position:relative;display:grid;grid-template-columns:minmax(0,${rem(430)}) minmax(0,1fr);column-gap:clamp(${px(size.space6)},5vw,${px(size.space9 + 8)});align-items:center;padding-block:${px(size.space3)};padding-inline:${px(size.space9)} ${px(size.space2)}}
.art{grid-column:2;grid-row:1;position:relative;margin-inline-end:${px(-size.space2)};aspect-ratio:690/560;max-height:calc(100vh - ${px(size.bar + 48)})}
.art canvas{position:absolute;width:100%;height:100%}
/* What a screen reader finds of the drawing, over it. */
.line{position:absolute;inset:0}
#app[data-ack] .on-ready,#app:not([data-ack]) .on-work{display:none}

.words{grid-column:1;grid-row:1;min-width:0;display:flex;flex-direction:column}
.words>.acts{order:9}
/* The sign-in keeps its presses in one block, hidden while the paste field is open. */
div.own:not(.acts){flex:1;display:flex;flex-direction:column}
.hl{font-size:${rem(size.headline)};font-weight:${font.heavy};line-height:1.12;letter-spacing:${font.trackingTight};margin:0 0 ${px(size.space1 + 2)};text-wrap:balance}
.hl:focus{outline:none}
.body{color:var(--t2);margin-bottom:${px(size.space2)};max-width:${rem(size.line)};text-wrap:pretty}
.nw{white-space:nowrap}
.mini{font-size:${rem(15)};color:var(--m);margin-bottom:${px(size.space2)};max-width:${rem(size.line)}}
.note,.err{margin:${px(size.space1 / 4)} 0 ${px(size.space2)};color:var(--t2);max-width:${rem(size.line)}}
.nt{font-weight:${font.strong};color:var(--t)}
.err{display:flex;gap:${px(size.space1 + 2)}}
.err .ic{fill:var(--bad);margin-top:${px(size.space1 / 4 + 1)}}
#app:not([data-late]) .if-late,#app[data-late] .if-early,#app:not([data-still]) .if-still,#app[data-still] .if-waiting,#app:not([data-noanswer]) .if-noanswer,#app[data-noanswer] .if-answer,#app:not([data-tab]) .if-tab,#app[data-tab] .if-notab{display:none}

.parts{direction:ltr;width:fit-content;font-variant-numeric:normal;display:flex;align-items:flex-end;gap:${px(4)};margin:${px(size.space2 + 2)} 0 ${px(size.space1)};font-size:${rem(size.addressLarge)};line-height:1;font-weight:${font.heavy};letter-spacing:${font.trackingTight};-webkit-user-select:all;user-select:all}
.parts.long{font-size:${rem(size.addressLong)}}
.part{position:relative;padding-bottom:${px(10)};opacity:.22;transition:opacity 200ms linear}
.part.lit{opacity:1}
.part i{position:absolute;left:0;right:0;bottom:0;height:${px(2)};border-radius:${px(1)};background:var(--h)}
.part i::before{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--a);transform-origin:0 0;transform:scaleX(0);transition:transform 360ms ${expo}}
.part.lit i::before{transform:none}
.pd{color:var(--m);padding-bottom:${px(10)}}
.steps{list-style:none;margin:${px(size.space2 + 4)} 0 ${px(size.space1)};padding:0;counter-reset:s}
.steps>li{counter-increment:s;position:relative;padding-inline-start:${rem(size.space3 + 4)};margin-bottom:${px(size.space1 + 2)};color:var(--t2);max-width:${rem(size.line)}}
.steps>li::before{content:counter(s);position:absolute;inset-inline-start:0;top:0;font-weight:${font.heavy};color:var(--m)}
.answer{display:grid;margin-top:${px(size.space1 + 4)}}
.answer>*{grid-area:1/1;min-width:0}
.lines{display:grid;gap:${px(size.space1 + 4)}}
.keep{visibility:hidden}
.status{min-height:${px(size.space3)};margin-top:${px(size.space2 + 2)}}
.status .mini{margin:0}
.said{display:flex;align-items:flex-start;gap:${px(size.space1 + 2)};color:var(--t2);font-size:${rem(15)};font-weight:${font.strong}}
.said .ic{width:${rem(size.mark)};height:${rem(size.mark)};margin-top:${px(2)}}
.said.ask .ic{fill:var(--a)}.said.ok .ic{fill:var(--ok)}.said.bad .ic{fill:var(--bad)}
kbd{font:inherit;font-size:${rem(size.small - 2)};font-weight:${font.strong};display:inline-block;min-width:${font.keyWidth};text-align:center;line-height:1.6;padding:0 ${px(size.space1 - 1)};margin:0 ${px(size.hairline)};border-radius:${px(size.keyRadius)};background:var(--o);color:var(--t)}
.waiting{display:flex;align-items:center;gap:${px(size.space1 + 2)};min-height:${px(size.space3)};color:var(--t2);font-size:${rem(15)};font-weight:${font.strong}}
.body.after{margin-top:${px(size.space3 - 4)}}

.list{display:grid;grid-auto-rows:max-content;gap:${px(size.space1 + 2)};margin:${px(size.space2 + 6)} 0 0;padding:0;border:0;min-width:0;max-width:${rem(size.line)}}
.list.one,.tvrow{min-height:${px(72)};padding:${px(size.space2 - 2)} ${px(size.space2 + 2)};border-radius:${px(18)};box-shadow:inset 0 0 0 ${px(1)} var(--h)}
.list.one{gap:0;background:var(--r);box-shadow:inset 0 0 0 ${px(1.5)} var(--t2)}
.tvn{display:block;font-weight:${font.strong}}
.tvm{display:block;font-size:${rem(14)};color:var(--m)}
.tvrow{display:block;cursor:pointer}
.tvrow:has(input:checked){background:var(--r);box-shadow:inset 0 0 0 ${px(1.5)} var(--t2)}
.tvrow input{position:absolute;opacity:0}
.tvrow:has(input:focus-visible){outline:${focus};outline-offset:${px(size.focus)}}

.stages{display:flex;flex-wrap:wrap;gap:${px(4)} ${px(size.space3 - 2)};margin-top:${px(size.space2 - 2)};white-space:nowrap;font-size:${rem(14)};font-weight:${font.strong};color:var(--m)}
.stages .on{color:var(--t)}.stages .was{color:var(--t2)}
.stages svg{width:${rem(14)};height:${rem(14)};vertical-align:${px(-2)};margin-inline-end:${px(4)};fill:none;stroke:var(--ok);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.phases{list-style:none;margin:${px(size.space1)} 0 ${px(size.space2)};padding:0}
.phases li{display:flex;gap:${px(size.space1 + 4)};padding:${px(size.space1 - 2)} 0;color:var(--t)}
.phases .miss{font-weight:${font.strong}}
.phases .ic{width:${rem(size.mark)};height:${rem(size.mark)};margin-top:${px(size.space1 / 4 + 1)};fill:var(--ok)}
.phases .miss .ic{fill:var(--bad)}

.acts{display:flex;flex-wrap:wrap;align-items:center;gap:${px(size.space1 + 4)};margin-top:${px(size.space4)}}
.acts .btn{flex:1 1 auto}
.acts .btn:only-child{flex:none}
.acts .ref{flex:none}
.acts.stack{flex-direction:column;align-items:flex-start}
.acts.stack .mini{margin:0}
.acts.wait{order:5;margin-top:${px(size.space2 + 2)}}
.btn{font:inherit;font-weight:${font.strong};display:inline-flex;align-items:center;justify-content:center;gap:${px(size.space1 + 2)};border:0;text-align:center;text-decoration:none;cursor:pointer;font-variant-numeric:tabular-nums}
.pri{position:relative;min-width:${px(200)};min-height:${px(size.control)};padding:${px(size.space1)} ${px(size.space3 + 4)};border-radius:${px(size.pill)};background:var(--pl);color:var(--onpl);transition:box-shadow ${ms(motion.state)},background-color ${ms(motion.state)},transform 120ms ${expo}}
/* Another answer: a pill of the main one's size on the raised ground, its edge 3:1 or more on both grounds. */
.sec{min-width:${px(200)};min-height:${px(size.control)};padding:${px(size.space1)} ${px(size.space3 + 4)};border-radius:${px(size.pill)};background:var(--r);color:var(--t);box-shadow:inset 0 0 0 ${px(1.5)} var(--m);transition:transform 120ms ${expo}}
/* A page to read (help, release notes), and a press in the bar: a link with a touch-size target, no edge. */
.ref,.bar .sec{min-width:0;min-height:${px(size.touch)};padding:0 ${px(size.space1 + 2)};border:0;box-shadow:none;background:none;color:var(--l)}
.inline{margin:0 0 ${px(size.space1)}}
.trail{width:${rem(size.space2)};height:${rem(size.space2)}}
/* Quiet, yet opaque: words may lie under a press. */
.btn:disabled{cursor:default}
.pri:disabled{background:color-mix(in srgb,var(--pl) 38%,var(--g))}
.sec:disabled{color:var(--m);box-shadow:inset 0 0 0 ${px(1.5)} var(--h)}
:focus-visible{outline:${focus};outline-offset:${px(3)}}
@media (hover:hover){
.btn:not(:disabled):hover,.tvrow:hover{background-image:linear-gradient(${mix("currentColor", 8)},${mix("currentColor", 8)})}
.ref:hover,.bar .sec:hover{background-image:none;text-decoration:underline;text-underline-offset:${px(size.underline)}}
}
.pri:not(:disabled):active,.sec:not(:disabled):active{transform:scale(.97)}

.offline{display:none;position:fixed;left:50%;bottom:${px(size.space6)};transform:translateX(-50%);max-width:${rem(size.words)};margin:0;padding:${px(size.space2)} ${px(size.space3)};border-radius:${px(size.radius)};background:var(--t);color:var(--g);font-size:${rem(size.small)}}
#app[data-offline]+.offline{display:block}
#app[data-step=done]+.offline{display:none}
.sheet{display:none}
#app[data-open=address] [data-form=address],#app[data-open=paste] [data-form=paste],.sheet.open{display:block}
#app[data-open] .own.own,#app[data-open=address] .content,#app[data-open=paste] .content[data-idle]{display:none}
input:not([type=radio]),textarea{display:block;width:100%;max-width:${rem(size.line)};margin:${px(size.space2 + 2)} 0 0;font:inherit;font-variant-numeric:tabular-nums;color:var(--t);background:var(--r);border:0;box-shadow:inset 0 0 0 ${px(size.hairline)} var(--h);border-radius:${px(size.radius)};min-height:${px(size.control)};padding:0 ${px(size.space2 + 2)}}
textarea{padding:${px(size.space2 - 2)} ${px(size.space2 + 2)};resize:vertical;min-height:${px(size.space8 * 2)}}
input::placeholder,textarea::placeholder{color:var(--m)}
input:not([type=radio]):focus,textarea:focus{outline:none;box-shadow:inset 0 0 0 ${px(size.focus)} var(--t)}
[aria-invalid=true]{box-shadow:inset 0 0 0 ${px(size.focus)} var(--bad)!important}
.help{color:var(--t2);margin-top:${px(size.space1 + 2)};max-width:${rem(size.line)}}
.help.bad{display:flex;gap:${px(size.space1 + 2)}}
.help.bad .ic{fill:var(--bad);margin-top:${px(3)}}
.out .words{opacity:0;transform:translateY(-${px(motion.leaveRise)});transition:opacity ${ms(motion.fadeOut)} linear,transform ${ms(motion.fadeOut)} ${motion.accelerate}}
.in .words>*,.in .content>*{animation:fadein ${enter} both,rise ${enter} both;animation-delay:calc(var(--since,0ms) + ${ms(100 + 5 * motion.stagger)})}
.in .words>.content{animation:none}
${stagger}
@keyframes fadein{from{opacity:0}}
@keyframes rise{from{transform:translateY(${px(motion.enterRise)})}}

@media (max-width:${em(size.narrow)}){
.bar{min-height:${px(56)};padding:0 ${px(size.space1 + 4)} 0 ${px(size.space3)}}
.stage{display:flex;flex-direction:column;align-items:stretch;padding:${px(14)} ${px(12)} 0}
.art{margin:${px(-14)} ${px(-12)} 0;aspect-ratio:412/320;max-height:38vh}
.words{flex:1;padding:${px(28)} ${px(12)} 0}
.words>.acts.wait{margin-top:${px(size.space2 + 2)};padding-top:0}
/* The presses float over the words, which scroll beneath them down to the window's edge and only dim
   there; in the flow, so the last line ends above them once scrolled to the end. */
:is(.words,.own)>.acts:not(.wait){position:sticky;bottom:0;z-index:1;margin-top:auto;padding:${px(28)} 0 ${px(20)};background:linear-gradient(${mix("var(--g)", 0)},${mix("var(--g)", 70)});pointer-events:none;flex-direction:column;align-items:stretch}
/* What deletes is not pressed before it is read: these stand under the words, also where that is below the edge. */
:is(.words,.own)>.acts.read{position:static;background:none}
.words .acts:not(.wait) .btn{pointer-events:auto}
.words .acts:not(.wait) .pri{box-shadow:0 ${px(4)} ${px(12)} ${mix("black", 18)}}
.words .acts:not(.wait) .sec{box-shadow:inset 0 0 0 ${px(1.5)} var(--m),0 ${px(4)} ${px(12)} ${mix("black", 18)}}
.hl{font-size:${rem(size.narrowHeadline)}}
.parts{font-size:min(${rem(size.narrowAddress)},${share(size.narrowAddress)})}
/* What the TV says of a press scrolls out from under the two presses, not only into the window (client.ts, draw). */
.said{scroll-margin-bottom:${px(180)}}
.parts.long{font-size:min(${rem(size.narrowAddressLong)},${share(size.narrowAddressLong)})}
.acts .btn{flex:none;width:100%;min-width:0}
}
@media (max-width:${em(size.narrow)}) and (max-height:${em(size.short)}){.art{display:none}}
@media (min-width:${em(size.narrow + 0.1)}){.bar{width:42%}}
/* A 27-inch 1440p screen at 100 %: the same layout, a quarter larger, so it is not a small island. */
@media (min-width:${px(size.wide)}) and (min-height:${px(size.wideHeight)}){.bar,.stage{zoom:1.25}}
/* Reduced motion: opacity only, at most ${ms(motion.reduced)}; nothing slides or grows, and the line cuts to its end picture (line.ts). */
@media (prefers-reduced-motion:reduce){
.out .words{transform:none;transition:opacity ${ms(motion.fadeOut)} linear}
.in .words>*,.in .content>*{animation:fadein ${ms(motion.reduced)} linear both}
.part i::before{transition:none}
.part{transition:opacity ${ms(motion.reduced)} linear}
.pri:not(:disabled):active,.sec:not(:disabled):active{transform:none}
}
@media (forced-colors:active){
.btn,.list.one,.tvrow,.offline{border:${px(size.hairline)} solid ButtonText}
:root{--t:CanvasText;--o:Canvas;--m:GrayText;--a:Highlight;--bad:CanvasText}
:focus-visible{outline-color:Highlight}
kbd{border:${px(size.hairline)} solid CanvasText}
}
`;
}
