import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTrace } from "../scripts/trace-summary.mjs";

test("a trace's slow work: long layouts and their stacks, fonts, long frames and what ran", () => {
  const main = { pid: 1, tid: 7 };
  const events = [
    { ph: "M", name: "thread_name", pid: 1, tid: 7, args: { name: "CrRendererMain" } },
    { ...main, ph: "X", name: "RunTask", ts: 1000, dur: 60000 },
    {
      ...main,
      ph: "X",
      name: "FunctionCall",
      cat: "devtools.timeline",
      ts: 2000,
      dur: 50000,
      args: { data: { functionName: "sync" } }
    },
    {
      ...main,
      ph: "X",
      name: "Layout",
      cat: "devtools.timeline",
      ts: 3000,
      dur: 30000,
      args: {
        beginData: {
          dirtyObjects: 120,
          totalObjects: 900,
          stackTrace: [{ functionName: "measure", url: "http://tv/page.js", lineNumber: 9 }]
        },
        endData: {
          layoutRoots: [
            {
              nodeId: 41,
              nodeName: "DIV class='ap'",
              depth: 6,
              quads: [[0, 96, 1920, 96, 1920, 1080, 0, 1080]]
            }
          ]
        }
      }
    },
    // a short layout is not listed
    { ...main, ph: "X", name: "Layout", ts: 40000, dur: 5000, args: { beginData: {} } },
    {
      ...main,
      ph: "I",
      name: "ResourceSendRequest",
      ts: 4000,
      args: { data: { url: "http://tv/overpass.woff2" } }
    },
    // frames drawn at 0 and 70 ms (a task over a frame between them), then at 86 and 200 (idle)
    { pid: 1, tid: 9, ph: "I", name: "DrawFrame", ts: 0 },
    { pid: 1, tid: 9, ph: "I", name: "DrawFrame", ts: 70000 },
    { pid: 1, tid: 9, ph: "I", name: "DrawFrame", ts: 86000 },
    { pid: 1, tid: 9, ph: "I", name: "DrawFrame", ts: 200000 },
    // a key's task at the end of a long idle wait (Back after a rest) is no long frame either
    { ...main, ph: "X", name: "RunTask", ts: 1300000, dur: 30000 },
    { pid: 1, tid: 9, ph: "I", name: "DrawFrame", ts: 1340000 }
  ];
  const s = summarizeTrace(events, {
    before: ["Overpass 400 900 normal unloaded"],
    after: ["Overpass 400 900 normal loaded"]
  });
  assert.equal(s.layouts.length, 1);
  assert.deepEqual(
    { ms: s.layouts[0].ms, dirty: s.layouts[0].dirty, total: s.layouts[0].total },
    { ms: 30, dirty: 120, total: 900 }
  );
  assert.deepEqual(s.layouts[0].stack, ["measure page.js:10"]);
  // where the layout started: the node, how deep, its box
  assert.deepEqual(s.layouts[0].roots, ["DIV class='ap' depth 6 at 0,96 1920x984"]);
  assert.ok(s.lines.includes("    roots: DIV class='ap' depth 6 at 0,96 1920x984"));
  assert.deepEqual(
    s.fontAsks.map((f) => f.url),
    ["http://tv/overpass.woff2"]
  );
  assert.equal(s.frames.length, 1, "the idle gap is no long frame");
  assert.equal(s.frames[0].ms, 70);
  assert.match(s.frames[0].ran[0], /FunctionCall sync 50/);
  assert.deepEqual(
    s.busy.map((b) => b.ms),
    [60]
  );
  assert.ok(s.lines.some((l) => l.includes("Overpass 400 900 normal loaded")));
});

test("a busy page's thread is named though the screen kept moving", () => {
  const main = { pid: 1, tid: 7, ph: "X", name: "RunTask" };
  const s = summarizeTrace([
    { ph: "M", name: "thread_name", pid: 1, tid: 7, args: { name: "CrRendererMain" } },
    // a key's task of 203 ms with tasks inside, under a move the graphics chip draws by itself
    { ...main, ts: 1000, dur: 203000 },
    { ...main, ts: 1000, dur: 91000 },
    { ...main, ts: 110000, dur: 93000 },
    ...Array.from({ length: 16 }, (_, i) => ({
      pid: 1,
      tid: 9,
      ph: "I",
      name: "DrawFrame",
      ts: i * 16000
    }))
  ]);
  assert.equal(s.frames.length, 0);
  assert.deepEqual(
    s.busy.map((b) => b.ms),
    [203]
  );
});
