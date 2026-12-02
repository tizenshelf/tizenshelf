// Renders the README and site visuals (hero, link previews, the three feature images, the
// TizenBrew comparison) from real store screens: each is an HTML composition around PNGs from
// the screen check, captured by the tv-harness's Chromium.
//
//   node docs/screens/visuals.mjs <shots-dir> <icons-dir> <out-dir>
//
// <shots-dir> holds the showcase renders (see site/assets/screens/PROVENANCE.md), <icons-dir> the
// catalog icons named by sha256. PNGs and the HTML they were captured from go to <out-dir>.
// Written for TizenShelf (GPL-3.0).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const [shots, icons, out] = process.argv.slice(2).map((p) => path.resolve(p));
if (!out) {
  console.error("usage: node docs/screens/visuals.mjs <shots-dir> <icons-dir> <out-dir>");
  process.exit(2);
}
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const { chromium } = createRequire(path.join(harness, "package.json"))("playwright-core");
mkdirSync(out, { recursive: true });
const TIZENTUBE_ICON = "12a9ddcd5436d737917710a62417a613dc401a358c80875f0168ff5b0d6c814c";
copyFileSync(
  path.join(repo, "site", "assets", "fonts", "Overpass-latin.woff2"),
  path.join(out, "Overpass-latin.woff2")
);
copyFileSync(path.join(repo, "site", "assets", "mark.svg"), path.join(out, "mark.svg"));
copyFileSync(path.join(icons, TIZENTUBE_ICON), path.join(out, "tizentube.png"));
// Every app in the showcase catalog, with its own icon, in catalog order: the shelf.
const showcase = JSON.parse(
  readFileSync(path.join(repo, "docs", "screens", "showcase.json"), "utf8")
);
const shelf = showcase.state.catalog.entries.map((e) => {
  copyFileSync(
    path.join(icons, showcase.state.icons[e.id]),
    path.join(out, "icon-" + e.id + ".png")
  );
  return { id: e.id, name: e.name };
});
const shot = (name) => "file://" + path.join(shots, "showcase-" + name + "_en_1920_100.png");

const css = `
@font-face{font-family:O;src:url(Overpass-latin.woff2);font-weight:400 900}
*{box-sizing:border-box;margin:0}
body{width:var(--w);height:var(--h);overflow:hidden;background:#0a1530;color:#cdd7ea;font:400 24px/1.4 O,sans-serif;position:relative}
.field{position:absolute;inset:0;background:
 radial-gradient(ellipse 50% 60% at var(--fx,62%) var(--fy,40%),rgba(63,175,243,.26),transparent 72%),
 radial-gradient(ellipse 30% 40% at 90% 0%,rgba(240,128,48,.13),transparent 72%),
 radial-gradient(ellipse 30% 40% at 8% 100%,rgba(240,128,48,.08),transparent 72%)}
.tv{position:absolute;padding:var(--b,12px);border-radius:16px;background:#05080f;
 box-shadow:inset 0 0 0 1px rgba(190,210,255,.14),0 4px 10px rgba(0,4,16,.55),0 30px 70px rgba(0,4,16,.6)}
.tv img{display:block;width:100%;border-radius:4px}
.tv::after{content:"";position:absolute;left:50%;bottom:-16px;width:22%;height:9px;transform:translateX(-50%);border-radius:0 0 9px 9px;background:#1a2132}
.call{position:absolute;width:var(--cw,360px);padding:18px 22px;border-radius:20px;background:#f2f5fb;color:#0a1530;
 font-weight:800;font-size:25px;line-height:1.25;box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 6px 16px rgba(0,4,16,.55),0 18px 40px rgba(0,4,16,.5)}
.call small{display:block;margin-top:6px;font-weight:500;font-size:19px;color:#2a3b5f;line-height:1.35}
svg.lines{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.lab{position:absolute;padding:26px 32px;border-radius:28px;background:#f2f5fb;color:#0a1530;font-weight:800;font-size:44px;line-height:1.18;
 box-shadow:0 10px 26px rgba(0,4,16,.6),0 30px 60px rgba(0,4,16,.5)}
.lab small{display:block;margin-top:10px;font-weight:500;font-size:32px;color:#26385e;line-height:1.3}
svg.lines path{fill:none;stroke:#f2f5fb;stroke-width:3}
svg.lines circle.o{fill:none;stroke:#0a1530;stroke-width:4}
svg.lines circle.i{fill:#ffc72c;stroke:#f2f5fb;stroke-width:4}
.mark{width:72px;height:72px;border-radius:18px;box-shadow:0 8px 22px rgba(0,4,16,.55)}
.brand{display:flex;align-items:center;gap:18px;color:#f2f5fb;font-weight:900;font-size:40px;letter-spacing:-.01em}
h1{color:#f2f5fb;font-weight:900;letter-spacing:-.03em;line-height:.98}
.chip{display:inline-flex;align-items:center;gap:12px;height:64px;padding:0 18px;border-radius:20px;background:#2c406d;color:#f2f5fb;font-weight:800;font-size:23px;white-space:nowrap;
 box-shadow:inset 0 1px 0 rgba(190,210,255,.1),0 6px 16px rgba(0,4,16,.55)}
.chip img{width:40px;height:40px;border-radius:9px}
.chip.plain{background:#1d2d51;color:#cdd7ea;font-weight:600}
.chip.ok{background:#f2f5fb;color:#0a1530}
.chip svg{width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.arrow{width:32px;height:24px;flex:none;color:#7487a8}
.arrow path{fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
`;
const html = (w, h, body, vars = "") =>
  `<!doctype html><meta charset=utf-8><style>:root{--w:${w}px;--h:${h}px;${vars}}${css}</style><body>${body}</body>`;

// A TV: screen width sw, at (x, y). Returns html and a mapper from 1920x1080 screen points.
function tv(src, x, y, sw, b = 12) {
  const s = sw / 1920;
  return {
    html: `<div class=tv style="left:${x}px;top:${y}px;width:${sw + 2 * b}px;--b:${b}px"><img src="${src}"></div>`,
    at: (px, py) => [x + b + px * s, y + b + py * s]
  };
}

// A store screen on a TV, dimmed except the regions that matter, each with a label next to it.
// Regions and labels are in the screen's own 1920x1080 pixels.
function spotlight(name, src, spots) {
  const W = 1600,
    H = 900,
    sw = 1400,
    b = 12;
  const x = (W - sw - 2 * b) / 2,
    y = 34;
  const s = sw / 1920;
  const holes = spots
    .map(
      (p) =>
        `<rect x="${p.r[0]}" y="${p.r[1]}" width="${p.r[2] - p.r[0]}" height="${p.r[3] - p.r[1]}" rx="24"/>`
    )
    .join("");
  const rings = spots
    .map(
      (p) =>
        `<rect x="${p.r[0]}" y="${p.r[1]}" width="${p.r[2] - p.r[0]}" height="${p.r[3] - p.r[1]}" rx="24" fill="none" stroke="#f2f5fb" stroke-width="5"/>`
    )
    .join("");
  const labels = spots
    .map(
      (p) =>
        `<div class=lab style="left:${p.at[0]}px;top:${p.at[1]}px;width:${p.w}px">${p.text}${p.small ? `<small>${p.small}</small>` : ""}</div>`
    )
    .join("");
  const layer = `<div style="position:absolute;left:${x + b}px;top:${y + b}px;width:1920px;height:1080px;transform:scale(${s});transform-origin:0 0">
<svg width=1920 height=1080 style="position:absolute;inset:0"><defs><mask id=m><rect width=1920 height=1080 fill=white />${holes.replace(/<rect /g, '<rect fill="black" ')}</mask></defs>
<rect width=1920 height=1080 fill="rgba(4,8,20,.66)" mask="url(#m)"/>${rings}</svg>${labels}</div>`;
  return {
    name,
    w: W,
    h: H,
    html: html(
      W,
      H,
      `<div class=field style="--fx:50%;--fy:45%"></div>${tv(src, x, y, sw, b).html}${layer}`
    )
  };
}

const arrow = `<svg class=arrow viewBox="0 0 32 24"><path d="M3 12h24M19 4l8 8-8 8"/></svg>`;
const house = `<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>`;
const shield = `<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>`;
const tt = `<img src="tizentube.png" alt="">`;

const graphics = [
  // README hero and link previews: TizenShelf's mark and name, the shelf of every catalog app
  // (same size, none in front), and the store on a TV showing My apps.
  ...[
    ["hero", 1600, 760, null],
    ["social", 1280, 640, "Open-source apps on your Samsung TV, installed from the remote."],
    ["og", 1200, 630, "Open-source apps on your Samsung TV, installed from the remote."]
  ].map(([name, w, h, line]) => {
    const sw = Math.round(w * 0.5);
    const t = tv(
      shot("my-apps-tabs"),
      w - sw - 24 - 48,
      Math.round((h - sw * 0.5625) / 2) - 8,
      sw,
      12
    );
    const left = w - sw - 24 - 48 - 64 - 56;
    const scale = w / 1600;
    // The hero holds the shelf in one row; the smaller previews in two, never bigger than the mark.
    const cols = line ? 5 : shelf.length;
    const icon = Math.min(Math.floor((left - (cols - 1) * 12) / cols), Math.round(64 * scale));
    const tiles = shelf
      .map(
        (a) =>
          `<img src="icon-${a.id}.png" alt="" style="width:${icon}px;height:${icon}px;border-radius:22%;box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 8px 22px rgba(0,4,16,.55)">`
      )
      .join("");
    return {
      name,
      w,
      h,
      html: html(
        w,
        h,
        `<div class=field style="--fx:74%;--fy:45%"></div>
<div style="position:absolute;left:64px;top:0;bottom:0;width:${left}px;display:flex;flex-direction:column;justify-content:center">
 <div class=brand style="font-size:${Math.round(64 * scale)}px;gap:${Math.round(26 * scale)}px"><img class=mark src="mark.svg" alt="" style="width:${Math.round(112 * scale)}px;height:${Math.round(112 * scale)}px;border-radius:${Math.round(28 * scale)}px">TizenShelf</div>
 ${line ? `<h1 style="margin-top:${Math.round(32 * scale)}px;font-size:${Math.round(44 * scale)}px;line-height:1.08">${line}</h1>` : ""}
 <div style="margin-top:${Math.round(44 * scale)}px;display:grid;grid-template-columns:repeat(${cols},${icon}px);gap:12px;padding-bottom:18px;border-bottom:6px solid #2c406d">${tiles}</div>
</div>${t.html}`
      )
    };
  }),
  spotlight("feature-trust", shot("app"), [
    {
      r: [392, 212, 660, 292],
      at: [700, 196],
      w: 520,
      text: "Who made it, and where it comes from"
    },
    {
      r: [150, 656, 1028, 1000],
      at: [690, 368],
      w: 420,
      text: "One pinned version",
      small: "The TV checks its sha256 before unpacking."
    },
    {
      r: [1120, 520, 1860, 1032],
      at: [1250, 140],
      w: 590,
      text: "Every site it may reach, listed before you install"
    }
  ]),
  spotlight("feature-updates", shot("my-apps"), [
    {
      r: [170, 172, 1225, 224],
      at: [1250, 180],
      w: 600,
      text: "Automatic updates wait for your quiet hours"
    },
    {
      r: [312, 386, 1365, 462],
      at: [320, 560],
      w: 760,
      text: "Undo an update: one version back, for seven days"
    },
    {
      r: [1140, 480, 1340, 808],
      at: [1370, 520],
      w: 470,
      text: "Per app: by itself, ask me, or only when I say"
    }
  ]),
  spotlight("feature-phone", shot("search-phone"), [
    {
      r: [176, 290, 584, 698],
      at: [184, 730],
      w: 640,
      text: "Scan with your phone's camera",
      small: "The TV serves the page on your network."
    },
    {
      r: [590, 436, 1000, 554],
      at: [1040, 420],
      w: 640,
      text: "Enter the code, then type on the phone"
    }
  ]),
  // TizenBrew and TizenShelf, side by side: how you open an app, how you add one.
  {
    name: "compare",
    w: 1600,
    h: 620,
    html: html(
      1600,
      620,
      `<div class=field style="--fx:80%;--fy:30%"></div>
<div style="position:absolute;inset:56px 48px;display:grid;grid-template-columns:190px 600px 1fr;grid-template-rows:56px auto auto;column-gap:32px;row-gap:36px">
 <div></div>
 <div style="color:#a3b3d0;font-weight:800;font-size:20px;letter-spacing:.16em;text-transform:uppercase;align-self:end">TizenBrew</div>
 <div style="color:#ffc72c;font-weight:800;font-size:20px;letter-spacing:.16em;text-transform:uppercase;align-self:end">TizenShelf</div>
 <div style="color:#f2f5fb;font-weight:900;font-size:32px;line-height:1.15;border-top:2px solid #2c406d;padding-top:26px">Opening an app</div>
 <div style="border-top:2px solid #2c406d;padding-top:26px">
  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="chip plain">${house}Home</span>${arrow}<span class="chip plain">TizenBrew</span>${arrow}<span class="chip plain">${tt}TizenTube</span></div>
  <p style="margin-top:20px">Open TizenBrew, then pick the module.</p></div>
 <div style="border-top:2px solid #2c406d;padding-top:26px">
  <div style="display:flex;align-items:center;gap:10px"><span class=chip>${house}Home</span>${arrow}<span class="chip ok">${tt}TizenTube</span></div>
  <p style="margin-top:20px;color:#f2f5fb">Each app has its own tile on the home screen.</p></div>
 <div style="color:#f2f5fb;font-weight:900;font-size:32px;line-height:1.15;border-top:2px solid #2c406d;padding-top:26px">Adding an app</div>
 <div style="border-top:2px solid #2c406d;padding-top:26px">
  <div style="display:flex;align-items:center;gap:10px"><span class="chip plain" style="font-family:ui-monospace,monospace;font-size:22px">npm/@foxreis/tizentube</span></div>
  <p style="margin-top:20px">You type the module's name and decide whether to trust it.</p></div>
 <div style="border-top:2px solid #2c406d;padding-top:26px">
  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class=chip>${tt}TizenTube</span>${arrow}<span class=chip>${shield}Reviewed</span>${arrow}<span class="chip ok">Install</span></div>
  <p style="margin-top:20px;color:#f2f5fb">Version 1.15.2, pinned by hash, scanned and approved by a person.</p></div>
</div>`
    )
  }
];

const browser = await chromium.launch();
for (const g of graphics) {
  const file = path.join(out, g.name + ".html");
  writeFileSync(file, g.html);
  const page = await browser.newPage({
    viewport: { width: g.w, height: g.h },
    deviceScaleFactor: 1
  });
  await page.goto("file://" + file);
  await page.evaluate("document.fonts.ready");
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, g.name + ".png") });
  await page.close();
  console.log(g.name + ".png " + g.w + "x" + g.h);
}
await browser.close();
