// SPDX-License-Identifier: GPL-3.0-only
// Renders the pictures of the website, the docs and the README from real renders: the store
// screens of showcase.json, rendered by the screen checker, and the Android installer's recorded
// screenshot tests. Each picture is an HTML composition (a TV and a phone drawn plainly around
// the renders) captured and written as JPEG by the tv-harness's Chromium, so the same Chromium
// draws, scales and encodes on every machine.
//
//   node docs/screens/pictures.mjs [--check [--stale-to <dir>]] [--refresh-catalog]
//
// It builds the repository first (npm run build). The pictures go to site/assets/screens/, the
// link preview to site/assets/og.jpg; only a picture that differs from the committed one (stale,
// below) is written, so a run changes no file when the screens did not change. --check writes
// nothing and exits 2 when a committed picture is stale; with --stale-to, each such picture is
// written to <dir> twice, as <name>.committed.jpg and <name>.fresh.jpg, to be looked at side by
// side. The release pull request draws the pictures again (release-pr.yml).
// --refresh-catalog first copies the catalog's published, signed entries into showcase.json.
//
// The same renders give the same bytes: fonts from the repository, icons pinned by their sha256,
// Chromium's own JPEG encoder at a fixed quality, no metadata. Renders of two runs differ by a
// few pixels (text and scaled pictures land a fraction of a pixel apart), so --check compares pixels, not bytes. The home-all
// state ends on a key the store ignores: the screen checker then waits out Home's fade.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { withoutColourProfile } from "./jpeg.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..", "..");
const require = createRequire(import.meta.url);
const flag = (name) => process.argv.includes(name);
const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const fixture = path.join(here, "showcase.json");
const harness = path.resolve(process.env.TV_HARNESS ?? path.join(repo, "..", "tv-harness"));
const { chromium } = createRequire(path.join(harness, "package.json"))("playwright-core");
const tmp = mkdtempSync(path.join(os.tmpdir(), "pictures-"));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));

if (flag("--refresh-catalog")) await refreshCatalog();
// What is rendered is built here first: a build left from another branch or an older checkout
// would otherwise draw the pictures from code that is not the one committed
execFileSync("npm", ["run", "build"], { cwd: repo, stdio: ["ignore", "ignore", "inherit"] });
const showcase = JSON.parse(readFileSync(fixture, "utf8"));
const icons = await fetchIcons(showcase.state.catalog.entries);
const shots = render(icons);
const { ev } = require(path.join(repo, "packages/store/build/page/tokens.js"));

const url = (file) => pathToFileURL(file).href;
const store = (name) => url(path.join(shots, "showcase-" + name + "_en_1920_100.png"));
const android = (name, scale) =>
  url(
    path.join(
      repo,
      "packages/installer-android/android-src/screenshots",
      name + "-fallback-dark-" + scale + "x.png"
    )
  );
const font = url(path.join(repo, "packages/runtime/fonts/Overpass-latin.woff2"));
const mark = url(path.join(repo, "site/assets/mark.svg"));

// Evening's flat ground; the only light is the TV's own, a blurred copy of its screen.
const css = `
@font-face{font-family:Overpass;src:url(${font}) format("woff2");font-weight:400 900}
*{box-sizing:border-box;margin:0}
body{position:relative;overflow:hidden;background:${ev.ground};font-family:Overpass}
.glow{position:absolute;filter:blur(120px);opacity:.1}
.tv{position:absolute;padding:10px;border-radius:12px;background:#050404;
 box-shadow:0 0 0 1px rgba(255,255,255,.06),0 24px 60px rgba(0,0,0,.5)}
.tv>img{display:block;width:100%;border-radius:2px;box-shadow:0 0 0 2px #2b2825}
.neck{position:absolute;height:22px;width:44px;background:#141210}
.foot{position:absolute;height:8px;width:220px;border-radius:4px;background:#1d1a17;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.08)}
.floor{position:absolute;height:40px;border-radius:50%;background:rgba(0,0,0,.08);filter:blur(10px)}
.phone{position:absolute;padding:4px;background:#050404;
 box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),0 18px 40px rgba(0,0,0,.55)}
.phone>img{display:block;width:100%;height:100%;object-fit:cover;object-position:top}
`;

/** A TV with its screen `w` wide at (x, y), standing on its foot; s scales the fixed parts. */
function tv(src, x, y, w, s = 1) {
  const h = Math.round((w * 9) / 16);
  const b = Math.round(10 * s);
  const bottom = y + h + b;
  const mid = x + w / 2;
  const foot = 220 * s;
  return (
    `<img class=glow src="${src}" style="left:${x}px;top:${y + 40 * s}px;width:${w}px;height:${h}px">` +
    `<div class=neck style="left:${mid - 22 * s}px;top:${bottom}px;width:${44 * s}px;height:${22 * s}px"></div>` +
    `<div class=foot style="left:${mid - foot / 2}px;top:${bottom + 22 * s}px;width:${foot}px;height:${8 * s}px"></div>` +
    `<div class=floor style="left:${mid - foot * 0.7}px;top:${bottom + 30 * s}px;width:${foot * 1.4}px;height:${40 * s}px"></div>` +
    `<div class=tv style="left:${x - b}px;top:${y - b}px;width:${w + 2 * b}px;padding:${b}px">` +
    `<img id=screen src="${src}" style="height:${h}px"></div>`
  );
}

/** A phone of outer size w x h at (x, y). */
const phone = (src, x, y, w, h, r = 28) =>
  `<div class=phone style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${r}px">` +
  `<img src="${src}" style="border-radius:${r - 4}px"></div>`;

/** An installer screen of size w x h at (x, y), with no device around it. */
const flat = (src, x, y, w, h) =>
  `<img src="${src}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;` +
  `object-fit:cover;object-position:top;border-radius:20px;box-shadow:0 0 0 1px rgba(255,255,255,.1)">`;

/** The mark, the name and the line under it, placed by their baselines; the line wraps once. */
const lockup = (x, markTop, markSize, name, nameBase, line, lineBase) =>
  `<img src="${mark}" style="position:absolute;left:${x}px;top:${markTop}px;width:${markSize}px">` +
  `<svg style="position:absolute;left:0;top:0;overflow:visible" width=1 height=1>` +
  `<text id=wordmark x=${x - name * 0.06} y=${nameBase} font-size=${name} font-weight=800 letter-spacing=${-name * 0.03} fill="${ev.text}">TizenShelf</text>` +
  `<text x=${x} y=${lineBase} font-size=${line} font-weight=500 fill="${ev.muted}">Open-source apps<tspan x=${x} dy=${line * 1.25}>for your Samsung TV</tspan></text></svg>`;

const page = (w, h, body) =>
  `<!doctype html><meta charset=utf-8><style>${css}body{width:${w}px;height:${h}px}</style><body>${body}</body>`;

// The social card, laid out at 1280x640; og.jpg is the same card at 1200x630.
const social = (w, h) => {
  const s = Math.min(w / 1280, h / 640);
  return page(
    w,
    h,
    `<div style="position:absolute;width:1280px;height:640px;left:${(w - 1280 * s) / 2}px;top:${(h - 640 * s) / 2}px;transform:scale(${s});transform-origin:0 0">` +
      lockup(80, 200, 76, 92, 368, 28, 420) +
      tv(store("home-all"), 610, 112, 600, 0.72) +
      phone(android("done", "1.0"), 1086, 271, 150, 325, 24) +
      `</div>`
  );
};

const oneTv = (name) => ({
  size: [1600, 900],
  html: page(1600, 900, tv(store(name), 140, 76, 1320))
});
/** name: { size: [w, h], html, small: also written at half size as name-800.jpg }. */
const pictures = {
  "lockup-1600": {
    size: [1600, 900],
    rule: true,
    html: page(
      1600,
      900,
      lockup(96, 292, 88, 104, 486, 34, 548) +
        tv(store("home-all"), 700, 196, 830) +
        phone(android("done", "1.0"), 1396, 430, 180, 390)
    )
  },
  "social-preview": { size: [1280, 640], rule: true, html: social(1280, 640) },
  og: {
    size: [1200, 630],
    rule: true,
    html: social(1200, 630),
    file: path.join(repo, "site/assets/og.jpg")
  },
  // The site's own h1 stands beside these: no name in them.
  "hero-1600": {
    size: [1600, 900],
    html: page(
      1600,
      900,
      tv(store("home-all"), 290, 96, 1020) + phone(android("done", "1.0"), 1144, 364, 220, 476, 34)
    )
  },
  // The phone overlaps only the TV's empty bottom edge, below the row of apps.
  "hero-800": {
    size: [800, 1000],
    html: page(
      800,
      1000,
      tv(store("home-all"), 42, 50, 716, 0.86) +
        phone(android("done", "1.0"), 512, 416, 250, 544, 38)
    )
  },
  // Three steps of the Android installer, side by side with no phone around them: Developer
  // Mode, the install, Developer Mode back.
  install: {
    size: [1600, 900],
    small: true,
    html: page(
      1600,
      900,
      ["dev", "installing", "lock"]
        .map((n, i) => flat(android(n, "2.0"), 151 + i * 453, 24, 393, 852))
        .join("")
    )
  },
  updates: { ...oneTv("my-apps"), small: true },
  app: { ...oneTv("app"), small: true },
  // The site's home shows the screen itself, with no TV around it.
  home: {
    size: [1600, 900],
    small: true,
    html: page(1600, 900, `<img src="${store("home")}" style="display:block;width:100%">`)
  },
  settings: { ...oneTv("settings"), small: true },
  "first-run": { ...oneTv("first-run"), small: true },
  // Search with the video filter on.
  phone: { ...oneTv("search-video"), small: true }
};

const browser = await chromium.launch();
const written = [];
try {
  for (const [name, p] of Object.entries(pictures)) {
    const outputs = [
      [
        p.file ?? path.join(repo, "site/assets/screens", name + (p.small ? "-1600" : "") + ".jpg"),
        1
      ]
    ];
    if (p.small) outputs.push([path.join(repo, "site/assets/screens", name + "-800.jpg"), 0.5]);
    for (const [file, scale] of outputs) {
      const tab = await browser.newPage({
        viewport: { width: p.size[0], height: p.size[1] },
        deviceScaleFactor: scale
      });
      const html = path.join(tmp, name + ".html");
      writeFileSync(html, p.html);
      await tab.goto(url(html));
      await tab.evaluate(() => document.fonts.ready);
      if (p.rule) await textRule(tab, name);
      const jpg = withoutColourProfile(await tab.screenshot({ type: "jpeg", quality: 88 }));
      await tab.close();
      written.push([file, jpg]);
    }
  }
  await check(browser, written);
} finally {
  await browser.close();
}

/**
 * The brand is the subject: the tallest text the TV shows, at the size the picture draws it, is at
 * most a third of the name's. capture.mjs measured the render as the screen checker captured it.
 */
async function textRule(tab, name) {
  const { px, text } = JSON.parse(
    readFileSync(path.join(shots, "showcase-home-all_en_1920_100.png.text.json"), "utf8")
  );
  // font sizes on both sides, through the scale the layout is drawn at (og.jpg's is not 1)
  const { wordmark, screen } = await tab.evaluate(() => {
    const tv = document.getElementById("screen");
    const scale = tv.getBoundingClientRect().width / tv.offsetWidth;
    const size = Number(document.getElementById("wordmark").getAttribute("font-size"));
    return { wordmark: size * scale, screen: tv.getBoundingClientRect().width };
  });
  const shown = (px * screen) / 1920;
  console.log(
    `${name}: "${text}" ${shown.toFixed(1)} px on the TV, the name ${wordmark.toFixed(1)} px`
  );
  if (shown > wordmark / 3) throw new Error(`${name}: text on the TV is over a third of the name`);
}

/**
 * Committed pictures against fresh ones, as pixels: a JPEG encoder or a font rasteriser that
 * differs in the last bit between machines moves a few levels, a changed screen moves many. A
 * stale or missing picture is written, or with --check only told.
 */
async function check(browser, fresh) {
  const staleTo = option("--stale-to");
  const keep = (file, old, buf) => {
    if (!flag("--check")) return writeFileSync(file, buf);
    if (!staleTo) return;
    mkdirSync(staleTo, { recursive: true });
    const base = path.join(staleTo, path.basename(file, ".jpg"));
    if (old) writeFileSync(base + ".committed.jpg", old);
    writeFileSync(base + ".fresh.jpg", buf);
  };
  const tab = await browser.newPage();
  const data = (buf) => "data:image/jpeg;base64," + buf.toString("base64");
  let changed = 0;
  for (const [file, buf] of fresh) {
    const rel = path.relative(repo, file);
    if (!existsSync(file)) {
      console.error(`${rel}: missing`);
      keep(file, null, buf);
      changed += 1;
      continue;
    }
    const old = readFileSync(file);
    if (old.equals(buf)) continue;
    const diff = await tab.evaluate(
      async ([a, b]) => {
        const load = (src) =>
          new Promise((ok, no) =>
            Object.assign(new Image(), { onload: (e) => ok(e.target), onerror: no, src })
          );
        const pixels = (img) => {
          const c = Object.assign(document.createElement("canvas"), {
            width: img.width,
            height: img.height
          });
          c.getContext("2d").drawImage(img, 0, 0);
          return c.getContext("2d").getImageData(0, 0, img.width, img.height).data;
        };
        const [x, y] = await Promise.all([load(a), load(b)]);
        if (x.width !== y.width || x.height !== y.height) return 255;
        const p = pixels(x);
        const q = pixels(y);
        // the worst 8x8 block: its mean difference, the largest of the three channels per pixel
        let worst = 0;
        for (let by = 0; by + 8 <= x.height; by += 8)
          for (let bx = 0; bx + 8 <= x.width; bx += 8) {
            let sum = 0;
            for (let j = 0; j < 8; j += 1)
              for (let k = 0, i = ((by + j) * x.width + bx) * 4; k < 8; k += 1, i += 4)
                sum += Math.max(
                  Math.abs(p[i] - q[i]),
                  Math.abs(p[i + 1] - q[i + 1]),
                  Math.abs(p[i + 2] - q[i + 2])
                );
            worst = Math.max(worst, sum / 64);
          }
        return worst;
      },
      [data(old), data(buf)]
    );
    // measured: two runs on one machine differ by at most 22 levels (text and pictures a fraction of
    // a pixel apart); one app renamed Moonlight to Moonlite moves a block 36 to 117
    const stale = diff > 32;
    console.log(`${rel}: worst block ${diff.toFixed(1)} levels${stale ? ": stale" : ""}`);
    if (stale) {
      keep(file, old, buf);
      changed += 1;
    }
  }
  if (changed > 0 && flag("--check")) {
    console.error("pictures are stale: run node docs/screens/pictures.mjs and commit the result");
    process.exitCode = 2;
  }
}

/** Each app's icon, downloaded once and checked against the sha256 its entry pins. */
async function fetchIcons(entries) {
  const dir = path.join(repo, "node_modules/.cache/tizenshelf/icons");
  mkdirSync(dir, { recursive: true });
  for (const { id, icon } of entries) {
    const file = path.join(dir, icon.sha256);
    if (existsSync(file)) continue;
    const res = await fetch(icon.url);
    const buf = Buffer.from(await res.arrayBuffer());
    if (createHash("sha256").update(buf).digest("hex") !== icon.sha256)
      throw new Error(`${id}: icon does not match its sha256 (${icon.url})`);
    writeFileSync(file, buf);
  }
  return dir;
}

/** The showcase states, rendered by the screen checker; returns the folder of PNGs. */
function render(iconDir) {
  const out = path.join(tmp, "shots");
  // (the checker's report is kept quiet, but a failed check prints what failed)
  try {
    execFileSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(path.join(here, "capture.mjs")).href,
        path.join(repo, "packages/store/scripts/verify-screens.mjs"),
        out,
        ...[
          "--fixtures",
          here,
          "--icons",
          iconDir,
          "--lang",
          "en",
          "--size",
          "1920",
          "--scale",
          "100"
        ],
        ...["--shots", "all", "--no-perf", "--cache", path.join(tmp, "verdicts.json")]
      ],
      { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, TV_HARNESS: harness } }
    );
  } catch (error) {
    const failed = String(error.stdout)
      .split("\n")
      .filter((l) => /^(FAIL| {5})/.test(l));
    throw new Error("the screen checker failed:\n" + failed.join("\n"));
  }
  const missing = showcase.states.filter(
    (s) => !readdirSync(out).includes(`showcase-${s.name}_en_1920_100.png`)
  );
  if (missing.length) throw new Error("not rendered: " + missing.map((s) => s.name).join(", "));
  return out;
}

/** The catalog's entries as the store gets them: signed, from the published mirrors. */
async function refreshCatalog() {
  const core = require("@tizenshelf/core");
  const trust = {
    sigstore: require("../../packages/store/src/service/trusted-root.json"),
    signers: core.CATALOG_SIGNERS
  };
  const mirrors = [
    "https://tizenshelf.github.io/tizenshelf-catalog/",
    "https://cdn.jsdelivr.net/gh/tizenshelf/tizenshelf-catalog@gh-pages/"
  ];
  const get = async (u, max) => {
    const res = await fetch(u);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > max ? null : buf;
  };
  const state = { timestampVersion: 0, targetsVersion: 0 };
  const catalog = await core.refreshCatalog({ mirrors, fetch: get, trust, state, now: new Date() });
  const names = Object.keys(catalog.targets).filter(
    (n) => /^[a-z0-9-]+\.json$/.test(n) && n !== "revocations.json" && n !== "community.json"
  );
  const entries = [];
  for (const name of names.sort()) {
    const buf = await core.fetchTarget({ mirrors, fetch: get, catalog, path: name });
    entries.push(core.validateEntry(JSON.parse(buf.toString("utf8"))));
  }
  const fx = JSON.parse(readFileSync(fixture, "utf8"));
  // keep the order the screens were composed with; new apps go last
  const at = (e) => fx.state.catalog.entries.findIndex((o) => o.id === e.id) >>> 0;
  fx.state.catalog.entries = entries.sort((a, b) => at(a) - at(b));
  writeFileSync(fixture, JSON.stringify(fx, null, 2) + "\n");
  execFileSync(process.execPath, [
    require.resolve("prettier/bin/prettier.cjs"),
    "--write",
    fixture
  ]);
}
