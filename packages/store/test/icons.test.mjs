import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createIconCache } = require("../build/service/icons.js");

function png(side, salt = 0) {
  const data = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.write("IHDR", 12, "ascii");
  data.writeUInt32BE(side, 16);
  data.writeUInt32BE(side, 20);
  data[39] = salt;
  return data;
}
const sha = (data) => createHash("sha256").update(data).digest("hex");
const withIcon = (id, url, data) => ({
  id,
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
  const cache = createIconCache({ dir, fetch });
  const a = withIcon("app-a", "https://e.invalid/a.png", good);
  const b = withIcon("app-b", "https://e.invalid/b.png", other);
  // Pins bytes the address does not serve: refused, and asked for again at the next sync.
  const forged = withIcon("app-c", "https://e.invalid/a.png", png(300, 3));
  const none = { id: "app-d" };
  assert.equal(await cache.sync([a, b, forged, none]), true);
  assert.deepEqual(cache.kept([a, b, forged, none]), { "app-a": sha(good), "app-b": sha(other) });
  assert.deepEqual(asked, [
    ["https://e.invalid/a.png", good.length + 1],
    ["https://e.invalid/b.png", other.length + 1],
    ["https://e.invalid/a.png", good.length + 1]
  ]);
  assert.ok(cache.read(sha(good)).equals(good));
  assert.equal(cache.read("../" + sha(good)), null);
  // Nothing new: nothing is downloaded again, and a fresh cache finds the kept files.
  assert.equal(await cache.sync([a, b]), false);
  assert.equal(asked.length, 3);
  assert.ok(createIconCache({ dir, fetch }).read(sha(other)).equals(other));
  // b left the catalog: its file goes.
  await cache.sync([a]);
  assert.equal(cache.read(sha(other)), null);
  assert.deepEqual(readdirSync(dir), [sha(good)]);
});

test("an install gets the kept icon, or downloads it now; a bad one is no icon", async () => {
  const dir = path.join(tempDir("os-icons-"), "icons");
  const good = png(128);
  const cache = createIconCache({ dir, fetch: async () => good });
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
  const cache = createIconCache({ dir, fetch: async (url) => served[url] ?? null });
  const pin = (url, data) => ({ url, sha256: sha(data), size: data.length });
  const entry = {
    id: "app-s",
    screenshots: [
      pin("https://e.invalid/3.png", lost),
      pin("https://e.invalid/1.png", wide),
      pin("https://e.invalid/2.png", tiny)
    ]
  };
  assert.equal(await cache.sync([entry]), true);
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
  const cache = createIconCache({ dir, fetch: async (url) => served[url] ?? null });
  const pin = (url, data) => ({ url, sha256: sha(data), size: data.length });
  const good = {
    id: "a",
    art: { hero: pin("https://e.invalid/h.jpg", hero), card: pin("https://e.invalid/c.jpg", card) }
  };
  const bad = { id: "b", art: { hero: pin("https://e.invalid/w.png", wrong) } };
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
  const cache = createIconCache({ dir, fetch });
  const a = withIcon("app-a", "https://e.invalid/s.png", shared);
  const b = withIcon("app-b", "https://e.invalid/s.png", shared);
  assert.equal(await cache.sync([a, b]), true);
  assert.deepEqual(asked, ["https://e.invalid/s.png"]);
  assert.ok((await cache.iconOf(a)).equals(shared));
  assert.equal(asked.length, 1, "the kept icon was not fetched again");
  // Someone removed the file: it reads as missing, and dropping it later does not fail.
  rmSync(path.join(dir, sha(shared)));
  assert.equal(cache.read(sha(shared)), null);
  assert.equal(await cache.sync([]), false);
  assert.deepEqual(readdirSync(dir), []);
});

test("a cache whose folder cannot be made keeps nothing, and does not stop the store", async () => {
  // A file where the folder goes (or a full disk): readdir threw, and the store never started.
  const dir = path.join(tempDir("os-icons-"), "icons");
  writeFileSync(dir, "not a folder");
  const data = png(512, 3);
  const cache = createIconCache({ dir, fetch: async () => data });
  const entry = withIcon("app-a", "https://e.invalid/a.png", data);
  assert.equal(await cache.sync([entry]), false);
  assert.deepEqual(cache.kept([entry]), {});
});
