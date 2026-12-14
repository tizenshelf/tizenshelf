import assert from "node:assert/strict";
import test from "node:test";
import { cardsShown, frameWork, okOpensApp, summarizeProbe } from "../scripts/smooth-probe.mjs";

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
  // moves in the frames from 96 to 210: held over the 50 ms frame; one step of two at 194
  const moves = [112, 128, 178, 194, 210].map((t) => [t, 16, t === 194 ? 32 : 16]);
  const m = summarizeProbe({ ...sm, moves }, 0, 306);
  assert.deepEqual([m.moveFrames, m.moveHeld, m.moveDoubled, m.moveStepP50], [5, 1, 1, 16]);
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

test("a late frame's work: by kind on the page's thread and the others, scripts by function", () => {
  const name = (tid, n) => ({ ph: "M", name: "thread_name", pid: 1, tid, args: { name: n } });
  const frame = (seq, ts, state) => ({
    ph: "b",
    name: "PipelineReporter",
    ts,
    args: { chrome_frame_reporter: { frame_sequence: seq, state } }
  });
  const x = (tid, n, ts, dur, data) => ({ ph: "X", pid: 1, tid, name: n, ts, dur, args: { data } });
  const events = [
    name(2, "CrRendererMain"),
    name(3, "CompositorTileWorker1"),
    name(4, "CrGpuMain"),
    name(5, "VizCompositorThread"),
    frame(1, 0, "STATE_PRESENTED_ALL"),
    frame(2, 16700, "STATE_DROPPED"),
    frame(2, 16700, "STATE_NO_UPDATE_DESIRED"),
    frame(3, 33400, "STATE_PRESENTED_ALL"),
    frame(4, 50100, "STATE_PRESENTED_ALL"),
    // a key's handler: its call, v8's work inside it, and a layout it forced
    x(2, "RunTask", 1000, 30000),
    x(2, "FunctionCall", 2000, 20000, { functionName: "move", url: "http://tv/page.js" }),
    x(2, "v8.callFunction", 3000, 12000),
    x(2, "Layout", 16000, 5000),
    // an answer from the network, handled outside any call
    x(2, "XHRLoad", 31200, 1500),
    // (it ran for 1 ms of its 8: the rest it waited for a processor)
    { ...x(3, "RasterTask", 20000, 8000), tdur: 1000 },
    x(4, "RunTask", 25000, 4000),
    // the compositor's draw, its quads inside it
    x(5, "RunTask", 2000, 9000),
    x(5, "Display::DrawAndSwap", 3000, 6000),
    x(5, "SoftwareRenderer::DoDrawQuad", 4000, 4000),
    // after the late frame: not its work
    x(2, "FunctionCall", 40000, 9000, { functionName: "later" })
  ];
  const [late, ...rest] = frameWork(events, 0, 60000);
  assert.equal(rest.length, 0);
  assert.equal(late.ms, 33.4);
  assert.deepEqual(late.work, [
    ["script", 16.5],
    ["engine", 10],
    ["wait", 7],
    ["draw", 6],
    ["layout", 5],
    ["gpu", 4],
    ["compositor", 3],
    ["raster", 1]
  ]);
  assert.deepEqual(late.scripts, ["move page.js:1 15", "XHRLoad 1.5"]);
});
