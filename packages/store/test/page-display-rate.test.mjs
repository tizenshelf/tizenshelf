// The page plays one invisible second of video, so a TV that shows web apps at 50 Hz moves to 60.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const document = fakeDocument();
globalThis.document = document;
const { askForFullRate } = require("../build/page/display-rate.js");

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
  assert.equal(document.body.childNodes.length, before + 1);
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
