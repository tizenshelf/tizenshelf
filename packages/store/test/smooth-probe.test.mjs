import assert from "node:assert/strict";
import test from "node:test";
import { cardsShown, okOpensApp, summarizeProbe } from "../scripts/smooth-probe.mjs";

test("the probe's records: frame times, key to focus drawn, rest to hero, cards shown", () => {
  // frames every 16 ms, one of 50 ms; a key at 100, focus moved at 110, drawn at the next frame
  const raf = [0, 16, 32, 48, 64, 80, 96, 112, 128, 178, 194, 210, 226, 242, 258, 274, 290, 306];
  const sm = {
    raf,
    keys: [[100, 39]],
    focus: [[110, "home-card-a"]],
    hero: [
      [120, "w"],
      [180, "x"],
      [200, "x"]
    ],
    art: { "f-home-card-a": [20, 150], "f-home-card-b": [40] }
  };
  const s = summarizeProbe(sm, 0, 306);
  assert.equal(s.frames, raf.length - 1);
  assert.equal(s.rafP50, 16);
  assert.equal(s.rafMax, 50);
  assert.equal(s.keyToFocusP50, 12);
  // a key that moved no focus has no time: the next key's focus is not its
  const two = summarizeProbe(
    {
      ...sm,
      keys: [
        [100, 13],
        [150, 10009]
      ],
      focus: [[160, "a"]]
    },
    0,
    306
  );
  assert.equal(two.keyToFocusMax, 28);
  assert.equal(s.restToHero, 94);
  // the last art each card showed before the end, after the first Home frame
  assert.equal(cardsShown(sm, ["f-home-card-a", "f-home-card-b"], 10, 306), 140);
  assert.equal(cardsShown(sm, ["f-home-card-a", "f-home-card-b"], 10, 100), 30);
  assert.equal(cardsShown(sm, ["f-home-card-c"], 10, 306), null);
});

test("the recorder presses OK only on a Home card, never on a button that installs or removes", () => {
  assert.equal(okOpensApp("f-home-card-jellyfin"), true);
  assert.equal(okOpensApp("f-home-all-nuvio"), true);
  for (const id of ["f-ap-install", "f-ap-remove", "f-home-install", "x-f-home-card-a", "", null])
    assert.equal(okOpensApp(id), false, String(id));
});
