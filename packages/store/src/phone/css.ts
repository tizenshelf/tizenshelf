// SPDX-License-Identifier: GPL-3.0-only
// phone.css: the look of the TV's store for a phone in the hand. One dark look, as on the TV. Phones
// run modern browsers (the script is ES2017), so this has grid, custom properties and min(). What
// moves is moved by index.tsx, with transform and opacity only; the places here are plain layout, so
// that any width and any size of text works.

export const phoneCss = (): string => `
@font-face{font-family:Overpass;src:url(overpass.woff2) format("woff2");font-weight:400 900}
@font-face{font-family:Overpass;src:url(overpass-vi.woff2) format("woff2");font-weight:400 900;unicode-range:U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+1EA0-1EF9}
:root{color-scheme:dark;--ground:#0d0c0b;--text:#f5f5f7;--t2:rgba(245,245,247,.92);--mut:rgba(245,245,247,.68);--fill:#2b2927;--hair:rgba(255,255,255,.14);--amber:#ffbd6b;--ink:#151413;--m:24px;--tw:min(364px,calc(100vw - 48px));--bar:56px;--low:max(22px,env(safe-area-inset-bottom));--soft:cubic-bezier(.4,0,.2,1)}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%;background:var(--ground)}
body{margin:0;overflow:hidden;overscroll-behavior:none}
.f{position:fixed;inset:0;overflow:hidden;background:var(--ground);color:var(--text);font-family:Overpass,"Noto Sans","Noto Sans Arabic",system-ui,sans-serif;font-variant-numeric:tabular-nums;line-height:1.4}
h1,h2,p,ul,dl,dd{margin:0;padding:0;font-weight:400}ul{list-style:none}img,svg{display:block}h1:focus{outline:none}
button,input{margin:0;border:0;border-radius:0;padding:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:inherit;touch-action:manipulation}
button{cursor:pointer}:focus-visible{outline:3px solid var(--text);outline-offset:3px}
.os-ic{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.tk{display:flex;align-items:center}.tk span{min-width:0}.tk .os-ic{margin-inline-end:8px;margin-top:-.15em}.am{color:var(--amber)}
.v{position:absolute;inset:0;padding:92px var(--m) calc(86px + var(--low) + var(--k,0px));overflow:hidden auto;overscroll-behavior:contain;scrollbar-width:none}
.v::-webkit-scrollbar,.sh::-webkit-scrollbar,.li>div::-webkit-scrollbar{display:none}

/* the TV: a small picture in the corner; the same one comes forward when it has something to say */
.hd{position:absolute;inset:0 0 auto;height:82px;pointer-events:none}
.hd:before{content:"";position:absolute;inset:0;background:linear-gradient(var(--ground) 86%,transparent);transition:opacity 200ms var(--soft)}.hd.clear:before{opacity:0}
.hd p{position:absolute;inset-inline:132px var(--m);top:17px;font-size:max(16px,min(1rem,20px));line-height:1.3;font-weight:600;white-space:nowrap}
.hd bdi,.hd span div{overflow:hidden;text-overflow:ellipsis}.hd p>bdi{display:block}[dir=rtl] .hd bdi{text-align:right}.hd p>span{position:relative;display:block;height:1.4em;font-size:.94em;font-weight:400;color:var(--mut)}.hd span div{position:absolute;inset:0}
.tvb{position:absolute;top:14px;left:var(--m);width:var(--tw);border-radius:14px;transform-origin:0 0;direction:ltr}
[dir=rtl] .tvb{left:auto;right:var(--m)}
.tv{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:14px;background:#000;font-size:calc(var(--tw)/100)}
.tvb:after{content:"";position:absolute;inset:0;border-radius:14px;box-shadow:inset 0 0 0 4px rgba(255,255,255,.3)}
.scr,.scr>.on{position:absolute;inset:0;background:#000}
.scr .top{position:absolute;right:5em;top:8em;width:22em;height:22em}.scr .top .ph,.scr .top .qr{width:100%;height:100%}.qr{border-radius:1.6em}
.scr .nm{position:absolute;left:5em;top:9em;width:64em;line-height:1.05;letter-spacing:-.03em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:calc(11*var(--tw)/100);left:calc(5*var(--tw)/100);top:calc(9*var(--tw)/100);width:calc(66*var(--tw)/100);padding-bottom:.15em}
.nm u{text-decoration:none;color:rgba(245,245,247,.45)}.nm s{display:inline-block;width:.06em;height:.9em;margin:0 .04em;background:var(--text);vertical-align:-.12em}
.scr .ln{position:absolute;left:5em;top:26em;width:34em;height:2.6em;margin:0;border-radius:1.3em;background:rgba(255,255,255,.25)}.scr .ln i{border-radius:1.3em}
.scr .row{position:absolute;left:5em;top:38em;display:flex;gap:2.4em}.row>div{position:relative;width:14em;height:14em}.row .in{box-shadow:0 0 0 .9em #000,0 0 0 1.7em #fff;border-radius:1.4em}
.wash{position:absolute;top:0;right:0;width:100%;height:62vh;background:radial-gradient(ellipse 100% 100% at 100% 0,rgba(var(--c),.62),rgba(var(--c),.24) 45%,transparent)}
[dir=rtl] .pg .wash{background:radial-gradient(ellipse 100% 100% at 0 0,rgba(var(--c),.62),rgba(var(--c),.24) 45%,transparent)}
.scr .wash{width:70em;height:52em}
.fw{position:absolute;inset:auto var(--m) 0;overflow:hidden auto;text-align:center}.fw h1{font-size:min(2.1rem,13vw);line-height:1.15;font-weight:700;letter-spacing:-.025em;text-wrap:balance;overflow-wrap:break-word}.fw p{margin-top:8px;font-size:1.125rem;color:var(--t2);text-wrap:balance}.fw .tr{margin-top:12px;font-size:1rem;color:var(--mut)}.fw .ln{width:160px;margin:26px auto 0}.fw.is-wait .ln{margin-top:10px}
.fw.is-tv{position:static;padding-bottom:16px}.fw.is-tv h1{font-size:min(1.6rem,12vw)}
.disc{position:absolute;left:50%;width:60px;height:60px;margin-left:-30px;border-radius:30px;background:var(--text);color:var(--ink);box-shadow:0 8px 24px rgba(0,0,0,.5)}.disc .os-ic{margin:14px}

/* a tile: the dark sheet over it slides up as the TV gets the app */
.til{position:relative;width:100%;aspect-ratio:1;overflow:hidden;border-radius:8.75%;background:var(--fill);transform-origin:0 0}.til:after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)}
.til img,.til svg{position:absolute;width:100%}.til text{fill:#fff;font-size:54px;font-weight:800}
.cov,.cov>div{position:absolute;inset:0}.cov>div{background:rgba(15,15,15,.72)}
.cov .lit:after{content:"";position:absolute;inset:auto 0 0;height:2px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.6) 14%,rgba(255,255,255,.6) 86%,transparent)}

/* all apps */
.br h1{margin:8px 0 20px;font-size:min(2.1rem,14vw);line-height:1.12;font-weight:700;letter-spacing:-.03em;text-wrap:balance;overflow-wrap:anywhere}
.gr{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(max(128px,8rem),100%),1fr));gap:20px 16px}
.ap{position:relative;min-width:0}.ap button{display:block;width:100%;border-radius:14px}.ap button .til{transition:scale 120ms var(--soft)}.ap button:active .til{scale:.97;transition-duration:60ms}
.ap b,.ap small{display:block}.ap b{margin-top:10px;font-size:1.06rem;line-height:1.3;font-weight:600;overflow-wrap:break-word}.ap small{font-size:.94rem;line-height:1.35;color:var(--mut)}.ap small .tk{color:var(--text)}[dir=rtl] .ap b{text-align:right}
.nf{min-width:0;overflow-wrap:break-word;line-height:1.4;color:var(--t2);animation:come 200ms 40ms var(--soft) both}
@keyframes come{from{opacity:0}}

/* one app */
.lt{position:absolute;inset:0 0 auto;height:0}.pg .big{position:relative;width:min(calc(100vw - 48px),42vh,max(120px,calc(100vh - 21rem - 20px)))}.pg .big .til{box-shadow:0 22px 44px rgba(0,0,0,.45)}
.tx{position:relative;max-width:40rem}.tx h1{margin-top:20px;font-size:2.75rem;line-height:1.08;font-weight:700;letter-spacing:-.035em;overflow-wrap:anywhere}.tx .by{margin-top:4px;color:var(--mut)}.tx .su{margin-top:10px;font-size:1.125rem;line-height:1.38;color:var(--t2)}[dir=rtl] .tx h1,[dir=rtl] .tx .by{text-align:right}
.sh{display:flex;gap:12px;margin:22px calc(-1*var(--m)) 0;padding:1px var(--m);overflow:auto hidden;scroll-snap-type:x proximity;scroll-padding-inline:var(--m);scrollbar-width:none}.sh img{width:272px;height:153px;border-radius:12px;object-fit:cover;flex:none;scroll-snap-align:start;background:var(--fill);box-shadow:0 0 0 1px rgba(255,255,255,.08)}
.fa{margin-top:22px}.fa div{display:flex;justify-content:space-between;gap:20px;padding:14px 0 12px;border-top:1px solid var(--hair)}.fa dt{color:var(--mut)}.fa dd{min-width:0;font-weight:600;text-align:end;overflow-wrap:anywhere}

/* what is pressed: at the bottom, where the thumb is */
.bt{position:absolute;inset:auto 0 0;padding:26px var(--m) var(--low);background:linear-gradient(transparent,var(--ground) 24px)}
.ap1{max-height:100%;overflow:hidden auto}
.b0{will-change:transform}.b0:after{content:"";position:absolute;inset:100% 0 auto;height:100vh;background:var(--ground)}
.sta{overflow-wrap:anywhere;padding-bottom:14px;font-weight:600}.sta .lg{font-size:min(1.5rem,9.5vw);line-height:1.25;font-weight:700;letter-spacing:-.015em}.sta small{display:block;margin-top:4px;font-size:1rem;line-height:1.35;font-weight:400;color:var(--t2)}
.bb{display:flex;gap:12px;align-items:stretch;min-height:var(--bar)}
.bn{display:flex;align-items:center;justify-content:center;min-height:var(--bar);border-radius:16px;padding:6px 18px 2px;background:var(--fill);font-size:min(1.125rem,7.5vw);line-height:1.2;font-weight:600;text-align:center;min-width:0;overflow-wrap:anywhere;transition:scale 120ms var(--soft)}.bn:active{scale:.97;transition-duration:60ms}
.bn.wh{flex:1;background:var(--text);color:var(--ink)}.bn.g{flex:1}.bn.sq{flex:none;width:56px;padding:0}.bk{transform:scaleX(-1)}[dir=rtl] .bk{transform:none}
.se{display:flex;align-items:center;min-height:var(--bar);border-radius:16px;padding-inline-start:18px;background:var(--fill);font-size:1.125rem;color:var(--mut)}
.se input{flex:1;min-width:0;height:var(--bar);margin-inline-start:12px;padding-top:4px;font-weight:600;color:var(--text);outline:none}.se input::placeholder{font-weight:400;color:var(--mut);opacity:1}.se input:focus::placeholder{opacity:0}.se button{display:grid;place-items:center;width:var(--bar);height:var(--bar)}
.pr{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;font-size:1.125rem;line-height:1.3}.pr span+span{white-space:nowrap}.sta .ln+small{margin-top:10px}
.ln{position:relative;height:4px;margin-top:8px;border-radius:2px;background:var(--hair);overflow:hidden}.ln i{position:absolute;inset:0;background:var(--text);border-radius:2px}
.ln .ru{width:32%;inset-inline-end:auto;animation:run 1500ms cubic-bezier(.45,0,.55,1) infinite}@keyframes run{from{transform:translateX(-100%)}to{transform:translateX(312.5%)}}[dir=rtl] .ln .ru{animation-name:nur}@keyframes nur{from{transform:translateX(100%)}to{transform:translateX(-312.5%)}}

/* the question */
.ask{position:absolute;inset:0;z-index:2}.ask.yes{z-index:auto}.sc{position:absolute;inset:0;background:rgba(0,0,0,.62)}
.qu{position:absolute;inset:auto 0 0;max-height:100%;overflow:auto;padding:28px var(--m) var(--low);border-radius:28px 28px 0 0;background:#1c1a18;box-shadow:0 -1px 0 rgba(255,255,255,.09)}.tp{display:flex;align-items:center;gap:16px}.tp>div{width:64px;flex:none}.qu h2{min-width:0;font-size:min(1.6rem,9.5vw);line-height:1.18;font-weight:700;letter-spacing:-.02em;text-wrap:balance;overflow-wrap:break-word}.qu p{margin-top:16px;font-size:1.06rem;color:var(--t2)}.qu .by{margin-top:10px;color:var(--mut)}.qu .bb{flex-wrap:wrap;margin-top:24px}.qu .bn{flex:1 1 40%;background:rgba(255,255,255,.14)}

/* the code by hand */
.co{padding-top:72px;animation:come 200ms var(--soft) both}.co h1{font-size:min(2.4rem,14vw);line-height:1.1;font-weight:700;letter-spacing:-.03em;text-wrap:balance}.co p{margin-top:10px;font-size:1.125rem;color:var(--t2)}.co .er{margin-top:22px;font-weight:600}
.cd{position:relative;display:flex;gap:12px;margin-top:32px;direction:ltr}.cd input{position:absolute;inset:0;width:100%;opacity:0;font-size:16px}.cd span{flex:1;max-width:82px;height:88px;border-radius:16px;background:var(--fill);font-size:2.75rem;line-height:96px;font-weight:700;text-align:center}.cd :focus~.on{box-shadow:inset 0 0 0 2px var(--text)}

/* your TV */
.li{position:absolute;inset:0;display:flex;flex-direction:column;padding:0 var(--m) var(--low)}.li>div:first-child{flex:1;min-height:0;overflow:hidden auto;scrollbar-width:none}.li h2{margin:12px 0 6px;font-size:1rem;color:var(--mut)}ul+h2{margin-top:22px!important}
.li li{display:flex;align-items:center;gap:16px;padding:10px 0}.li li+li{border-top:1px solid var(--hair)}.li li>div{width:52px;flex:none}.li b{flex:1;min-width:0;font-size:1.06rem;font-weight:600;line-height:1.3}.li b small{display:block;font-size:.94rem;font-weight:400;color:var(--mut)}.li .bb{flex-wrap:wrap;padding-top:12px}.li .bn{flex:1 1 auto}

@media (max-height:700px){.tx h1{margin-top:14px;font-size:2.3rem}.br h1{font-size:1.8rem}.cd span{height:72px;line-height:80px}}
@media (min-width:600px){.bb,.sta,.se{max-width:40rem}.qu{inset-inline:max(0px,calc(50vw - 20rem))}}
/* on its side: the picture at one side, the words and what is pressed at the other */
@media (orientation:landscape) and (max-height:520px){
:root{--tw:min(420px,46vw)}
.pg{padding-top:44px}.pg .big{position:absolute;top:92px;inset-inline-start:var(--m);width:calc(100vh - 116px)}.pg .tx{margin-inline-start:calc(100vh - 84px)}.tx h1{margin-top:-10px;font-size:2.4rem}
.hd{inset-inline-end:auto;width:360px}.br~.hd:before{width:44vw}
.ap1{inset-inline-start:calc(100vh - 88px);padding-inline-start:28px}.sta{padding-bottom:10px}
.br h1{display:none}.gr{grid-template-columns:repeat(5,1fr)}.b0{inset:0 0 auto auto;width:56%;padding:12px var(--m) 0 0;background:none}[dir=rtl] .b0{inset:0 auto auto 0;padding:12px 0 0 var(--m)}.b0:after{display:none}
.fw{inset-inline:calc(var(--tw) + 56px) var(--m);text-align:start}.fw .ln{margin:22px 0}.li{inset-inline-start:calc(var(--tw) + 32px)}
.qu{inset:0 0 0 auto;width:58%;border-radius:28px 0 0 28px;padding-top:36px}[dir=rtl] .qu{inset:0 auto 0 0;border-radius:0 28px 28px 0}.disc{left:calc(var(--m) + var(--tw)/2)}[dir=rtl] .disc{left:auto;right:calc(var(--m) + var(--tw)/2 - 30px)}
}
/* less motion: the running light stands and breathes */
@media (prefers-reduced-motion:reduce){.ln .ru,[dir=rtl] .ln .ru{inset-inline-start:34%;animation:breathe 1600ms linear infinite}@keyframes breathe{0%,100%{opacity:1}50%{opacity:.45}}.bn,.ap button .til{transition:none}.bn:active,.ap button:active .til{scale:none}}
`;
