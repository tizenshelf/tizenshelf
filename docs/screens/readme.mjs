// Renders the README pictures from real renders: the store screens of the screen check and the
// Android installer's recorded screenshot tests. Each picture is a small HTML composition (a TV or
// a phone drawn plainly around the render) captured by the tv-harness's Chromium at 1600x900, then
// written as JPEG.
//
//   node docs/screens/readme.mjs <shots-dir> <out-dir>
//
// <shots-dir> holds the showcase renders (see site/assets/screens/PROVENANCE.md). The JPEGs go to
// <out-dir>; copy them to site/assets/readme/.
// Written for TizenShelf (GPL-3.0).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const [shots, out] = process.argv.slice(2).map((p) => path.resolve(p));
if (!out) {
  console.error("usage: node docs/screens/readme.mjs <shots-dir> <out-dir>");
  process.exit(2);
}
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const { chromium } = createRequire(path.join(harness, "package.json"))("playwright-core");
mkdirSync(out, { recursive: true });

const W = 1600;
const H = 900;
const store = (name) => "file://" + path.join(shots, "showcase-" + name + "_en_1920_100.png");
const android = (name) =>
  "file://" +
  path.join(
    repo,
    "packages/installer-android/android-src/screenshots",
    name + "-fallback-dark-2.0x.png"
  );

// A warm, dark room: the light of the screen falls on the wall behind it.
const css = `
*{box-sizing:border-box;margin:0}
body{width:${W}px;height:${H}px;overflow:hidden;position:relative;background:#110d0b}
.room{position:absolute;inset:0;background:
 radial-gradient(ellipse 55% 60% at var(--gx,50%) var(--gy,42%),rgba(214,124,82,.20),transparent 70%),
 radial-gradient(ellipse 40% 45% at 12% 96%,rgba(70,120,160,.10),transparent 70%),
 linear-gradient(#15100d,#0c0908)}
.tv{position:absolute;padding:9px;border-radius:14px;background:#050404;
 box-shadow:inset 0 0 0 1px rgba(255,236,220,.10),0 6px 14px rgba(0,0,0,.45),0 36px 80px rgba(0,0,0,.55)}
.tv img{display:block;width:100%;border-radius:3px}
.tv::after{content:"";position:absolute;left:50%;bottom:-14px;width:26%;height:7px;transform:translateX(-50%);
 border-radius:0 0 8px 8px;background:#1c1714}
.phone{position:absolute;padding:9px;border-radius:46px;background:#050404;
 box-shadow:inset 0 0 0 1.5px rgba(255,236,220,.14),0 8px 18px rgba(0,0,0,.5),0 40px 80px rgba(0,0,0,.55)}
.phone img{display:block;width:100%;border-radius:37px}
`;
const page = (body, vars = "") =>
  `<!doctype html><meta charset=utf-8><style>:root{${vars}}${css}</style><body><div class=room></div>${body}</body>`;
const tvAt = (src, x, y, w) =>
  `<div class=tv style="left:${x}px;top:${y}px;width:${w}px"><img src="${src}"></div>`;
const phoneAt = (src, x, y, w) =>
  `<div class=phone style="left:${x}px;top:${y}px;width:${w}px"><img src="${src}"></div>`;

// One TV centred on the wall.
const oneTv = (src) => page(tvAt(src, (W - 1340) / 2, 66, 1340));

const pictures = {
  // The store's Home on a TV, and the phone that set it up, done.
  hero: page(
    tvAt(store("home"), 96, 92, 1180) + phoneAt(android("done"), 1200, 262, 262),
    "--gx:44%"
  ),
  // Three steps of the Android installer: Developer Mode, the install, Developer Mode back.
  install: page(
    [android("dev"), android("installing"), android("lock")]
      .map((src, i) => phoneAt(src, 251 + i * 400, 118, 298))
      .join(""),
    "--gy:50%"
  ),
  updates: oneTv(store("my-apps")),
  app: oneTv(store("app"))
};

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: W, height: H } });
for (const [name, html] of Object.entries(pictures)) {
  const file = path.join(out, name + ".html");
  writeFileSync(file, html);
  await tab.goto("file://" + file);
  await tab.waitForLoadState("load");
  const png = path.join(out, name + ".png");
  await tab.screenshot({ path: png });
  execFileSync("magick", [
    png,
    "-strip",
    "-quality",
    "84",
    "-interlace",
    "JPEG",
    path.join(out, name + ".jpg")
  ]);
}
await browser.close();
