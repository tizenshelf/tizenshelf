// SPDX-License-Identifier: GPL-3.0-only
// The screen checker's overlap rule and its reading of the focused card (scripts/verify-layout.mjs),
// on a real layout: they run in a page, so the test needs a browser and skips without one (as the
// emulator's tests do).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { focusRing, measure } from "../scripts/verify-layout.mjs";

// (Playwright ends the process on a Node below 20, so it is never loaded there)
const emulator =
  Number(process.versions.node.split(".")[0]) >= 20
    ? await import("../../tizen-emulator/dist/index.js").catch(() => null)
    : null;
const executablePath = emulator?.findChromium() ?? null;
const skip = executablePath
  ? false
  : "no Chromium installed (npx playwright-core install chromium) or Node below 20";

const CFG = {
  grid: { left: 96, col: 122, gutter: 24 },
  safe: { top: 54, bottom: 1026, left: 96, right: 1824 },
  whole: true
};

let browser;
let page;
before(async () => {
  if (skip) return;
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath });
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
});
after(() => browser?.close());

/** The overlaps reported for two rows: the first from 100 to 330, the second from `top`. */
async function overlaps(top, heading) {
  await page.setContent(
    "<!doctype html><style>*{margin:0}body{font:30px/40px sans-serif;color:#fff;background:#000}" +
      ".os-frame{position:relative;width:1920px;height:1080px}" +
      ".row{position:absolute;left:96px;width:800px}" +
      ".card{width:200px;height:100px;background:#246}</style>" +
      '<div class="os-frame"><div class="screen"><div class="row a" style="top:100px">' +
      '<div class="card"></div><p style="margin-top:50px">Name</p><p>Category</p></div>' +
      '<div class="row b" style="top:' +
      String(top) +
      'px"><h4 style="height:60px;' +
      heading +
      '">All apps</h4><div class="card"></div><p>Other</p></div></div></div>'
  );
  return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).overlap;
}

test("a row's hidden heading does not cover the words above it", { skip }, async () => {
  // the first row's words end at 330; the second row's box starts at 320, its cards at 380
  assert.deepEqual(await overlaps(320, "visibility:hidden"), []);
});

test("a row's shown heading over the words above it is an overlap", { skip }, async () => {
  const found = await overlaps(320, "");
  assert.equal(found.length, 1, found.join("; "));
  assert.match(found[0], /div\.row\.a .* covers div\.row\.b/);
});

test("a hidden heading does not excuse cards over the words above", { skip }, async () => {
  // the second row's cards start at 310, 20 px into the first row's last line
  const found = await overlaps(250, "visibility:hidden");
  assert.equal(found.length, 1, found.join("; "));
});

test("rows that stand apart do not overlap", { skip }, async () => {
  assert.deepEqual(await overlaps(340, ""), []);
});

test("a white box is a slab, a thin white line is none", { skip }, async () => {
  const slabs = async (height) => {
    await page.setContent(
      "<!doctype html><style>*{margin:0}body{background:#000}.os-frame{width:1920px;height:1080px}" +
        '</style><div class="os-frame"><div class="screen"><div class="line" style="width:800px;' +
        `background:#fff;height:${height}px"></div></div></div>`
    );
    return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).white.length;
  };
  assert.equal(await slabs(60), 1);
  assert.equal(await slabs(4), 0);
});

test("a white box of 400 px is no slab in a scaled frame, one of 402 px is", { skip }, async () => {
  const slabs = async (width) => {
    await page.setContent(
      '<!doctype html><html dir="rtl"><style>*{margin:0}body{background:#000}' +
        ".os-frame{position:absolute;left:0;top:0;width:1920px;height:1080px;" +
        "transform-origin:0 0;transform:scale(.6666666667)}" +
        ".box{position:absolute;left:96px;top:156px;height:400px;background:#fff}</style>" +
        `<div class="os-frame"><div class="box" style="width:${width}px"></div></div>`
    );
    return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).white;
  };
  assert.deepEqual(await slabs(400), []);
  assert.equal((await slabs(402)).length, 1);
});

/** The focused card as the checker reads it, in a frame drawn at `scale`. */
async function ring(scale) {
  await page.setContent(
    "<!doctype html><style>*{margin:0}body{font:26px/32px sans-serif;background:#000}" +
      ".os-frame{position:absolute;left:0;top:0;width:1920px;height:1080px;" +
      "transform-origin:0 0;transform:scale(" +
      String(scale) +
      ")}.art{width:248px;height:248px;background:#246;transform:scale(1.12)}" +
      ".lab{margin-top:34px}.lab span{display:block}</style>" +
      '<div class="os-frame"><div class="f" id="f-card" style="margin:200px">' +
      '<div class="art"></div><div class="lab"><span>Name</span></div></div></div>'
  );
  return page.evaluate(`(${focusRing.toString()})()`);
}

test("the focused card's lift and room are read in the frame's own pixels", { skip }, async () => {
  // lifted by 1.12, the card grows 14.88 px down and its ring ends 8.96 px lower: 34 px less both
  for (const scale of [1, 2 / 3]) {
    const box = await ring(scale);
    assert.equal(box.id, "f-card");
    assert.ok(Math.abs(box.grow - 1.12) < 0.005, "grow " + String(box.grow));
    assert.ok(Math.abs(box.gap - 10.16) < 0.1, "gap " + String(box.gap));
  }
});

test("a heading less than 8 px over the ring of the card under it is found", { skip }, async () => {
  const headings = async (foot, left = 0) => {
    await page.setContent(
      "<!doctype html><style>*{margin:0}body{color:#fff;background:#000}" +
        ".os-frame{position:relative;width:1920px;height:1080px;padding:200px}" +
        `h4{font:32px/36px sans-serif;margin:0 0 ${foot}px ${left}px}` +
        ".art{width:248px;height:248px;background:#246;transform:scale(1.12)}</style>" +
        '<div class="os-frame"><div class="hm-row"><h4>Geprüft</h4>' +
        '<div class="f"><div class="art"></div></div></div></div>'
    );
    return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).heading;
  };
  assert.match((await headings(24)).join(), /"Geprüft" -?[\d.]+ px over the ring/);
  assert.deepEqual(await headings(40), []);
  // beside the card, not over it
  assert.deepEqual(await headings(24, 600), []);
});

test("a focused row's icon ring is measured against the row's plate", { skip }, async () => {
  // a 96 px icon lifted by 1.12 from its start edge in a 124 px row with 14 px of padding: the
  // ring (8.96 px out) ends 0.72 px past the plate's top and 5 px inside its start
  await page.setContent(
    "<!doctype html><style>*{margin:0}body{background:#000}" +
      ".os-frame{position:relative;width:1920px;height:1080px}" +
      ".f{display:flex;align-items:center;height:124px;width:800px;padding:0 14px;margin:200px;" +
      "background:rgba(255,255,255,.12)}.os-appicon{width:96px;height:96px;background:#246;" +
      "transform-origin:0 50%;transform:scale(1.12)}</style>" +
      '<div class="os-frame"><div class="f" id="f-row"><div class="os-appicon"></div></div></div>'
  );
  const box = await page.evaluate(`(${focusRing.toString()})()`);
  assert.equal(box.id, "f-row");
  assert.ok(Math.abs(box.room + 0.72) < 0.05, "room " + String(box.room));
});

test("the words of a job that come near their progress line are found", { skip }, async () => {
  const near = async (height) => {
    await page.setContent(
      "<!doctype html><style>*{margin:0}body{font:32px/40px sans-serif;color:#fff;background:#000}" +
        ".os-frame{position:relative;width:1920px;height:1080px;padding:200px}" +
        `.ap-line{width:440px}.w{height:${height}px}.job-b{height:4px;background:#fff}</style>` +
        '<div class="os-frame"><div class="ap-line"><div class="w"><span>Downloading</span></div>' +
        '<div class="job-b"></div></div></div>'
    );
    return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).line;
  };
  assert.match((await near(34)).join(), /"Downloading" -?[\d.]+ px over the line/);
  assert.deepEqual(await near(50), []);
});

/** What the check says about one line of text in a tile's place, by the check's name. */
async function lineIn(css, text) {
  await page.setContent(
    "<!doctype html><style>*{margin:0}body{font:40px/44px sans-serif;color:#fff;background:#000}" +
      ".os-frame{position:relative;width:1920px;height:1080px}.hm-card{padding:200px}" +
      ".os-mq{display:block;width:248px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;" +
      css +
      '}</style><div class="os-frame"><div class="hm-card"><div class="cat">' +
      `<span class="os-mq"><span>${text}</span></span></div></div></div>`
  );
  return page.evaluate(`(${measure.toString()})(${JSON.stringify({ ...CFG, tile: true })})`);
}

test(
  "letters cut at the top of their box are found, and those with room are not",
  { skip },
  async () => {
    const cut = await lineIn("line-height:20px", "Ấ");
    assert.equal(cut.ink.length, 1);
    assert.match(cut.ink[0], /cut by [\d.]+ px at the top of span\.os-mq/);
    assert.deepEqual((await lineIn("line-height:20px;padding:20px 0", "Ấ")).ink, []);
  }
);

test("a line under a tile that does not fit is found", { skip }, async () => {
  const long = await lineIn("", "Aggiornamento disponibile");
  assert.match(long.tile.join(), /Aggiornamento disponibile" \d+ px in 248/);
  assert.deepEqual((await lineIn("", "Installata")).tile, []);
});

test(
  "the line of the chosen item shows only while the focus is not in its row",
  { skip },
  async () => {
    const states = async (focused) => {
      await page.setContent(
        "<!doctype html><style>body{margin:0;color:#aaa;background:#000}.os-frame{position:relative;width:1920px;height:1080px}" +
          ".row{position:absolute;left:200px;top:200px;display:flex}.pl-f{position:absolute}.i{position:relative;padding:20px}" +
          ".on{color:#fff}.on:after{content:'';position:absolute;left:20px;bottom:0;width:24px;height:3px;background:#fff}</style>" +
          '<div class="os-frame"><div class="row"><div id="f-a" class="i' +
          focused +
          '">Search</div><div id="f-b" class="i on" data-open="1">New</div><div class="pl-f"></div></div></div>'
      );
      return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).states;
    };
    assert.deepEqual(await states(""), []);
    const found = await states(" f");
    assert.equal(found.length, 1, found.join("; "));
    assert.match(found[0], /its line/);
  }
);

test(
  "letters of the dark copy may be cut at the plate's edge, not inside it",
  { skip },
  async () => {
    const ink = async (top) => {
      await page.setContent(
        "<!doctype html><style>*{margin:0}body{font:40px/20px sans-serif;color:#000;background:#fff}" +
          ".os-frame{position:relative;width:1920px;height:1080px}.row{position:absolute;left:200px;top:200px;width:300px;height:48px}" +
          ".pl-f i{position:absolute;top:0;left:0;width:48px;height:48px}" +
          `.pl-w{position:absolute;top:${top}px;left:0;right:0;bottom:0;overflow:hidden}</style>` +
          '<div class="os-frame"><div class="row"><div class="pl-f"><i></i></div>' +
          '<div class="pl-w"><div><div><span>Ấ</span></div></div></div></div></div>'
      );
      return (await page.evaluate(`(${measure.toString()})(${JSON.stringify(CFG)})`)).ink;
    };
    assert.deepEqual(await ink(0), []);
    assert.match((await ink(6)).join(), /cut by [\d.]+ px at the top of div/);
  }
);
