import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createIconCache, letterOf } = require("../build/service/icons.js");

function png(side, salt = 0) {
  const data = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.write("IHDR", 12, "ascii");
  data.writeUInt32BE(side, 16);
  data.writeUInt32BE(side, 20);
  data[39] = salt;
  return data;
}
const nowait = async () => undefined;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const withIcon = (id, url, data) => ({
  id,
  name: id,
  icon: { url, sha256: sha(data), size: data.length }
});

test("icons are downloaded once, checked against their pin, and forgotten with their entry", async () => {
  const dir = path.join(tempDir("os-icons-"), "icons");
  const good = png(256, 1);
  const other = png(512, 2);
  const served = { "https://e.invalid/a.png": good, "https://e.invalid/b.png": other };
  const asked = [];
  const fetch = async (url, max) => {
    asked.push([url, max]);
    return served[url] ?? null;
  };
  const cache = createIconCache({ dir, fetch, wait: nowait });
  const a = withIcon("app-a", "https://e.invalid/a.png", good);
  const b = withIcon("app-b", "https://e.invalid/b.png", other);
  // Pins bytes the address does not serve: refused, and asked for again at the next sync.
  const forged = withIcon("app-c", "https://e.invalid/a.png", png(300, 3));
  const none = { id: "app-d", name: "D" };
  await cache.sync([a, b, forged, none]);
  // (the forged one given up: "", the letter tile)
  assert.deepEqual(cache.kept([a, b, forged, none]), {
    "app-a": sha(good),
    "app-b": sha(other),
    "app-c": ""
  });
  assert.deepEqual(asked.slice(0, 3), [
    ["https://e.invalid/a.png", good.length + 1],
    ["https://e.invalid/b.png", other.length + 1],
    ["https://e.invalid/a.png", good.length + 1]
  ]);
  // the forged one tried three times more, then given up
  assert.equal(asked.length, 6);
  assert.ok(cache.read(sha(good)).equals(good));
  assert.equal(cache.read("../" + sha(good)), null);
  // Nothing new: nothing is downloaded again, and a fresh cache finds the kept files.
  await cache.sync([a, b]);
  assert.equal(asked.length, 6);
  assert.ok(createIconCache({ dir, fetch, wait: nowait }).read(sha(other)).equals(other));
  // b left the catalog: its file goes.
  await cache.sync([a]);
  assert.equal(cache.read(sha(other)), null);
  assert.deepEqual(readdirSync(dir), [sha(good)]);
});

test("an install gets the kept icon, or downloads it now; a bad one is no icon", async () => {
  const dir = path.join(tempDir("os-icons-"), "icons");
  const good = png(128);
  const cache = createIconCache({ dir, wait: nowait, fetch: async () => good });
  const entry = withIcon("app-a", "https://e.invalid/a.png", good);
  assert.ok((await cache.iconOf(entry)).equals(good));
  assert.ok(existsSync(path.join(dir, sha(good))));
  assert.equal(await cache.iconOf({ id: "app-b" }), null);
  const failing = createIconCache({ dir: dir + "2", fetch: async () => png(32) });
  assert.equal(await failing.iconOf(withIcon("app-c", "https://e.invalid/c.png", png(32))), null);
  assert.deepEqual(readdirSync(dir + "2"), []);
});

test("screenshots are kept like icons, in the entry's order, checked as screenshots", async () => {
  const dir = path.join(tempDir("os-shots-"), "icons");
  const wide = png(1280, 3);
  const tiny = png(64, 4); // fine for an icon, too small for a screenshot
  const lost = png(1280, 5);
  const served = { "https://e.invalid/1.png": wide, "https://e.invalid/2.png": tiny };
  const cache = createIconCache({ dir, wait: nowait, fetch: async (url) => served[url] ?? null });
  const pin = (url, data) => ({ url, sha256: sha(data), size: data.length });
  const entry = {
    id: "app-s",
    name: "S",
    screenshots: [
      pin("https://e.invalid/3.png", lost),
      pin("https://e.invalid/1.png", wide),
      pin("https://e.invalid/2.png", tiny)
    ]
  };
  await cache.sync([entry]);
  assert.deepEqual(cache.screenshots([entry]), { "app-s": [sha(wide)] });
  assert.deepEqual(cache.read(sha(wide)), wide);
  assert.equal(cache.read(sha(tiny)), null);
  await cache.sync([]);
  assert.deepEqual(cache.screenshots([entry]), {});
  assert.deepEqual(readdirSync(dir), []);
});

function jpeg(width, height) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.from([
    0xff, 0xc2, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0
  ]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

test("prepared art is kept when it is the exact JPEG its kind asks for", async () => {
  const dir = path.join(tempDir("os-art-"), "icons");
  const hero = jpeg(1920, 1080);
  const card = jpeg(840, 472);
  const wrong = png(1920, 6); // a picture, but not the prepared kind: refused
  const served = {
    "https://e.invalid/h.jpg": hero,
    "https://e.invalid/c.jpg": card,
    "https://e.invalid/w.png": wrong
  };
  const cache = createIconCache({ dir, wait: nowait, fetch: async (url) => served[url] ?? null });
  const pin = (url, data) => ({ url, sha256: sha(data), size: data.length });
  const good = {
    id: "a",
    name: "A",
    art: { hero: pin("https://e.invalid/h.jpg", hero), card: pin("https://e.invalid/c.jpg", card) }
  };
  const bad = { id: "b", name: "B", art: { hero: pin("https://e.invalid/w.png", wrong) } };
  await cache.sync([good, bad]);
  assert.ok(cache.read(sha(hero)).equals(hero));
  assert.ok(cache.read(sha(card)).equals(card));
  assert.equal(cache.read(sha(wrong)), null);
});

test("an icon two apps share is fetched once, a kept one is served without a fetch, and files removed behind the cache's back are handled", async () => {
  const dir = path.join(tempDir("os-icons-"), "icons");
  const shared = png(256, 4);
  const asked = [];
  const fetch = async (url) => (asked.push(url), shared);
  const cache = createIconCache({ dir, fetch, wait: nowait });
  const a = withIcon("app-a", "https://e.invalid/s.png", shared);
  const b = withIcon("app-b", "https://e.invalid/s.png", shared);
  await cache.sync([a, b]);
  assert.deepEqual(asked, ["https://e.invalid/s.png"]);
  assert.ok((await cache.iconOf(a)).equals(shared));
  assert.equal(asked.length, 1, "the kept icon was not fetched again");
  // Someone removed the file: it reads as missing, and dropping it later does not fail.
  rmSync(path.join(dir, sha(shared)));
  assert.equal(cache.read(sha(shared)), null);
  await cache.sync([]);
  assert.deepEqual(readdirSync(dir), []);
});

test("a cache whose folder cannot be made keeps nothing, and does not stop the store", async () => {
  // A file where the folder goes (or a full disk): readdir threw, and the store never started.
  const dir = path.join(tempDir("os-icons-"), "icons");
  writeFileSync(dir, "not a folder");
  const data = png(512, 3);
  const cache = createIconCache({ dir, wait: nowait, fetch: async () => data });
  const entry = withIcon("app-a", "https://e.invalid/a.png", data);
  await cache.sync([entry]);
  assert.deepEqual(cache.kept([entry]), { "app-a": "" }, "given up: the letter tile");
});

test("icons come first, three at a time, each told as kept; one that does not arrive is tried again after a wait", async () => {
  const dir = path.join(tempDir("os-icons-"), "icons");
  const pics = {};
  const entries = [];
  for (let i = 0; i < 5; i += 1) {
    const data = png(512, 10 + i);
    pics["https://e.invalid/i" + i + ".png"] = data;
    entries.push(withIcon("app-" + i, "https://e.invalid/i" + i + ".png", data));
  }
  const shot = png(1280, 20);
  entries[0].screenshots = [
    { url: "https://e.invalid/s.png", sha256: sha(shot), size: shot.length }
  ];
  pics["https://e.invalid/s.png"] = shot;
  // i3 answers only at its third try; i4 never
  const tries = {};
  let open = 0;
  let most = 0;
  const order = [];
  const fetch = async (url) => {
    open += 1;
    most = Math.max(most, open);
    order.push(url);
    tries[url] = (tries[url] ?? 0) + 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    open -= 1;
    if (url.endsWith("i4.png")) return null;
    if (url.endsWith("i3.png") && tries[url] < 3) throw new Error("slow host");
    return pics[url];
  };
  const waits = [];
  const wait = async (ms) => {
    waits.push(ms);
  };
  const cache = createIconCache({ dir, fetch, wait });
  let told = 0;
  await cache.sync(entries, () => {
    told += 1;
  });
  assert.ok(most <= 3, "at most three at once: " + most);
  assert.ok(order.indexOf("https://e.invalid/s.png") > 4, "the icons before the screenshot");
  assert.equal(tries["https://e.invalid/i3.png"], 3);
  assert.equal(tries["https://e.invalid/i4.png"], 4, "a first try and three more");
  assert.deepEqual(
    waits.sort((a, b) => a - b),
    [2000, 2000, 8000, 8000, 30000]
  );
  assert.equal(told, 5, "four icons and the screenshot, each told");
  const kept = cache.kept(entries);
  assert.deepEqual(Object.keys(kept).sort(), ["app-0", "app-1", "app-2", "app-3", "app-4"]);
  assert.equal(kept["app-4"], "", "given up");
  // a later sync tries it again, and it is no longer lost once kept
  pics["https://e.invalid/i4.png"] = png(512, 14);
  entries[4] = withIcon("app-4", "https://e.invalid/i4.png", pics["https://e.invalid/i4.png"]);
  const again = createIconCache({ dir, fetch: async (url) => pics[url], wait });
  await again.sync(entries);
  assert.equal(again.kept(entries)["app-4"], sha(pics["https://e.invalid/i4.png"]));
});

test("the page's drawings of a kept picture are kept beside it and go with it", async () => {
  const dir = path.join(tempDir("os-made-"), "icons");
  const good = png(256, 4);
  const fetch = async () => good;
  const cache = createIconCache({ dir, fetch, wait: nowait });
  const a = withIcon("app-a", "https://e.invalid/a.png", good);
  await cache.sync([a]);
  const h = sha(good);
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const card = h + ".card1-logo.png";
  assert.equal(cache.keepMade(card, pngBytes), true);
  assert.ok(cache.read(card).equals(pngBytes));
  assert.equal(cache.keepMade(h + ".hero1l.jpg", jpgBytes), true);
  // the sized copies: an icon lossless, a screenshot as a JPEG
  assert.equal(cache.keepMade(h + ".icon1.png", pngBytes), true);
  assert.equal(cache.keepMade(h + ".shot1.jpg", jpgBytes), true);
  assert.equal(cache.keepMade(h + ".lift1.jpg", jpgBytes), true);
  // the bytes are what the name says
  assert.equal(cache.keepMade(h + ".lit1.png", jpgBytes), false);
  assert.equal(cache.keepMade(h + ".soft1.jpg", pngBytes), false);
  assert.equal(cache.keepMade(h + ".lit1.png", Buffer.alloc(0)), false);
  // one strict name: a kind from the list, in its own format, of a picture the store keeps
  for (const name of [
    "f".repeat(64) + ".card1-logo.png",
    h + ".card1-blurry.png",
    h + ".card1-logo.jpg",
    h + ".veil1.png",
    h + ".hero1l.png",
    h + ".icon1.jpg",
    h + ".shot1.png",
    h + ".shot1l.jpg",
    h + ".icon.png",
    h + ".lit1.png.png",
    h + ".lit1.gif",
    h.slice(1) + ".lit1.png",
    h.toUpperCase() + ".lit1.png",
    h + "/../x.png",
    "../" + h + ".lit1.png",
    h + ".lit1.png/",
    h + ".lit1.png\0"
  ])
    assert.equal(cache.keepMade(name, pngBytes), false, name);
  // a size cap per drawing
  assert.equal(
    cache.keepMade(h + ".lit1.png", Buffer.concat([pngBytes, Buffer.alloc(512 * 1024)])),
    false
  );
  assert.equal(cache.read("../" + card), null);
  // nothing is written outside made/, nor anything the store refused
  assert.deepEqual(readdirSync(dir).sort(), [h, "made"]);
  assert.deepEqual(readdirSync(path.join(dir, "made")).sort(), [
    card,
    h + ".hero1l.jpg",
    h + ".icon1.png",
    h + ".lift1.jpg",
    h + ".shot1.jpg"
  ]);
  // a later start finds them; once the picture goes, its drawings go too
  const again = createIconCache({ dir, fetch, wait: nowait });
  await again.sync([a]);
  assert.deepEqual(again.made().sort(), [
    card,
    h + ".hero1l.jpg",
    h + ".icon1.png",
    h + ".lift1.jpg",
    h + ".shot1.jpg"
  ]);
  await again.sync([]);
  assert.deepEqual(again.made(), []);
  assert.deepEqual(readdirSync(path.join(dir, "made")), []);
});

test("all the drawings together stay under a cap", async () => {
  const dir = path.join(tempDir("os-made-"), "icons");
  const pics = [];
  for (let i = 0; i < 140; i += 1) pics.push(png(64, i));
  const byUrl = Object.fromEntries(pics.map((p, i) => ["https://e.invalid/" + i, p]));
  const cache = createIconCache({ dir, fetch: async (url) => byUrl[url], wait: nowait });
  await cache.sync(pics.map((p, i) => withIcon("app-" + i, "https://e.invalid/" + i, p)));
  const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(500 * 1024)]);
  let kept = 0;
  for (const p of pics) if (cache.keepMade(sha(p) + ".veil1l.png", big)) kept += 1;
  // 64 MB of 500 KB drawings
  assert.equal(kept, Math.floor((64 * 1024) / (500 + 0.004)));
  // a drawing kept again in its own place still fits
  assert.equal(cache.keepMade(sha(pics[0]) + ".veil1l.png", big), true);
});

test("a sync while another runs downloads nothing that one already asked for", async () => {
  const dir = path.join(tempDir("os-icons-"), "icons");
  const pics = [1, 2, 3, 4, 5].map((salt) => png(256, salt));
  const entries = pics.map((p, i) => withIcon("app-" + i, "https://e.invalid/" + i, p));
  const asked = [];
  let down = true;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const fetch = async (url) => {
    asked.push(url);
    await new Promise((resolve) => setTimeout(resolve, 5));
    // the first picture fails once, and its next try waits
    if (url.endsWith("/0") && down) return null;
    return pics[Number(url.split("/").pop())];
  };
  const cache = createIconCache({ dir, fetch, wait: () => held });
  const first = cache.sync(entries.slice(0, 4));
  // started at once: three on their way, the fourth in line; the second sync brings a fifth
  const later = [cache.sync(entries), cache.sync(entries)];
  await new Promise((resolve) => setTimeout(resolve, 50));
  down = false;
  release();
  await Promise.all([first, ...later]);
  assert.deepEqual(asked.map((url) => url.split("/").pop()).sort(), ["0", "0", "1", "2", "3", "4"]);
  assert.equal(Object.keys(cache.kept(entries)).length, 5);
  // a picture given up is asked for again by a later sync
  down = true;
  const lost = createIconCache({ dir: dir + "-2", fetch, wait: nowait });
  await lost.sync([entries[0]]);
  assert.equal(lost.kept([entries[0]])["app-0"], "");
  down = false;
  await lost.sync([entries[0]]);
  assert.equal(lost.kept([entries[0]])["app-0"], sha(pics[0]));
});

test("an app without an icon: its letter tile's drawings are kept by the page's name and go with it", async () => {
  const { sha256Hex } = await import("../build/page/hmac.js");
  const dir = path.join(tempDir("os-letter-"), "icons");
  const cache = createIconCache({ dir, fetch: async () => null, wait: nowait });
  const app = { id: "app-l", name: "\u00e9t\u00e9" };
  // (the page names the tile from the app's id and first letter: kit.tsx letterHash)
  const name = letterOf(app);
  assert.equal(name, sha256Hex("app-l\n" + String("\u00c9".charCodeAt(0))));
  const card = name + ".card2-square.png";
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  assert.equal(cache.keepMade(card, pngBytes), false, "before the app is listed");
  await cache.sync([app]);
  assert.equal(cache.keepMade(card, pngBytes), true);
  assert.equal(cache.keepMade(name + ".tile1.png", pngBytes), true, "Search's large icon");
  const again = createIconCache({ dir, fetch: async () => null, wait: nowait });
  await again.sync([app]);
  assert.deepEqual(again.made().sort(), [card, name + ".tile1.png"]);
  assert.ok(again.tileOf(app).equals(pngBytes));
  assert.equal(again.tileOf({ id: "app-m", name: "M" }), null);
  await again.sync([{ ...app, name: "Summer" }]);
  assert.deepEqual(again.made(), []);
  // an app that is only tried: two letters, on the colours of its own id (art.tsx keepLetters)
  const tried = { id: "try_7", name: "TV Arcade", trial: { id: "tv-arcade" } };
  await again.sync([tried]);
  assert.equal(again.keepMade(sha256Hex("tv-arcade\nTA") + ".tile1.png", pngBytes), true);
  assert.ok(again.tileOf(tried).equals(pngBytes));
});
