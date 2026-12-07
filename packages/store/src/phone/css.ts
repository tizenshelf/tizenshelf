// SPDX-License-Identifier: GPL-3.0-only
// phone.css: the Evening look for phones, the same Material 3 tonal scheme as the Android installer
// (terracotta seed from the mark). Light by default, the dark scheme when the phone asks for it.
// Colours are substituted here at build time: no custom properties, grid or flex gap.

import { loadingCss } from "../page/loading";

type Scheme = Record<
  | "surface"
  | "on"
  | "onVariant"
  | "primary"
  | "onPrimary"
  | "container"
  | "onContainer"
  | "list"
  | "high"
  | "error"
  | "errorContainer"
  | "onErrorContainer"
  | "ok"
  | "disabled"
  | "onDisabled",
  string
>;

export const light: Scheme = {
  surface: "#fff8f5",
  on: "#231a15",
  onVariant: "#53443c",
  primary: "#9a4521",
  onPrimary: "#fff",
  container: "#ffdbcc",
  onContainer: "#380d00",
  list: "#fbebe4",
  high: "#f6e7e0",
  error: "#ba1a1a",
  errorContainer: "#ffdad6",
  onErrorContainer: "#410002",
  ok: "#2e6a3e",
  disabled: "rgba(35,26,21,.12)",
  onDisabled: "rgba(35,26,21,.38)"
};

export const dark: Scheme = {
  surface: "#1a110d",
  on: "#f1dfd7",
  onVariant: "#d8c2b8",
  primary: "#ffb596",
  onPrimary: "#581d00",
  container: "#7b2f0d",
  onContainer: "#ffdbcc",
  list: "#271d19",
  high: "#2f2420",
  error: "#ffb4ab",
  errorContainer: "#93000a",
  onErrorContainer: "#ffdad6",
  ok: "#98d5a3",
  disabled: "rgba(241,223,215,.12)",
  onDisabled: "rgba(241,223,215,.38)"
};

/** Every colour rule of the page, for one scheme. */
function paint(s: Scheme): string[] {
  return [
    "html,body{background:" + s.surface + ";color:" + s.on + "}",
    ".hd span,.pair p,.by,.cap,.row small,.empty,.back,.meta,.det p,.route,.acc ul,.acc .os-ic,.dock{color:" +
      s.onVariant +
      "}",
    ".in{background:" + s.high + ";color:" + s.onVariant + "}",
    ".in input,.pair input{color:" + s.on + "}",
    ".in:focus-within,.pair input:focus{box-shadow:inset 0 0 0 2px " + s.primary + "}",
    ".row,.acc div,.sk-row{background:" + s.list + "}",
    ".pb{background:" + s.container + ";color:" + s.onContainer + "}",
    ".big,.panel a{background:" + s.primary + ";color:" + s.onPrimary + "}",
    ".pb:disabled,.big:disabled{background:" + s.disabled + ";color:" + s.onDisabled + "}",
    ".pb:focus-visible,.big:focus-visible,.back:focus-visible,.row:focus-visible,.panel a:focus-visible{outline:3px solid " +
      s.primary +
      "}",
    ".panel{background:" + s.container + ";color:" + s.onContainer + "}",
    ".meta .ok,.route li:not(.o){color:" + s.on + "}",
    ".meta .ok .os-ic,.route .os-ic{color:" + s.ok + "}",
    ".route i{border-color:" + s.onVariant + "}",
    ".acc .w,.msg{background:" + s.errorContainer + ";color:" + s.onErrorContainer + "}",
    ".acc .w .os-ic{color:" + s.onErrorContainer + "}",
    ".pair input,.dock,.os-bone{background:" + s.high + "}",
    ".dock b,.dock>span{color:" + s.on + "}",
    ".dock .pr,.os-run{background:" + s.container + "}",
    ".dock .pr i,.os-run>i{background:" + s.primary + "}",
    ".err{color:" + s.error + "}"
  ];
}

export function phoneCss(): string {
  return [
    ":root{color-scheme:light dark}",
    "*{box-sizing:border-box}",
    "html,body{margin:0}",
    'body{font-family:"Google Sans Flex","Google Sans",Roboto,system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.5;-webkit-text-size-adjust:100%;-webkit-font-smoothing:antialiased;min-height:100vh}',
    "#root{max-width:560px;margin:0 auto;padding:0 16px 128px;font-variant-numeric:tabular-nums}",
    ".os-ic{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}",
    ".os-mark{stroke:none}",
    ".os-badge{display:inline-flex;align-items:center}",
    ".os-badge .os-ic{margin-inline-end:6px}",
    // the app's own art, flat on the tonal surface: no lit shadow on a phone
    ".os-appicon{display:flex;align-items:center;justify-content:center;overflow:hidden;color:#fff;font-weight:500;flex:none;box-shadow:none!important}",
    // top bar: the mark and the TV's address
    ".hd{display:flex;align-items:center;padding:16px 0}",
    ".hd .os-mark{margin-inline-end:16px}",
    ".hd b{display:block;font-size:22px;line-height:28px;font-weight:400}",
    ".hd span{display:block;font-size:14px;line-height:20px}",
    ".in{display:flex;align-items:center;height:56px;padding:0 20px;margin:0 0 16px;border-radius:28px}",
    ".in .os-ic{margin-inline-end:16px}",
    ".in input{flex:1;min-width:0;height:100%;border:0;background:none;font:inherit;outline:0}",
    ".cap{font-size:14px;line-height:20px;font-weight:500;padding:8px 16px}",
    // lists: tonal items 2 px apart, the group rounded as one; the surface between them is the rule
    ".lst{border-radius:24px;overflow:hidden}",
    ".row{display:flex;align-items:center;min-height:76px;padding:12px 16px;cursor:pointer;-webkit-tap-highlight-color:transparent}",
    ".row+.row,.sk-row+.sk-row{margin-top:2px}",
    ".row .tx,.sk-row div{flex:1;min-width:0;margin:0 16px}",
    ".row b{display:block;font-size:16px;line-height:24px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".row small{display:block;font-size:14px;line-height:20px;overflow:hidden;text-overflow:ellipsis}",
    ".row:focus-visible{outline-offset:-3px}",
    ".pb,.big{display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:24px;font:inherit;font-weight:500;letter-spacing:.01em;white-space:nowrap;cursor:pointer}",
    // 44 px: the smallest a finger hits without a miss
    ".pb{height:44px;padding:0 16px;font-size:14px}",
    ".big{width:100%;height:48px;padding:0 24px;font-size:16px}",
    // in a row the name keeps five letters' room, and a long label takes a second line instead
    ".row .tx{min-width:80px}",
    ".row .pb{height:auto;min-height:44px;padding:4px 16px;line-height:18px;white-space:normal;text-align:center}",
    ".big .os-ic{margin-inline-end:8px}",
    ".pb:disabled,.big:disabled{cursor:default}",
    ".pb:focus-visible,.big:focus-visible,.back:focus-visible,.panel a:focus-visible{outline-offset:2px}",
    // the queue, floating over the list
    ".dock{position:fixed;left:16px;right:16px;bottom:16px;max-width:528px;margin:0 auto;border-radius:24px;padding:16px 20px;display:flex;align-items:center;font-size:14px;line-height:20px;box-shadow:0 2px 6px 2px rgba(0,0,0,.15),0 1px 2px rgba(0,0,0,.3)}",
    ".dock>div{flex:1;min-width:0;margin:0 16px}",
    ".dock .pr{height:4px;border-radius:2px;overflow:hidden;margin-top:8px}",
    ".dock .pr i{display:block;height:100%;border-radius:2px}",
    ".panel{border-radius:24px;padding:20px;margin:0 0 16px}",
    ".panel b{display:block;font-weight:500}",
    ".panel p{margin:4px 0 16px;font-size:14px;line-height:20px}",
    ".panel a{display:inline-flex;align-items:center;height:48px;padding:0 24px;border-radius:24px;font-weight:500;text-decoration:none}",
    ".back{display:inline-flex;align-items:center;height:48px;padding:0 16px 0 0;border:0;border-radius:24px;background:none;font:inherit;font-size:14px;font-weight:500;cursor:pointer}",
    ".back .os-ic{transform:rotate(180deg);margin-inline-end:8px}",
    "[dir=rtl] .back .os-ic{transform:none}",
    "[dir=rtl] .row b{text-align:right}",
    ".top{display:flex;align-items:center;margin-top:8px}",
    ".top .os-appicon{margin-inline-end:16px}",
    ".top h1{margin:0;font-size:28px;line-height:36px;font-weight:400}",
    ".by{font-size:14px;line-height:20px;overflow-wrap:anywhere}",
    ".meta{display:flex;flex-wrap:wrap;align-items:center;font-size:14px;line-height:24px;margin:20px 0 8px}",
    ".meta>span{margin-inline-end:20px}",
    ".det p{font-size:16px;line-height:24px;margin:0 0 20px}",
    // provenance as a list of checks: a tick where it passed, an open ring where it did not (yet)
    ".route{list-style:none;margin:24px 0 0;padding:0 16px}",
    ".route li{display:flex;align-items:center;padding:6px 0}",
    ".route .os-ic,.route i{margin-inline-end:16px}",
    ".route i{display:block;flex:none;width:16px;height:16px;margin:2px;margin-inline-end:18px;border:2px solid;border-radius:50%}",
    ".acc{margin-top:16px;border-radius:24px;overflow:hidden}",
    ".acc div{display:flex;align-items:flex-start;padding:16px;font-size:14px;line-height:20px}",
    ".acc div+div{margin-top:2px}",
    ".acc .os-ic{margin-inline-end:16px}",
    ".acc span{flex:1;min-width:0}",
    // one host per line, never broken inside a name
    ".acc ul{margin:4px 0 0;padding:0;list-style:none}",
    ".acc li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".pair{text-align:center;padding-top:64px}",
    ".pair .os-mark{margin:0 auto}",
    ".pair h1{font-size:32px;line-height:40px;font-weight:400;margin:24px 0 8px}",
    ".pair p{margin:0 0 32px}",
    ".pair input{width:240px;height:72px;text-align:center;text-transform:uppercase;letter-spacing:.3em;font:inherit;font-size:32px;font-weight:500;border:0;border-radius:16px;outline:0}",
    ".pair .big{width:240px;margin:24px auto 0;display:flex}",
    ".err{margin-top:16px;font-size:14px;font-weight:500}",
    ".msg{border-radius:16px;padding:12px 16px;margin:0 0 16px;font-size:14px;line-height:20px}",
    ".empty{padding:24px 16px}",
    // loading: the run line (queue steps, pairing), and bones shaped like the list while the first
    // state comes
    loadingCss,
    ".sk-hd{display:flex;align-items:center;padding:16px 0}",
    ".sk-hd>.os-bone{margin-inline-end:16px}",
    ".sk-hd div{flex:1}",
    ".sk-hd .os-bone+.os-bone,.sk-row div .os-bone+.os-bone{margin-top:8px}",
    ".sk-in{margin:0 0 16px;border-radius:28px}",
    ".sk-row{display:flex;align-items:center;min-height:76px;padding:12px 16px}",
    ".sk-row .ic{border-radius:22%}",
    ".sk-row .bt{border-radius:20px}",
    ".pair .os-run{margin:20px auto 0}",
    ...paint(light),
    "@media (prefers-color-scheme:dark){" + paint(dark).join("") + "}",
    ""
  ].join("\n");
}
