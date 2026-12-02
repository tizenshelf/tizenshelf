// phone.css, generated from the same tokens as the TV page (direction A "Night line"), sized for a
// phone. Phones run current browsers, so custom properties, grid and gap are fine here.
// Written for TizenShelf (GPL-3.0).

/* eslint-disable @typescript-eslint/restrict-plus-operands -- px sizes join into CSS text */
import { loadingCss } from "../page/loading";
import { colors as c, radius, shadows, type } from "../page/tokens";

const route = [
  ".route{display:grid;grid-template-columns:repeat(4,1fr);margin-top:18px;position:relative}",
  ".route::before{content:'';position:absolute;left:9px;right:calc(25% - 9px);top:8px;height:3px;border-radius:2px;background:" +
    c.ok +
    "}",
  ".route div{position:relative}",
  ".route i{display:block;width:19px;height:19px;border-radius:50%;background:" +
    c.ground +
    ";border:3px solid " +
    c.ok +
    "}",
  ".route .o i{border-color:" + c.overlay + "}",
  ".route b{display:block;font-size:12px;font-weight:700;margin-top:8px;color:" + c.muted + "}"
].join("");

export function phoneCss(): string {
  return [
    '@font-face{font-family:"Overpass";src:url(overpass.woff2) format("woff2");font-weight:400 900;font-display:swap}',
    "*{box-sizing:border-box}",
    "html,body{margin:0;background:" + c.ground + ";color:" + c.text + "}",
    "body{font-family:" +
      type.family +
      ";font-size:16px;line-height:1.35;-webkit-text-size-adjust:100%;min-height:100vh}",
    "#root{max-width:520px;margin:0 auto;padding:0 20px 120px;font-variant-numeric:tabular-nums}",
    ".os-ic{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}",
    ".os-mark{stroke:none}",
    ".os-line{display:inline-block;flex:none;border-radius:50%;font-weight:800;color:" +
      c.onPlate +
      ";text-align:center}",
    ".os-badge{display:inline-flex;align-items:center;gap:6px}",
    ".os-appicon{display:flex;align-items:center;justify-content:center;overflow:hidden;color:#fff;font-weight:900;flex:none}",
    ".hd{display:flex;align-items:center;gap:12px;padding:20px 0 14px}",
    ".hd b{font-size:18px;font-weight:800;display:block}",
    ".hd span{font-size:14px;color:" + c.ok + ";display:flex;align-items:center;gap:6px}",
    ".hd span i{width:8px;height:8px;border-radius:50%;background:" + c.ok + "}",
    ".in{display:flex;align-items:center;gap:10px;height:52px;padding:0 16px;margin:4px 0 14px;border-radius:" +
      radius.m +
      "px;background:" +
      c.raised +
      ";box-shadow:" +
      shadows.control +
      ";color:" +
      c.muted +
      "}",
    ".in input{flex:1;min-width:0;height:100%;border:0;background:none;color:" +
      c.text +
      ";font:inherit;font-size:18px;outline:0}",
    ".in:focus-within{box-shadow:0 0 0 3px " + c.focus + "}",
    ".cap{font-size:13px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:" +
      c.muted +
      ";padding:6px 0}",
    ".row{display:grid;grid-template-columns:52px 1fr auto;column-gap:12px;align-items:center;padding:12px 0;border-top:1px solid " +
      c.overlay +
      ";cursor:pointer;-webkit-tap-highlight-color:transparent}",
    ".row b{font-size:16px;font-weight:800;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".row small{font-size:14px;color:" +
      c.muted +
      ";display:flex;align-items:center;gap:8px;margin-top:2px}",
    ".pb,.big{display:flex;align-items:center;justify-content:center;gap:10px;font:inherit;font-weight:800;border:0;color:" +
      c.onPlate +
      ";background:" +
      c.text +
      ";box-shadow:" +
      shadows.control +
      ";cursor:pointer}",
    ".pb{min-height:44px;padding:0 16px;border-radius:" + radius.m + "px;font-size:15px}",
    ".big{width:100%;height:56px;border-radius:" + radius.m + "px;font-size:18px}",
    ".pb.q,.big.q{background:" + c.overlay + ";color:" + c.text2 + ";cursor:default}",
    ".pb:focus-visible,.big:focus-visible,.back:focus-visible,.row:focus-visible{outline:3px solid " +
      c.focus +
      ";outline-offset:3px}",
    ".dock{position:fixed;left:12px;right:12px;bottom:16px;max-width:496px;margin:0 auto;border-radius:" +
      radius.m +
      "px;background:" +
      c.raised +
      ";box-shadow:" +
      shadows.panel +
      ";padding:14px 16px;display:grid;grid-template-columns:auto 1fr auto;column-gap:12px;align-items:center;font-size:15px}",
    ".dock b{text-transform:uppercase;font-size:13px;font-weight:800;letter-spacing:.08em;color:" +
      c.focus +
      "}",
    ".dock .pr{height:6px;border-radius:3px;background:" +
      c.overlay +
      ";overflow:hidden;margin-top:6px}",
    ".dock .pr i{display:block;height:100%;background:" + c.focus + "}",
    ".panel{border-radius:" +
      radius.l +
      "px;background:" +
      c.raised +
      ";box-shadow:" +
      shadows.panel +
      ";padding:16px 20px;margin:0 0 14px}",
    ".panel p{margin:0 0 12px;color:" + c.text2 + "}",
    ".back{display:inline-flex;align-items:center;gap:6px;height:44px;border:0;background:none;color:" +
      c.muted +
      ";font:inherit;font-weight:700;cursor:pointer;padding:0}",
    ".back .os-ic{transform:rotate(180deg)}",
    ".top{display:flex;gap:16px;align-items:center;margin-top:6px}",
    ".top h1{margin:0;font-size:28px;font-weight:900;letter-spacing:-.02em}",
    ".by{font-size:14px;color:" + c.muted + "}",
    ".meta{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:14px;font-weight:600;color:" +
      c.muted +
      ";margin:16px 0 10px}",
    ".det p{font-size:16px;line-height:1.45;color:" + c.text2 + ";margin:0 0 16px}",
    ".acc{margin-top:18px;border-radius:" +
      radius.l +
      "px;background:" +
      c.raised +
      ";box-shadow:" +
      shadows.panel +
      ";padding:4px 20px}",
    ".acc div{display:grid;grid-template-columns:24px 1fr;column-gap:12px;padding:12px 0;font-size:15px;color:" +
      c.text2 +
      "}",
    ".acc div+div{border-top:1px solid " + c.overlay + "}",
    // one host per line, never broken inside a name
    ".acc ul{margin:4px 0 0;padding:0;list-style:none;color:" + c.text2 + "}",
    ".acc li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px;line-height:1.5}",
    ".acc span{min-width:0}",
    ".acc .w{color:" + c.warn + "}",
    ".acc .os-ic{color:" + c.text2 + "}",
    ".acc .w .os-ic{color:" + c.warn + "}",
    route,
    ".pair{text-align:center;padding-top:48px}",
    ".pair h1{font-size:28px;font-weight:900;margin:20px 0 8px}",
    ".pair p{color:" + c.text2 + ";margin:0 0 24px}",
    ".pair input{width:220px;height:72px;text-align:center;text-transform:uppercase;letter-spacing:.3em;font:inherit;font-size:32px;font-weight:800;color:" +
      c.text +
      ";background:" +
      c.raised +
      ";border:0;border-radius:" +
      radius.m +
      "px;box-shadow:" +
      shadows.control +
      ";outline:0}",
    ".pair input:focus{box-shadow:0 0 0 3px " + c.focus + "}",
    ".pair .big{width:220px;margin:20px auto 0}",
    ".err{color:" + c.err + ";margin-top:14px;font-weight:700}",
    ".msg{background:" +
      c.errPlate +
      ";color:" +
      c.text +
      ";border-radius:" +
      radius.m +
      "px;padding:12px 16px;margin:0 0 14px;display:flex;gap:10px;align-items:center}",
    ".msg .os-ic{color:" + c.err + "}",
    ".empty{color:" + c.muted + ";padding:24px 0}",
    ".panel a{color:" + c.text + ";font-weight:800}",
    "[dir=rtl] .back .os-ic{transform:none}",
    // loading: the run line (queue steps, pairing), and bones shaped like the list while the first
    // state comes
    loadingCss,
    ".sk-hd{display:flex;align-items:center;gap:12px;padding:20px 0 14px}",
    ".sk-hd div{flex:1}",
    ".sk-hd .os-bone+.os-bone,.sk-row div .os-bone+.os-bone{margin-top:8px}",
    ".sk-in{margin:4px 0 14px;border-radius:" + radius.m + "px}",
    ".sk-row{display:grid;grid-template-columns:52px 1fr auto;column-gap:12px;align-items:center;padding:12px 0;border-top:1px solid " +
      c.overlay +
      "}",
    ".sk-row .ic{border-radius:22%}",
    ".sk-row .bt{border-radius:" + radius.m + "px}",
    ".pair .os-run{margin:18px auto 0}",
    ""
  ].join("\n");
}
