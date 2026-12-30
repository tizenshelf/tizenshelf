// SPDX-License-Identifier: GPL-3.0-only
// phone.css: the look of the TV's store for a phone in the hand. One dark look, as on the TV. Phones
// run modern browsers (the script is ES2017), so this has grid, custom properties and min(). What
// moves is moved by stage.tsx, with transform and opacity only; the places here are plain layout, so
// that any width and any size of text works. The layers are fixed and take no room, so #root gets its
// height by itself: Firefox gives screen readers nothing of a page that has none.

export const phoneCss = (): string => `
@font-face{font-family:Overpass;src:url(overpass.woff2) format("woff2");font-weight:400 900}
@font-face{font-family:Overpass;src:url(overpass-vi.woff2) format("woff2");font-weight:400 900;unicode-range:U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+1EA0-1EF9}
:root{color-scheme:dark;--ground:#0d0c0b;--text:#f5f5f7;--t2:rgba(245,245,247,.92);--mut:rgba(245,245,247,.7);--fill:#2b2927;--hair:rgba(255,255,255,.12);--amber:#dfb88a;--ink:#151413;--side:max(env(safe-area-inset-left,0px),env(safe-area-inset-right,0px));--m:max(24px,var(--side));--sb:env(safe-area-inset-top,0px);--foot:calc(env(safe-area-inset-bottom,0px) + 12px);--under:calc(var(--foot) + 24px + max(56px,3.5rem) + 1rem);--soft:cubic-bezier(.4,0,.2,1)}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%;background:var(--ground);scrollbar-width:none}
html,body,#root{height:100%}
body{margin:0;overscroll-behavior-y:none;-webkit-user-select:none;user-select:none;color:var(--text);font-family:Overpass,"Noto Sans","Noto Sans Arabic",system-ui,sans-serif;font-variant-numeric:tabular-nums;line-height:1.4}
h1,h2,p,ul,dl,dd{margin:0;padding:0;font-weight:400}ul{list-style:none}img,svg{display:block}h1:focus{outline:none}
button,input{margin:0;border:0;border-radius:0;padding:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:inherit;touch-action:manipulation}
button{cursor:pointer}:focus-visible{outline:3px solid var(--text);outline-offset:3px}
.os-ic{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.tk{display:inline-flex;align-items:center}.tk span{min-width:0}.tk .os-ic{margin-inline-end:8px;margin-top:-.15em}.am{color:var(--amber)}
@keyframes come{from{opacity:0}}

/* over the list: what is found, your TV, an app; the list under them is never drawn again */
/* a layer; one that fills the whole window Chrome takes for the document, and moves its address bar with it */
.v{position:fixed;inset:0 0 1px;overflow:hidden auto;overscroll-behavior:contain;visibility:hidden;background:var(--ground);scrollbar-width:none}
.in{position:relative;min-height:calc(100% + 1px);padding-bottom:var(--under)}
.v::-webkit-scrollbar,.sh::-webkit-scrollbar,html::-webkit-scrollbar{display:none}
.lid{position:fixed;inset:0 0 auto;height:var(--sb);background:var(--ground);pointer-events:none}

/* a tile */
.til{position:relative;width:100%;aspect-ratio:1;overflow:hidden;border-radius:21%;background:var(--fill)}.til:after{content:"";position:absolute;inset:0;border-radius:inherit;border:1px solid rgba(255,255,255,.1)}
.til img,.til svg{position:absolute;width:100%}.til text{fill:#fff;font-size:54px;font-weight:800}
.dim{transition:opacity 200ms var(--soft)}.big .til{transition:opacity 200ms var(--soft)}.aw .dim,.aw .big .til{opacity:.35}

/* all apps, and what a search finds */
.br{visibility:visible;padding:calc(var(--sb) + 8px) 0 var(--under)}
.gr{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(20rem,100%),1fr))}
.ap button{display:flex;align-items:center;gap:18px;width:100%;min-height:96px;padding:10px var(--m);overflow-wrap:anywhere}.ap button:focus-visible{outline-offset:-4px;border-radius:24px}.ap .dim{width:76px;flex:none}.ap button>span{min-width:0}
.ap b,.ap small{display:block}.ap b{font-size:1.25rem;line-height:1.25;font-weight:600;letter-spacing:-.01em}.ap small{margin-top:1px;font-size:1rem;line-height:1.4;color:var(--mut)}.ap small .tk{color:var(--text)}[dir=rtl] .ap b{text-align:right}
.re .in{padding-top:calc(var(--sb) + 8px);padding-bottom:calc(var(--under) + var(--k,0px))}.re .ap button{gap:16px;min-height:80px}.re .ap .dim{width:60px}.re .ap b{font-size:1.125rem}.re .ap small{font-size:.94rem}
.re h1{padding:12px var(--m) 16px;font-size:min(1.5rem,11vw);line-height:1.2;font-weight:700;letter-spacing:-.02em;text-wrap:balance;overflow-wrap:anywhere}.re p{padding:6px var(--m);color:var(--t2)}

/* one app: its picture goes to three edges of the phone */
.pg{background:none}.bg{position:fixed;inset:0;background:var(--ground)}.pg .in{padding-bottom:calc(var(--under) + 4px)}
.big{position:relative;display:flex;align-items:center;justify-content:center;height:min(100vw,46vh);overflow:hidden;transform-origin:0 0}.big .til{flex:none;border-radius:0}.big .til:after{display:none}
.tx{padding:22px var(--m) 0}.tx h1{font-size:2.75rem;line-height:1.06;font-weight:700;letter-spacing:-.035em;overflow-wrap:anywhere}.tx .by{margin-top:4px;color:var(--mut)}.tx .by.sa{color:var(--t2)}.tx .by .tk{align-items:flex-start}.tx .by .tk .os-ic{margin-top:.05em}.tx .su{margin-top:12px;font-size:1.125rem;line-height:1.4;color:var(--t2)}[dir=rtl] .tx h1,[dir=rtl] .tx .by{text-align:right}
.sh{display:flex;gap:12px;margin-top:22px;padding:0 var(--m);overflow:auto hidden;scroll-snap-type:x proximity;scroll-padding-inline:var(--m);scrollbar-width:none}.sh div{width:272px;height:153px;flex:none;overflow:hidden;border-radius:12px;background:var(--fill);scroll-snap-align:start}.sh img{width:100%;height:100%;object-fit:cover}
.fa{margin:22px var(--m) 0}.fa div{display:flex;justify-content:space-between;gap:20px;padding:14px 0 12px;border-top:1px solid var(--hair)}.fa dt{color:var(--mut)}.fa dd{min-width:0;font-weight:600;text-align:end;overflow-wrap:anywhere}

/* your TV */
.tv .in{padding-top:calc(var(--sb) + 24px)}.tv h1{padding:0 var(--m);font-size:min(2.125rem,13vw);line-height:1.1;font-weight:700;letter-spacing:-.03em;overflow-wrap:anywhere}.tv .co2{padding:4px var(--m) 20px;font-size:1.06rem;color:var(--mut)}.tv h2{padding:14px var(--m) 4px;font-size:1rem;color:var(--mut)}
.tv li{display:flex;align-items:center;gap:16px;min-height:80px;padding:10px var(--m)}.tv li .dim{width:60px;flex:none}.tv li b{min-width:0;font-size:1.125rem;line-height:1.25;font-weight:600}.tv li small{display:block;font-size:.94rem;line-height:1.4;font-weight:400;color:var(--mut)}
.tv button{min-height:48px;margin:14px var(--m) 0;font-weight:600;text-decoration:underline;text-underline-offset:4px}

/* the bar: it floats over the content, on a ground of its own; no blur, which each scroll draws again */
.shade{position:fixed;inset:auto 0 0;height:calc(var(--foot) + 84px);pointer-events:none;background:linear-gradient(transparent,rgba(13,12,11,.5) 24px,var(--ground) 84px)}.shade:after{content:"";position:absolute;inset:100% 0 auto;height:100vh;background:var(--ground)}
.b{position:fixed;inset:auto max(16px,var(--side)) var(--foot);z-index:1;display:flex;gap:4px;min-height:56px;padding:4px;border-radius:28px;background:var(--fill);box-shadow:0 0 0 1px rgba(255,255,255,.1),0 10px 28px rgba(0,0,0,.55);font-size:min(1.125rem,7.5vw);line-height:1.2;font-weight:600;visibility:hidden}.b.on{visibility:visible}.b,.b button{touch-action:none}
.p{display:flex;align-items:center;justify-content:center;min-width:0;min-height:48px;padding:5px 18px 2px;border-radius:24px;text-align:center;overflow-wrap:anywhere;transition:scale 120ms var(--soft)}.p:active{scale:.97}
.p.w{flex:1;background:var(--text);color:var(--ink)}.p.g{flex:1;background:#3a3734}.p.r{flex:none;width:52px;padding:0}.bk{transform:scaleX(-1)}[dir=rtl] .bk{transform:none}
.tabs i{position:absolute;inset-block:4px;inset-inline-start:4px;width:calc(40% - 3.2px);border-radius:24px;background:#4a4642}.tabs{gap:0}.tabs button{position:relative;flex:2 1 0;min-width:0;min-height:48px;padding:3px 8px 0;border-radius:24px;text-align:center;color:var(--mut)}.tabs button.on{color:var(--text)}.tabs bdi{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tabs .fi{flex:1 1 0;display:grid;place-items:center;padding:0;color:var(--text)}
.se{align-items:center;padding:0;padding-inline-start:20px}.se input{flex:1;min-width:0;height:56px;margin-inline-start:12px;padding-top:4px;outline:0;-webkit-user-select:text;user-select:text}.se input::placeholder{font-weight:400;color:var(--mut);opacity:1}.se button{display:grid;place-items:center;width:56px;height:56px;flex:none}
.go{position:relative;display:flex;flex:1;align-items:center;min-width:0;min-height:48px;overflow:hidden;border-radius:24px;background:#3a3734}.go>i{position:absolute;inset:0;background:#5a554f}.go span{position:relative;flex:1;min-width:0;padding:6px 0 3px;padding-inline-start:18px;overflow-wrap:break-word}.go button{position:relative;min-height:48px;padding:3px 18px 0}.go.wt span{padding-block:8px 11px}.go .ln{position:absolute;inset:auto 24px 6px;margin:0;height:3px}
.ok{display:flex;flex:1;align-items:center;justify-content:center;gap:10px;min-width:0;min-height:48px;padding:6px 12px 3px;line-height:1.15}.ok div{min-width:0;overflow-wrap:anywhere}.ok small{display:block;font-size:.78em;font-weight:400;line-height:1.25;color:var(--mut)}.ok.come{animation:come 160ms var(--soft)}.go,.ok{font-size:min(1.125rem,6vw)}
.ln{position:relative;height:4px;border-radius:2px;background:rgba(255,255,255,.18);overflow:hidden}.ln i{position:absolute;inset-block:0;width:32%;background:var(--text);border-radius:2px;animation:run 1500ms cubic-bezier(.45,0,.55,1) infinite}@keyframes run{from{transform:translateX(-100%)}to{transform:translateX(312.5%)}}[dir=rtl] .ln i{animation-name:nur}@keyframes nur{from{transform:translateX(100%)}to{transform:translateX(-312.5%)}}

/* the question */
.ask{position:fixed;inset:0;z-index:2}.ask.yes{z-index:auto}.sc{position:absolute;inset:0;background:rgba(0,0,0,.62);touch-action:none}
.qu{position:absolute;inset:auto 0 0;max-height:100%;overflow:auto;overscroll-behavior:contain;padding:28px var(--m) calc(var(--foot) + 8px);border-radius:28px 28px 0 0;background:#1c1a18;box-shadow:0 -1px 0 rgba(255,255,255,.09)}.tp{display:flex;align-items:center;gap:16px}.tp>div{width:64px;flex:none}.qu h2{min-width:0;font-size:min(1.6rem,9.5vw);line-height:1.18;font-weight:700;letter-spacing:-.02em;text-wrap:balance;overflow-wrap:break-word}.qu p{margin-top:16px;font-size:1.06rem;color:var(--t2)}.qu .by{margin-top:10px;color:var(--mut)}.qu .bb{display:flex;flex-wrap:wrap;gap:12px;margin-top:24px}.qu .p{flex:1 1 40%;min-width:auto;overflow-wrap:break-word;min-height:56px;border-radius:28px;background:rgba(255,255,255,.14);font-size:min(1.125rem,7.5vw);line-height:1.2;font-weight:600}

/* before there are apps: a wait, the TV that does not answer, the code by hand */
.fw{position:fixed;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 var(--m);overflow:hidden auto;text-align:center}.fw h1{font-size:min(2.1rem,13vw);line-height:1.15;font-weight:700;letter-spacing:-.025em;text-wrap:balance;overflow-wrap:break-word}.fw p{margin-top:8px;font-size:1.125rem;color:var(--t2);text-wrap:balance}.fw .tr{margin-top:12px;font-size:1rem;color:var(--mut)}.fw .ln{flex:none;width:160px;margin:26px auto 0}
.co{padding:calc(var(--sb) + 72px) var(--m) 24px;animation:come 200ms var(--soft) both}.co h1{font-size:min(2.4rem,14vw);line-height:1.1;font-weight:700;letter-spacing:-.03em;text-wrap:balance}.co p{margin-top:10px;font-size:1.125rem;color:var(--t2)}.co .er{margin-top:22px;font-weight:600}
.cd{position:relative;display:flex;gap:12px;margin-top:32px;direction:ltr}.cd input{position:absolute;inset:0;width:100%;opacity:0;font-size:16px}.cd span{flex:1;max-width:82px;height:88px;border-radius:16px;background:var(--fill);font-size:2.75rem;line-height:96px;font-weight:700;text-align:center}.cd :focus~.on{box-shadow:inset 0 0 0 2px var(--text)}

@media (max-height:700px){.tx h1{font-size:2.3rem}.cd span{height:72px;line-height:80px}}
@media (min-width:600px){.b{inset-inline:calc(50vw - 14rem)}.qu{inset-inline:max(0px,calc(50vw - 20rem))}.big .til{width:auto;height:100%}.tx,.fa{max-width:44rem}}
/* on its side: the picture at one side, the words at the other */
@media (orientation:landscape) and (max-height:520px){
.pg .in{padding-inline-start:100vh}.big{position:absolute;top:0;inset-inline-start:0;width:100vh;height:100vh}.b.pb{inset-inline-start:calc(100vh + 16px)}.tx h1{font-size:2.4rem}.co{padding-top:32px}
}
/* less motion: the running light stands and breathes */
@media (prefers-reduced-motion:reduce){.ln i,[dir=rtl] .ln i{inset-inline-start:34%;animation:breathe 1600ms linear infinite}@keyframes breathe{0%,100%{opacity:1}50%{opacity:.45}}.p,.dim{transition:none}.p:active{scale:none}}
`;
