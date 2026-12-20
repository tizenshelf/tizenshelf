// SPDX-License-Identifier: GPL-3.0-only
// The page's stylesheet, written once from the tokens.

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
    `--sf:${colors.surface};--on:${colors.onSurface};--onv:${colors.onSurfaceVariant};` +
    `--pri:${colors.primary};--onpri:${colors.onPrimary};--sc:${colors.secondaryContainer};` +
    `--onsc:${colors.onSecondaryContainer};--scl:${colors.containerLow};--sch:${colors.containerHigh};` +
    `--schh:${colors.containerHighest};--ol:${colors.outline};--olv:${colors.outlineVariant};` +
    `--err:${colors.error};--ok:${colors.ok};--floor:${colors.floor};` +
    `--paper:${colors.paper};--tvbody:${colors.tvBody};--white:${tv.white}`
  );
}

/**
 * One wavelength of the wave as a mask tile: a sine 3 high around the middle of a line `size.waveHeight`
 * tall, `length` long, stroked as wide as the wave's line.
 */
function sine(length: number): string {
  const middle = size.waveHeight / 2;
  let path = "";
  for (let x = -2; x <= length + 2; x += 0.5) {
    const y = middle + 3 * Math.sin((2 * Math.PI * x) / length);
    path += (path ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2);
  }
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 " +
    String(length) +
    " " +
    String(size.waveHeight) +
    "' preserveAspectRatio='none'><path d='" +
    path +
    "' fill='none' stroke='black' stroke-width='" +
    String(size.waveStroke) +
    "'/></svg>";
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
}

/** A colour at a share of its strength, for state layers and the wave's dim tail. */
function mix(color: string, percent: number): string {
  return "color-mix(in srgb," + color + " " + String(percent) + "%,transparent)";
}

/** The stylesheet. */
export function stylesheet(): string {
  const line = (size.waveHeight - size.waveStroke) / 2;
  const wake = 2 * size.waveLength;
  const stroke = `linear-gradient(to right,${mix("var(--pri)", 55)},var(--pri))`;
  const head = (reach: number, from: string, to: string): string =>
    `linear-gradient(to left,${from} 0,${to} ${px(reach)})`;
  const focus = `${px(size.focus)} solid var(--pri)`;
  const full = px(size.control / 2);
  return `
:root{${scheme(light)};color-scheme:light}
@media (prefers-color-scheme:dark){:root{${scheme(dark)};color-scheme:dark}}
@property --p{syntax:"<number>";inherits:true;initial-value:0}
@property --x{syntax:"<number>";inherits:true;initial-value:0}
*{box-sizing:border-box}
html{background:var(--sf);color:var(--on);font-family:${font.family};font-size:${px(size.body)};line-height:${font.leading};-webkit-font-smoothing:antialiased;accent-color:var(--pri);caret-color:var(--pri);scrollbar-color:var(--olv) var(--sf)}
::selection{background:var(--sc);color:var(--onsc)}
body{margin:0}
#app{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column}
p{margin:0}
b{font-weight:${font.strong};color:var(--on)}
.sr{position:absolute;width:${px(size.hairline)};height:${px(size.hairline)};overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ic{width:${px(size.icon)};height:${px(size.icon)};fill:currentColor;flex:none;display:block}
[dir=rtl] .flip{transform:scaleX(-1)}

.bar{height:${px(size.bar)};flex:none;display:flex;align-items:center;gap:${px(size.space1)};width:100%;max-width:${px(size.page)};margin:0 auto;padding:0 ${px(size.space4)}}
.fill{flex:1}
.pos{color:var(--onv);font-size:${px(size.small)};padding:0 ${px(size.space1)}}
.brand{display:inline-flex;align-items:center;gap:${px(size.space1 + size.space1 / 2)};font-weight:${font.strong};padding:0 ${px(size.space1)}}
.brand svg{width:${px(size.mark)};height:${px(size.mark)}}
.brand .mk{fill:none;stroke:var(--white);stroke-width:5.5;stroke-linecap:round}
.brand .mb{fill:var(--white)}

.stage{flex:1;width:100%;max-width:${px(size.page)};margin:0 auto;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,${px(size.words)});column-gap:clamp(${px(size.space6)},6vw,${px(size.space12)});align-content:center;align-items:start;padding:${px(size.space3)} ${px(size.space6)} ${px(size.space8)}}
.art{position:relative;isolation:isolate;aspect-ratio:380/240;width:100%;margin-top:${px(size.space1)}}
.art svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;font-family:${font.family}}
.p{fill:var(--pri)}.pk{stroke:var(--pri)}.ov{fill:var(--olv)}.ovs{stroke:var(--olv)}.os{fill:var(--on)}.ops{stroke:var(--onpri)}.pa{fill:var(--paper)}.fl{fill:var(--floor)}.tb{fill:var(--tvbody)}
.swap{animation:fadein ${ms(motion.art)} ${motion.decelerate}}
.pulse{animation:pulse ${ms(motion.pulse)} linear infinite alternate}
.draw{stroke-dasharray:1;animation:draw ${ms(motion.draw)} ${motion.decelerate} both}
.grow{transform-box:fill-box;transform-origin:center;animation:grow ${ms(motion.draw)} ${motion.decelerate} both}
.drop{animation:drop ${ms(motion.draw)} ${motion.spring} both}
#app[data-ack] .on-ready,#app:not([data-ack]) .on-work{display:none}

.words{min-width:0}
.hl{font-size:${px(size.headline)};font-weight:${font.regular};line-height:${font.leadingTight};letter-spacing:${font.tracking};margin:0 0 ${px(size.space2)};text-wrap:balance}
.hl:focus{outline:none}
.body{color:var(--onv);margin-bottom:${px(size.space2)};max-width:65ch;text-wrap:pretty}
.nw{white-space:nowrap}
.mini{font-size:${px(size.small)};color:var(--onv);margin-bottom:${px(size.space2)}}
.note,.err{margin-bottom:${px(size.space2)};font-size:${px(size.small)};color:var(--onv)}
.nt{font-weight:${font.strong};color:var(--on)}
.err{display:flex;gap:${px(size.space1 + size.space1 / 2)};font-size:${px(size.body)}}
.err .ic{fill:var(--err);margin-top:${px(size.space1 / 4)}}
#app:not([data-late]) .if-late,#app[data-late] .if-early,#app:not([data-still]) .if-still,#app[data-still] .if-waiting,#app:not([data-noanswer]) .if-noanswer,#app[data-noanswer] .if-answer{display:none}

.steps{list-style:none;margin:0 0 ${px(size.space1)};padding:0;counter-reset:s}
.steps>li{counter-increment:s;position:relative;padding-inline-start:${px(size.stepBadge + size.space2)};margin-bottom:${px(size.space2)}}
.steps>li::before{content:counter(s);position:absolute;inset-inline-start:0;top:-${px(size.space1 / 4)};width:${px(size.stepBadge)};height:${px(size.stepBadge)};border-radius:50%;background:var(--schh);display:grid;place-items:center;font-size:${px(size.small)};font-weight:${font.strong}}
.att{color:var(--pri);font-size:${px(size.small)};margin-top:${px(size.space1 / 2)}}
.press{margin-top:${px(size.space1)}}
.steps>li.lead::before{top:${px((size.control - size.stepBadge) / 2)}}
.lead>div>.press{margin-top:0}
.answer{display:grid;margin-top:${px(size.space1)}}
.answer>*{grid-area:1/1;min-width:0}
.keep{visibility:hidden}
.said{display:flex;gap:${px(size.space1)}}
.said+.or{margin-top:${px(size.space1)}}
.said .ic{margin-top:${px(size.space1 / 4)}}
.said.ask{font-weight:${font.medium}}
.said.ask .ic{fill:var(--pri)}.said.ok .ic{fill:var(--ok)}.said.bad .ic{fill:var(--err)}
.dot{flex:none;width:${px(size.phaseDot)};height:${px(size.phaseDot)};margin:${px(size.space1)} ${px((size.icon - size.phaseDot) / 2)} 0;border-radius:50%;background:var(--pri)}
kbd{font:inherit;font-size:${px(size.small)};font-weight:${font.strong};display:inline-block;min-width:${font.keyWidth};text-align:center;line-height:1.6;padding:0 ${px(size.space1 / 2)};margin:0 ${px(size.hairline)};border-radius:${px(size.keyRadius)};background:var(--schh)}
.addr{display:flex;align-items:center;gap:${px(size.space1)};margin-top:${px(size.space1 + size.space1 / 2)};padding-block:${px(size.space1 + size.space1 / 4)};padding-inline:${px(size.space3)} ${px(size.space1)};border-radius:${px(size.radius)};background:var(--sch)}
.addr>div{flex:1;min-width:0}
.lbl{font-size:${px(size.small)};color:var(--onv)}
.ip{font-size:${px(size.address)};line-height:${font.leadingTight};font-weight:${font.medium};font-variant-numeric:tabular-nums;letter-spacing:${font.trackingWide};-webkit-user-select:all;user-select:all}
.icon{width:${px(size.control)};height:${px(size.control)};flex:none;border:0;border-radius:50%;background:none;color:var(--onv);display:grid;place-items:center;cursor:pointer}
.icon .c1,.icon.copied .c0{display:none}
.icon.copied .c1{display:block;fill:var(--ok)}

.list{margin:0 0 ${px(size.space1)};padding:0;border:0;min-width:0;border-radius:${px(size.radius)};background:var(--scl);overflow:hidden}
.list.one{padding:${px(size.space2)} ${px(size.space3)}}
.tvn{display:block;font-weight:${font.medium}}
.tvm{display:block;font-size:${px(size.small)};color:var(--onv)}
.tvrow{display:flex;align-items:center;gap:${px(size.space2)};min-height:${px(size.space8)};padding-block:${px(size.space1)};padding-inline:${px(size.space2 + size.space1 / 2)} ${px(size.space3)};cursor:pointer}
.tvrow+.tvrow{border-top:${px(size.hairline)} solid var(--olv)}
.tvrow input{width:${px(size.icon)};height:${px(size.icon)};margin:0;flex:none}

.working{margin:${px(size.space1 / 2)} 0 ${px(size.space2)}}
.working p{display:flex;gap:${px(size.space2)};margin-top:${px(size.space1)};font-size:${px(size.small)};color:var(--onv);min-height:${font.lineBox}}
.working p span:first-child{flex:1}
.working p span+span{font-variant-numeric:tabular-nums}
.wave{position:relative;height:${px(size.waveHeight)};overflow:hidden;transition:--p ${ms(motion.share)} linear}
.wave i{position:absolute;left:0;top:0;bottom:0;width:calc(var(--p) * 100%)}
.wave i::before,.wave i::after{content:"";position:absolute;inset:0;background:var(--pri);background:${stroke}}
.wave i::before{top:${px(line)};bottom:${px(line)};border-radius:${px(size.waveStroke)};-webkit-mask:${head(wake, "transparent", "black")};mask:${head(wake, "transparent", "black")};transition:opacity ${ms(motion.share)}}
.wave i::after{-webkit-mask:${sine(size.waveLength)} 0 0/${px(size.waveLength)} 100% repeat-x,${head(wake, "black", "transparent")};-webkit-mask-composite:source-in;mask:${sine(size.waveLength)} 0 0/${px(size.waveLength)} 100% repeat-x,${head(wake, "black", "transparent")};mask-composite:intersect;animation:phase ${ms(motion.waveCycle)} linear infinite;transition:opacity ${ms(motion.share)}}
.wave.flat i::before{-webkit-mask:none;mask:none}
.wave.flat i::after{opacity:0}
.wave::after{content:"";position:absolute;top:${px(line)};height:${px(size.waveStroke)};right:0;left:calc(var(--p) * 100% + ${px(size.waveGap)});border-radius:${px(size.waveStroke)};background:var(--sc)}
.wave::before{content:"";position:absolute;z-index:1;right:0;top:${px(line)};width:${px(size.waveStroke)};height:${px(size.waveStroke)};border-radius:50%;background:var(--pri)}
.wave.busy{animation:glide ${ms(motion.glide)} ${motion.glideCurve} infinite}
.wave.busy::before{display:none}
.wave.busy i{width:34%;left:calc(var(--x) * 134% - 34%)}
.wave.busy i::after{-webkit-mask-size:${px(size.waveLengthBusy)} 100%,auto;mask-size:${px(size.waveLengthBusy)} 100%,auto;animation-name:phase-busy}
.wave.busy i::before{-webkit-mask:${head(size.waveLengthBusy * 2, "transparent", "black")};mask:${head(size.waveLengthBusy * 2, "transparent", "black")}}
.wave.busy::after{left:0;--a:calc(var(--x) * 134% - 34% - ${px(size.waveGap)});--b:calc(var(--x) * 134% + ${px(size.waveGap)});-webkit-mask:linear-gradient(to right,black var(--a),transparent var(--a),transparent var(--b),black var(--b));mask:linear-gradient(to right,black var(--a),transparent var(--a),transparent var(--b),black var(--b))}

.phases{list-style:none;margin:${px(size.space1)} 0 ${px(size.space2)};padding:0}
.phases li{display:flex;align-items:center;gap:${px(size.space2)};padding:${px(size.space1 / 2 + size.space1 / 4)} 0;color:var(--onv)}
.phases .done,.phases .now,.phases .miss{color:var(--on)}
.phases .now,.phases .miss{font-weight:${font.medium}}
.phases .ic,.phases i{width:${px(size.phaseIcon)};height:${px(size.phaseIcon)};flex:none}
.phases .ic{fill:var(--ok)}
.phases .miss .ic{fill:var(--pri)}
.phases i{display:grid;place-items:center}
.phases i::before{content:"";width:${px(size.phaseRing)};height:${px(size.phaseRing)};border-radius:50%;border:${px(size.focus)} dashed var(--ol)}
.phases .now i::before{width:${px(size.phaseDot)};height:${px(size.phaseDot)};border:0;background:var(--pri)}

.acts{display:flex;align-items:center;gap:${px(size.space1)};margin-top:${px(size.space3)};min-height:${px(size.control)}}
.acts .working{flex:1;margin:0;margin-inline-end:${px(size.space2)}}
.acts .working p{margin-top:${px(size.space1 / 2)}}
.acts.stack{flex-direction:column;align-items:flex-start}
.stack .mini{margin:0}
.acts>.wave{width:${px(size.space12)}}
.btn{font:inherit;font-weight:${font.medium};display:inline-flex;align-items:center;justify-content:center;gap:${px(size.space1)};min-height:${px(size.control)};padding:0 ${px(size.space3)};border:0;border-radius:${full};text-decoration:none;white-space:nowrap;cursor:pointer;transition:box-shadow ${ms(motion.state)},background-color ${ms(motion.state)}}
.pri{background:var(--pri);color:var(--onpri)}
.ton{background:var(--sc);color:var(--onsc)}
.sec{background:transparent;color:var(--pri);padding:0 ${px(size.space2)}}
.back{background:transparent;color:var(--on);padding:0;padding-inline:${px(size.space1 + size.space1 / 2)} ${px(size.space2)}}
.inline{margin:0 0 ${px(size.space1)};margin-inline-start:-${px(size.space2)}}
.trail{width:${px(size.space2 + size.space1 / 4)};height:${px(size.space2 + size.space1 / 4)}}
.btn:disabled{background:var(--sc);background:${mix("var(--on)", 12)};color:var(--onv);color:${mix("var(--on)", 38)};cursor:default}
.sec:disabled{background:transparent}
.held:disabled{background:var(--schh);color:var(--on)}
:focus-visible{outline:${focus};outline-offset:${px(size.focus)}}
@media (hover:hover){
.btn:not(:disabled):hover,.icon:hover,.tvrow:hover{box-shadow:inset 0 0 0 ${px(size.page)} ${mix("currentColor", 8)}}
}
.btn:not(:disabled):active,.icon:active{box-shadow:inset 0 0 0 ${px(size.page)} ${mix("currentColor", 12)}}

.offline{display:none;position:fixed;left:50%;bottom:${px(size.space6)};transform:translateX(-50%);max-width:${px(size.words)};margin:0;padding:${px(size.space2)} ${px(size.space3)};border-radius:${px(size.radius)};background:var(--on);color:var(--paper);font-size:${px(size.small)}}
#app[data-offline]+.offline{display:block}
#app[data-step=done]+.offline{display:none}
.sheet{display:none;margin-top:${px(size.space3)};padding:${px(size.space3)};border-radius:${px(size.radius)};background:var(--scl)}
#app[data-open=address] [data-form=address],#app[data-open=paste] [data-form=paste],.sheet.open{display:block}
#app[data-open] .own{display:none}
.sheet .body{margin-bottom:0}
.sheet .acts{margin-top:${px(size.space2)}}
.st{font-size:${px(size.title)};font-weight:${font.medium};line-height:${font.leadingTight};margin:0 0 ${px(size.space1)}}
label{display:block;font-size:${px(size.small)};font-weight:${font.medium};margin:${px(size.space2)} 0 ${px(size.space1)}}
input:not([type=radio]),textarea{display:block;width:100%;font:inherit;color:var(--on);background:var(--sf);border:${px(size.hairline)} solid var(--ol);border-radius:${px(size.fieldRadius)};min-height:${px(size.control)};padding:0 ${px(size.space2)}}
textarea{padding:${px(size.space1 + size.space1 / 4)} ${px(size.space2)};resize:vertical;min-height:${px(size.space12)}}
input:not([type=radio]):focus,textarea:focus{outline:${focus};outline-offset:-${px(size.hairline)};border-color:transparent}
[aria-invalid=true]{border-color:var(--err)}
.help{font-size:${px(size.small)};color:var(--onv);margin-top:${px(size.space1)}}
.help.bad{color:var(--err)}

.out .words{opacity:0;transition:opacity ${ms(motion.fadeOut)} linear}
.in .words{animation:fadein ${ms(motion.fadeIn)} linear var(--since,0ms) both}
@keyframes fadein{from{opacity:0}}
@keyframes pulse{from{opacity:0.45}to{opacity:0}}
@keyframes draw{from{stroke-dashoffset:1}}
@keyframes grow{from{transform:scale(0.7);opacity:0}}
@keyframes drop{from{transform:translateY(-${px(size.dropRise)});opacity:0}}
@keyframes phase{to{-webkit-mask-position:${px(size.waveLength)} 0,0 0;mask-position:${px(size.waveLength)} 0,0 0}}
@keyframes phase-busy{to{-webkit-mask-position:${px(size.waveLengthBusy)} 0,0 0;mask-position:${px(size.waveLengthBusy)} 0,0 0}}
@keyframes glide{from{--x:0}to{--x:1}}
@keyframes glide-left{from{left:-34%}to{left:100%}}
@keyframes breath{from{opacity:1}to{opacity:0.4}}

@media (max-width:${px(size.narrow)}){
.bar{padding:0 ${px(size.space1)}}
.stage{grid-template-columns:minmax(0,1fr);align-content:start;row-gap:${px(size.space3)};padding:0 ${px(size.space3)} ${px(size.space6)}}
/* Short windows (and text zoomed in) keep the heading in sight under the drawing. */
.art{max-width:min(${px(size.words)},64vh);justify-self:center}
.words{max-width:${px(size.words)};width:100%;justify-self:center}
.hl{font-size:${px(size.narrowHeadline)}}
}
/* Without registered properties (Safari before 16.4, Firefox before 128) --p and --x cannot move:
   the share slides by its own width instead, and the busy wave rests in the middle, rolling in place. */
.plain .wave i,.plain .wave::after{transition:width ${ms(motion.share)} linear,left ${ms(motion.share)} linear}
.plain .wave.busy{animation:none}
.plain .wave.busy::after{display:none}
.plain .wave.busy i{animation:glide-left ${ms(motion.glide)} ${motion.glideCurve} infinite}
/* A 27-inch 1440p screen at 100 %: the same layout, a quarter larger, so it is not a small island. */
@media (min-width:${px(size.wide)}) and (min-height:${px(size.wideHeight)}){.bar,.stage{zoom:1.25}}
@media (prefers-reduced-motion:reduce){
*,*::before,*::after{animation:none!important;transition:none!important}
.wave.busy{--x:0.5}
.wave.busy i{animation:breath ${ms(motion.breath)} ease-in-out infinite alternate!important}
}
@media (forced-colors:active){
.btn,.icon,.sheet,.list,.offline{border:${px(size.hairline)} solid ButtonText}
.wave i::before,.wave i::after{background:Highlight}
:focus-visible{outline-color:Highlight}
.steps>li::before,kbd{border:${px(size.hairline)} solid CanvasText}
.phases .now i::before{border:${px(size.phaseDot / 2)} solid CanvasText}
}
`;
}
