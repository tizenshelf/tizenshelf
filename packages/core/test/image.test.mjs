import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { checkImage, imageInfo, imageType } = require("../dist/index.js");

function png(width, height) {
  const data = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write("IHDR", 12, "ascii");
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

function jpeg(width, height) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.from([
    0xff, 0xc2, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0
  ]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

const pin = (data) => ({
  url: "https://example.invalid/i",
  sha256: createHash("sha256").update(data).digest("hex"),
  size: data.length
});

test("the format and size of a PNG and a JPEG are read", () => {
  assert.deepEqual(imageInfo(png(512, 423)), { format: "png", width: 512, height: 423 });
  assert.deepEqual(imageInfo(jpeg(1920, 1080)), { format: "jpeg", width: 1920, height: 1080 });
  assert.equal(imageType(png(1, 1)), "image/png");
  assert.equal(imageType(jpeg(1, 1)), "image/jpeg");
  for (const other of [Buffer.from("<svg/>"), Buffer.from("GIF89a"), Buffer.alloc(0)]) {
    assert.throws(() => imageInfo(other), { code: "IMAGE_INVALID" });
  }
  assert.throws(() => imageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0, 0, 0, 0, 0, 0])), {
    code: "IMAGE_INVALID"
  });
});

test("a picture is checked against its pin and the limits of its kind", () => {
  const icon = png(512, 512);
  assert.equal(checkImage(icon, pin(icon), "icon").width, 512);
  assert.throws(() => checkImage(icon, { ...pin(icon), size: 34 }, "icon"), {
    code: "LENGTH_MISMATCH"
  });
  assert.throws(() => checkImage(icon, { ...pin(icon), sha256: "0".repeat(64) }, "icon"), {
    code: "HASH_MISMATCH"
  });
  const tiny = png(32, 32);
  assert.throws(() => checkImage(tiny, pin(tiny), "icon"), /32x32/);
  const huge = png(4000, 2000);
  assert.throws(() => checkImage(huge, pin(huge), "screenshot"), { code: "IMAGE_INVALID" });
  const photo = jpeg(512, 512);
  assert.throws(() => checkImage(photo, pin(photo), "icon"), /must be a PNG/);
  const shot = jpeg(1920, 1080);
  assert.equal(checkImage(shot, pin(shot), "screenshot").format, "jpeg");
});

test("a JPEG may pad its markers with fill bytes; a broken marker or length is damage", () => {
  const good = jpeg(640, 360);
  // Fill bytes (0xFF) before a marker are allowed (ITU T.81 B.1.1.2).
  const padded = Buffer.concat([good.subarray(0, 2), Buffer.from([0xff, 0xff]), good.subarray(2)]);
  assert.deepEqual(imageInfo(padded), { format: "jpeg", width: 640, height: 360 });
  const noMarker = Buffer.concat([good.subarray(0, 8), Buffer.from([0x00]), good.subarray(8)]);
  assert.throws(() => imageInfo(noMarker), { code: "IMAGE_INVALID", message: /damaged/ });
  const shortSegment = Buffer.from(good);
  shortSegment.writeUInt16BE(1, 4);
  assert.throws(() => imageInfo(shortSegment), { code: "IMAGE_INVALID", message: /damaged/ });
});

test("art is a JPEG of exactly its size", () => {
  const hero = jpeg(1920, 1080);
  assert.equal(checkImage(hero, pin(hero), "hero").width, 1920);
  const card = jpeg(840, 472);
  assert.equal(checkImage(card, pin(card), "card").height, 472);
  assert.throws(() => checkImage(card, pin(card), "hero"), /hero art must be a 1920x1080 JPEG/);
  const flat = png(1920, 1080);
  assert.throws(() => checkImage(flat, pin(flat), "hero"), /must be a 1920x1080 JPEG/);
});
