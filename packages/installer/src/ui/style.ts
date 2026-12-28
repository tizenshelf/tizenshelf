// SPDX-License-Identifier: GPL-3.0-only
// The page's stylesheet, written once from the tokens.

import { OVERPASS_WOFF2 } from "./font";
import { dark, font, light, motion, size, tv, type Scheme } from "./tokens";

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

/** The step line: segment n under way, the ones before it done; 6 is the end, all done. */
function segments(): string {
  let out = "";
  for (let n = 1; n <= 6; n++) {
    if (n > 1) out += `.s${String(n)} i:nth-child(-n+${String(n - 1)})::before{transform:none}`;
    if (n <= 5)
      out += `.s${String(n)} i:nth-child(${String(n)})::before{transform:none;background:var(--a)}`;
  }
  return out;
}

/** Places in the TV's units by class: the page carries no inline style (its content policy). */
function places(): string {
  const box = [64, 278, 492, 706];
  let out = "";
  // Home and Apps share one grid: columns 240 apart from 96, a tile 200 wide.
  for (let c = 0; c < 6; c++) {
    out += `.tile.p${String(c)},.at.k${String(c)}{left:${px(96 + c * 240)}}`;
  }
  for (let r = 0; r < 3; r++) out += `.at.r${String(r)}{top:${px(220 + r * 156)}}`;
  box.forEach((x, i) => {
    out += `.tb.x${String(i)}{left:${px(x)}}.win[data-focus=b${String(i)}] .rbox{transform:translateX(${px(x)})}`;
    if (i < 3) out += `.bd.x${String(i)}{left:${px(x + 188)}}`;
  });
  return out + `.tring{left:${px(96 + 240 - 20)}}.tlabel{left:${px(96 + 240 - 75)}}`;
}

/** The TV in its own units (art.ts): every part at its place, as the phone draws it. */
function television(): string {
  const tiles = tv.tiles
    .map(
      (pair, i) => `.win .c${String(i)}{background:linear-gradient(135deg,${pair[0]},${pair[1]})}`
    )
    .join("");
  const expo = motion.decelerate;
  return `
.win{position:relative;overflow:hidden;border-radius:${px(size.pill)};background:${tv.glass};box-shadow:inset 0 0 0 ${px(1)} ${tv.edge}}
/* The window's size (--ww, --wh) and its scale (--z: its width over the TV units it shows) come from the page's script. */
.cam{position:absolute;left:0;top:0;width:${px(1648)};height:${px(948)};transform-origin:0 0;transform:translate(calc(var(--ww, 388) * ${px(0.5)} - var(--cx) * var(--z, .4) * ${px(1)}),calc(var(--wh, 318) * ${px(0.5)} - var(--cy) * var(--z, .4) * ${px(1)})) scale(var(--z, .4));transition:opacity 320ms linear}
/* The camera pans once the window has its size: opening or resizing the page does not zoom. */
html[data-fit] .cam{transition:transform ${ms(motion.camera)} ${expo},opacity 320ms linear}
.win[data-dim] .cam{opacity:.5}
/* Where the camera looks (Art.kt, cameraOf): --left, --home and --apps follow the window's shape (client.ts, fit). */
.win{--cx:var(--left,576);--cy:var(--home,558)}
.win[data-scene=apps]{--cy:var(--apps,392)}
.win[data-scene=dialog]{--cx:824;--cy:474}
.win[data-scene=black]{--cx:824;--cy:660}
.tvb{position:absolute;inset:0;border-radius:${px(22)};background:${tv.body};box-shadow:inset 0 0 0 ${px(2)} ${tv.rim};font-family:${font.family};color:${tv.ink}}
.scr{position:absolute;left:${px(24)};top:${px(24)};width:${px(1600)};height:${px(900)};overflow:hidden;border-radius:${px(4)};background:${tv.glass}}
.ly{position:absolute;inset:0;opacity:0;transition:opacity 260ms linear}
.home{background:radial-gradient(${px(900)} ${px(520)} at 78% 18%,${tv.homeWarm},transparent 70%),radial-gradient(${px(1000)} ${px(640)} at 12% 0%,${tv.homeCool},transparent 70%),linear-gradient(170deg,${tv.homeTop},${tv.homeBottom} 64%)}
.win[data-scene=home] .home{opacity:1;transition-duration:520ms}
.h1,.h3{position:absolute;left:${px(96)};white-space:nowrap}
.h1{top:${px(318)};font-size:${px(64)};font-weight:${font.strong};line-height:1.25}
.h1,.h3{transition:opacity 420ms ${expo}}
/* The featured title gives way to the certificate over it. */
.win[data-cert] .h1,.win[data-cert] .h3{opacity:0}
.h3{top:${px(410)};font-size:${px(32)};color:${tv.ink3};line-height:1.35}
.tile{position:absolute;top:${px(580)};width:${px(200)};height:${px(200)};border-radius:${px(40)};display:grid;place-items:center;transition:transform 420ms ${expo}}
.tile svg{display:block;width:50%;height:50%;fill:${tv.ink}}
/* The new tile takes the second place: the ones after it make room once. */
.win[data-shelf] .home>.tile:not(.p0){transform:translateX(${px(240)})}
.new{opacity:0;transition:opacity 420ms ${expo}}
.win[data-shelf] .new{opacity:1}
.mine{transition:transform 520ms ${expo}}
.mine svg{width:100%;height:100%}
.win[data-focused] .mine{transform:scale(1.08)}
.under{position:absolute;inset:0;border-radius:${px(47)};overflow:hidden}
.veil{position:absolute;inset:0;background:${tv.veil};transform-origin:50% 0;transform:scaleY(calc(1 - var(--share)));transition:transform ${ms(motion.share)} ${expo}}
.alert{position:absolute;right:${px(-12)};top:${px(-12)};width:${px(48)};height:${px(48)};border-radius:50%;background:${tv.bad};box-shadow:0 0 0 ${px(6)} ${tv.glass};opacity:0}
.win[data-failed] .alert{opacity:1}
.tring{position:absolute;top:${px(560)};width:${px(240)};height:${px(240)};border-radius:${px(63)};box-shadow:inset 0 0 0 ${px(6)} ${tv.focus};opacity:0;transition:opacity 320ms linear}
.tlabel{position:absolute;top:${px(812)};width:${px(350)};text-align:center;font-size:${px(30)};font-weight:${font.strong};opacity:0;transform:translateY(${px(8)});transition:opacity 360ms ${expo},transform 360ms ${expo}}
.win[data-focused] .tring,.win[data-focused] .tlabel{opacity:1;transform:none}
.tick{position:absolute;left:${px(904)};top:${px(322)};width:${px(112)};height:${px(112)};border-radius:50%;background:${tv.trust};display:grid;place-items:center;opacity:0;transform:translateY(${px(24)});transition:opacity 320ms ${expo},transform 320ms ${expo}}
.tick svg{width:70%;height:70%;fill:${tv.onWhite}}
.win[data-trusted] .tick{opacity:1;transform:none}
.dark{background:${tv.dark};transition:opacity 420ms ${expo}}
.win[data-cert] .dark{opacity:1}
.cert{position:absolute;left:${px(246)};top:${px(346)};width:${px(620)};height:${px(376)};border-radius:${px(20)};background:${tv.paper};color:${tv.onWhite};opacity:0;transform:translateY(${px(48)});transition:opacity 420ms ${expo},transform 420ms ${expo}}
.win[data-cert] .cert{opacity:1;transform:none}
.cs,.cm{position:absolute;left:${px(52)};white-space:nowrap}
.cs{top:${px(46)};font-size:${px(48)};font-weight:${font.strong};line-height:1.25}
.cm{top:${px(112)};font-size:${px(32)};line-height:1.35}
.cl{position:absolute;left:${px(52)};height:${px(14)};border-radius:${px(7)};background:${tv.paperLine}}
.cl.l1{top:${px(208)};width:${px(330)}}.cl.l2{top:${px(244)};width:${px(290)}}.cl.l3{top:${px(280)};width:${px(180)}}
.cert svg{position:absolute;left:${px(440)};top:${px(188)};width:${px(132)};height:${px(164)}}
.rib{fill:${tv.sealDeep}}.seal{fill:${tv.seal}}.edge{fill:none;stroke:${tv.sealEdge};stroke-width:3}.cert .ok{fill:${tv.white}}
.apps{background:linear-gradient(170deg,${tv.appsTop},${tv.appsBottom} 70%)}
.win[data-scene=apps] .apps,.win[data-scene=dialog] .apps{opacity:1;transition-duration:380ms}
/* The title goes under the open dialog, or a long one shows a piece of a word beside it. */
.h2{transition:opacity 220ms linear;position:absolute;left:${px(96)};top:${px(76)};font-size:${px(52)};font-weight:${font.strong}}
.win[data-scene=dialog] .h2,.win[data-scene=black] .h2{opacity:0}
.chip{position:absolute;right:${px(96)};top:${px(80)};width:${px(64)};height:${px(64)};border-radius:${px(32)};background:${tv.dialog};display:grid;place-items:center}
.chip svg{width:${px(30)};height:${px(30)};fill:${tv.ink}}
.at{position:absolute;width:${px(200)};height:${px(128)};border-radius:${px(20)};background:${tv.appTile};display:grid;place-items:center}
.at i{width:${px(72)};height:${px(72)};border-radius:${px(16)};display:grid;place-items:center}
.at i svg{width:50%;height:50%;fill:${tv.ink}}
${tiles}
.scrim{background:${tv.scrim};transition-duration:220ms}
.dlg{position:absolute;left:${px(330)};top:${px(120)};width:${px(940)};height:${px(660)};border-radius:${px(28)};background:${tv.dialog};opacity:0;transform:scale(.94);transition:opacity 340ms ${expo},transform 340ms ${expo}}
.win[data-scene=dialog] .scrim,.win[data-scene=black] .scrim,.win[data-scene=dialog] .dlg,.win[data-scene=black] .dlg{opacity:1;transform:none}
.dt{position:absolute;left:${px(56)};top:${px(48)};font-size:${px(44)};font-weight:${font.strong};white-space:nowrap}
.dr{position:absolute;left:${px(56)};top:${px(150)};font-size:${px(30)};color:${tv.ink2};white-space:nowrap}
.sw{position:absolute;left:${px(584)};top:${px(136)};width:${px(300)};height:${px(68)};border-radius:${px(34)};background:${tv.well}}
.ind{position:absolute;left:${px(5)};top:${px(5)};width:${px(145)};height:${px(58)};border-radius:${px(29)};background:${tv.ink};transform:translateX(${px(145)});transition:transform 240ms ${expo}}
.win[data-on] .ind{transform:none}
.sw span{position:absolute;top:0;width:${px(150)};height:${px(68)};line-height:${px(70)};text-align:center;font-size:${px(28)};font-weight:${font.strong};color:${tv.ink3}}
.sw .on{left:0}.sw .off{left:${px(150)};color:${tv.onWhite}}
.win[data-on] .sw .on{color:${tv.onWhite}}.win[data-on] .sw .off{color:${tv.ink3}}
.ln{position:absolute;left:${px(56)};height:${px(18)};border-radius:${px(9)};background:${tv.line}}
.l1{top:${px(244)};width:${px(780)}}.l2{top:${px(278)};width:${px(420)}}
.ipl{position:absolute;left:${px(56)};top:${px(326)};font-size:${px(28)};color:${tv.ink2};white-space:nowrap}
.tb{position:absolute;top:${px(384)};width:${px(170)};height:${px(88)};border-radius:${px(14)};background:${tv.well};text-align:center;font-size:${px(44)};font-weight:${font.strong};line-height:${px(92)};overflow:hidden}
.tb .v{display:block}
.tb .z{color:${tv.zero}}
.bd{position:absolute;top:${px(452)};width:${px(8)};height:${px(8)};border-radius:${px(4)};background:${tv.boxDot}}
.key{position:absolute;top:${px(528)};width:${px(260)};height:${px(72)};border-radius:${px(36)};background:${tv.key};text-align:center;line-height:${px(76)};font-size:${px(28)};font-weight:${font.strong}}
.key.ok{left:${px(198)}}.key.cancel{left:${px(482)}}
.ring{position:absolute;box-shadow:0 0 0 ${px(5)} ${tv.focus};opacity:0;transition:opacity 160ms linear}
.rsw{left:${px(588)};top:${px(140)};width:${px(147)};height:${px(60)};border-radius:${px(30)}}
.rbox{left:0;top:${px(384)};width:${px(170)};height:${px(88)};border-radius:${px(16)};transform:translateX(${px(64)});transition:opacity 160ms linear,transform 220ms ${expo}}
${places()}
.win[data-focus=sw] .rsw,.win[data-focus^=b] .rbox{opacity:1}
.black{background:${tv.black};transition:opacity 300ms ${motion.accelerate}}
.win[data-scene=black] .black{opacity:1}
.led{position:absolute;left:${px(812)};top:${px(937)};width:${px(24)};height:${px(6)};border-radius:${px(3)};box-shadow:0 0 ${px(18)} ${px(6)} ${tv.ledGlow};background:${tv.led};opacity:0;transition:opacity 300ms linear}
.win[data-scene=black] .led{opacity:1}
`;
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
.sl{flex:none;min-height:${px(size.stepLine)};padding:0 ${px(size.space6 - 8)}}
.segs{display:flex;gap:${px(4)}}
.segs i{flex:1;height:${px(size.stepLine)};border-radius:${px(1)};background:var(--h);position:relative;overflow:hidden}
.segs i::before{content:"";position:absolute;inset:0;background:var(--t);transform-origin:0 0;transform:scaleX(0);transition:transform 420ms ${expo}}
[dir=rtl] .segs i::before{transform-origin:100% 0}
${segments()}

/* Words on the left, the window onto the TV on the right. */
.stage{flex:1;position:relative;display:grid;grid-template-columns:minmax(0,${rem(430)}) minmax(0,1fr);column-gap:clamp(${px(size.space6)},5vw,${px(size.space9 + 8)});align-items:center;padding:${px(size.space3)} ${px(size.space2)} ${px(size.space3)} ${px(size.space9)}}
.art{grid-column:2;grid-row:1;position:relative;width:100%;aspect-ratio:690/560;max-height:calc(100vh - ${px(size.bar + 48)})}
.art .win{position:absolute;inset:0}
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
.dot{flex:none;width:${px(size.space1)};height:${px(size.space1)};margin:${rem(8)} 0 0;border-radius:50%;background:var(--a)}
kbd{font:inherit;font-size:${rem(size.small - 2)};font-weight:${font.strong};display:inline-block;min-width:${font.keyWidth};text-align:center;line-height:1.6;padding:0 ${px(size.space1 - 1)};margin:0 ${px(size.hairline)};border-radius:${px(size.keyRadius)};background:var(--o);color:var(--t)}
.waiting{display:flex;align-items:center;gap:${px(size.space1 + 2)};min-height:${px(size.space3)};color:var(--t2);font-size:${rem(15)};font-weight:${font.strong}}
.waiting .dot{margin:0}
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

.well{display:flex;flex-wrap:wrap;align-items:center;gap:${px(size.space1 + 2)};max-width:${rem(size.line)};color:var(--t2);font-size:${rem(15)};font-weight:${font.strong}}
.well::before{content:"";flex:none;width:${px(size.space1)};height:${px(size.space1)};border-radius:50%;background:var(--a)}
.well>[role=status]{flex:1}
.pct{color:var(--t2);font-variant-numeric:tabular-nums}
.pb{position:relative;flex:0 0 100%;height:${px(size.progress)};margin-top:${px(2)};border-radius:${px(size.progress / 2)};background:var(--h);overflow:hidden}
.pb i{position:absolute;inset:0;border-radius:inherit;background:var(--t);transform-origin:0 0;transform:scaleX(var(--p,0));transition:transform ${ms(motion.share)} ${expo}}
[dir=rtl] .pb i{transform-origin:100% 0}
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
${television()}
.out .words{opacity:0;transform:translateY(-${px(motion.leaveRise)});transition:opacity ${ms(motion.fadeOut)} linear,transform ${ms(motion.fadeOut)} ${motion.accelerate}}
.in .words>*,.in .content>*{animation:fadein ${enter} both,rise ${enter} both;animation-delay:calc(var(--since,0ms) + ${ms(100 + 5 * motion.stagger)})}
.in .words>.content{animation:none}
${stagger}
@keyframes fadein{from{opacity:0}}
@keyframes rise{from{transform:translateY(${px(motion.enterRise)})}}

@media (max-width:${em(size.narrow)}){
.bar{min-height:${px(56)};padding:0 ${px(size.space1 + 4)} 0 ${px(size.space3)}}
.sl{padding:0 ${px(size.space3)}}
.stage{display:flex;flex-direction:column;align-items:stretch;padding:${px(14)} ${px(12)} 0}
.art{width:100%;aspect-ratio:1000/720;max-height:38vh}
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
@media (min-width:${em(size.narrow + 0.1)}){.bar,.sl{width:42%}}
/* A 27-inch 1440p screen at 100 %: the same layout, a quarter larger, so it is not a small island. */
@media (min-width:${px(size.wide)}) and (min-height:${px(size.wideHeight)}){.bar,.sl,.stage{zoom:1.25}}
/* Reduced motion: opacity only, at most ${ms(motion.reduced)}; the camera cuts, nothing slides or grows. */
@media (prefers-reduced-motion:reduce){
.out .words{transform:none;transition:opacity ${ms(motion.fadeOut)} linear}
.in .words>*,.in .content>*{animation:fadein ${ms(motion.reduced)} linear both}
.segs i::before,.pb i,.veil,.part i::before{transition:none}
.cam,html[data-fit] .cam{transition:opacity ${ms(motion.reduced)} linear}
.ly,.dlg,.ring,.rbox,.tring,.tlabel,.black,.led,.ind,.tile,.new,.tick,.cert,.h1,.h2,.h3,.part{transition:opacity ${ms(motion.reduced)} linear!important}
.dlg,.mine,.tlabel,.tick,.cert{transform:none!important}
.win[data-focused] .mine{transform:scale(1.08)!important}
.pri:not(:disabled):active,.sec:not(:disabled):active{transform:none}
}
@media (forced-colors:active){
.btn,.list.one,.tvrow,.offline,.segs i,.well{border:${px(size.hairline)} solid ButtonText}
.pb i,.segs i::before{background:Highlight}
:focus-visible{outline-color:Highlight}
kbd{border:${px(size.hairline)} solid CanvasText}
}
`;
}
