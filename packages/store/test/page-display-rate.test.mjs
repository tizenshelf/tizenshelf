// The page plays one invisible second of video, so a TV that shows web apps at 50 Hz moves to 60.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const document = fakeDocument();
globalThis.document = document;
const { askForFullRate } = require("../build/page/display-rate.js");

const onTizen = (version) => {
  globalThis.window = { tizen: { systeminfo: { getCapability: () => version } } };
};

const ask = (played) => {
  const before = document.body.childNodes.length;
  const create = document.createElement;
  let video = null;
  document.createElement = (name) => {
    video = create(name);
    video.play = played;
    return video;
  };
  askForFullRate();
  document.createElement = create;
  assert.equal(document.body.childNodes.length, before + (video ? 1 : 0));
  return video;
};

test("the video plays muted and leaves the page when it ends or cannot play", async () => {
  const ended = ask(() => Promise.resolve());
  assert.equal(ended.muted, true);
  assert.equal(ended.src, "black.mp4");
  ended.onended();
  assert.equal(ended.parentNode, null);

  const refused = ask(() => Promise.reject(new Error("NotAllowedError")));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(refused.parentNode, null);
});

test("a TV before Tizen 7 gets no video, whose service can hold the page", (t) => {
  t.after(() => delete globalThis.window);
  for (const [version, films] of [
    ["6.5", false],
    ["7.0", true],
    ["9.0", true]
  ]) {
    onTizen(version);
    assert.equal(ask(() => Promise.resolve()) !== null, films, version);
  }
});
