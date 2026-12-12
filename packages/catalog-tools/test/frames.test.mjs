import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { entry } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { captureFrames, addFrames } = require("../dist/index.js");
const { findChromium } = require("@tizenshelf/tizen-emulator");
function jpeg(width, height, bytes) {
  const data = Buffer.alloc(bytes);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(data);
  data.writeUInt16BE(height, 7);
  data.writeUInt16BE(width, 9);
  data.write(String(bytes), 20); // each frame its own bytes
  return data;
}

const skip = findChromium()
  ? false
  : "no Chromium installed (npx playwright-core install chromium)";

const CONFIG = `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://example.test/fixture" version="1.0.0">
  <tizen:application id="Fixture001.App" package="Fixture001" required_version="2.3"/>
  <content src="index.html"/>
</widget>
`;
// A busy picture that changes each second, as an app's screens do; a blank page gives no frame.
const APP = `var c = document.createElement("canvas"); c.width = 1920; c.height = 1080;
document.body.style.margin = "0"; document.body.appendChild(c);
var g = c.getContext("2d"), n = 1;
function draw() { for (var i = 0; i < 4000; i++) { n = (n * 16807) % 2147483647;
  g.fillStyle = "hsl(" + (n % 360) + ",70%," + (20 + n % 60) + "%)";
  g.fillRect(n % 1920, (n >> 8) % 1080, 24, 24); } }
draw(); setInterval(draw, 300);`;

test("the app's own screen becomes screenshots made by TizenShelf", { skip }, async () => {
  const listed = entry("fixture-app");
  const widgetFiles = new Map([
    ["config.xml", Buffer.from(CONFIG)],
    [
      "index.html",
      Buffer.from('<!doctype html><html><body><script src="app.js"></script></body></html>')
    ],
    ["app.js", Buffer.from(APP)]
  ]);
  const frames = await captureFrames({
    entry: listed,
    widgetFiles,
    count: 4,
    firstMs: 1500,
    gapMs: 700
  });
  const { entry: out, files } = addFrames(listed, frames, "https://example.invalid/screenshots");
  assert.equal(files.length, 3);
  assert.deepEqual(
    out.screenshots.map((shot) => [shot.by, shot.url]),
    [1, 2, 3].map((n) => [
      "tizenshelf",
      `https://example.invalid/screenshots/fixture-app/${String(n)}.jpg`
    ])
  );
});

test("frames fill the screenshots up to three, marked as made by TizenShelf; others are refused", () => {
  const listed = {
    ...entry("good-tv"),
    screenshots: [{ url: "https://x.invalid/1.png", sha256: "d".repeat(64), size: 9 }]
  };
  const frames = [
    jpeg(1920, 1080, 50000),
    jpeg(1920, 1080, 50000),
    jpeg(1280, 720, 50000),
    jpeg(1920, 1080, 1000),
    jpeg(1920, 1080, 60000),
    jpeg(1920, 1080, 70000)
  ];
  const { entry: out, files } = addFrames(
    listed,
    {
      entryId: "good-tv",
      artifactSha256: listed.artifact.sha256,
      frames: frames.map((f) => f.toString("base64"))
    },
    "https://raw.githubusercontent.com/t/c/0/screenshots"
  );
  assert.deepEqual(
    files.map((f) => f.name),
    ["good-tv/1.jpg", "good-tv/2.jpg"]
  );
  assert.deepEqual(
    out.screenshots.map((s) => [s.by, s.size, s.url.split("/").pop()]),
    [
      [undefined, 9, "1.png"],
      ["tizenshelf", 50000, "1.jpg"],
      ["tizenshelf", 60000, "2.jpg"]
    ]
  );
  assert.throws(
    () =>
      addFrames(
        listed,
        { entryId: "other", artifactSha256: listed.artifact.sha256, frames: [] },
        "https://x.invalid"
      ),
    /not about this entry/
  );
});
