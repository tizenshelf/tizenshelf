// SPDX-License-Identifier: GPL-3.0-only
// Traces the store's app-back on a TV: OK on the focused Home card, its app page, Back to Home,
// twice (the first use after an install, then the second), and writes each window's DevTools
// trace with a summary of its slow work (trace-summary.mjs): layouts over 20 ms and what forced
// them, fonts asked for and used, frames over 33 ms and what ran in them. Run on the laptop
// against the DevTools address `tv-store-check --look` prints, with the store on Home at rest and
// the focus on a Home card. Keys: OK (only on a Home card) and Back.
//
//   node packages/store/scripts/tv-app-back-trace.mjs <devtools http://host:port> <out-dir>
//       [--cpu-profile]
//
// --cpu-profile also samples the page's scripts and the engine's own work during the first use
// and writes app-back-first.cpuprofile beside its trace (it opens in DevTools' Performance panel).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { KEYS, okOpensApp } from "./smooth-probe.mjs";
import { summarizeTrace } from "./trace-summary.mjs";
import { connectStore } from "./tv-devtools.mjs";

const argv = process.argv.slice(2);
const cpuProfile = argv.includes("--cpu-profile");
const [address, out] = argv.filter((a) => !a.startsWith("--"));
if (!address || !out) {
  console.error(
    "usage: tv-app-back-trace.mjs <devtools http://host:port> <out-dir> [--cpu-profile]"
  );
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const { send, evaluate, on, close } = await connectStore(address).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// what the trace asks for, then without what an engine refuses (the stacks, then V8)
const WANTED = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.stack",
  "disabled-by-default-devtools.timeline.frame",
  "blink.user_timing",
  "v8"
];
const FONTS =
  "Array.prototype.map.call(document.fonts ? Array.from(document.fonts) : [], function (f) {" +
  " return f.family + ' ' + f.weight + ' ' + f.style + ' ' + f.status; })";

const focused = () => evaluate("(document.querySelector('.f') || {}).id || ''");
const press = async (code) => {
  for (const type of ["rawKeyDown", "keyUp"])
    await send("Input.dispatchKeyEvent", {
      type,
      windowsVirtualKeyCode: code,
      nativeVirtualKeyCode: code
    });
};

/** A CPU profile's functions by their own time, the longest first (ms). */
function selfTimes(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const own = new Map();
  (profile.samples ?? []).forEach((id, i) => {
    const f = byId.get(id)?.callFrame;
    if (!f) return;
    const name =
      (f.functionName || "(anonymous)") +
      (f.url ? " " + f.url.replace(/^.*\//, "") + ":" + String(f.lineNumber + 1) : "");
    own.set(name, (own.get(name) ?? 0) + (profile.timeDeltas?.[i] ?? 0));
  });
  return [...own.entries()]
    .filter(([name]) => !/^\((idle|root)\)/.test(name))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, us]) => "  " + String(Math.round(us / 100) / 10) + " ms " + name);
}

let events = [];
let complete = null;
on("Tracing.dataCollected", (e) => events.push(...e.value));
on("Tracing.tracingComplete", () => complete?.());

/** Starts a trace with every category the engine takes; returns the ones it refused. */
async function startTrace() {
  const refused = [];
  let cats = WANTED.slice();
  for (;;)
    try {
      await send("Tracing.start", {
        traceConfig: { includedCategories: cats, recordMode: "recordAsMuchAsPossible" },
        transferMode: "ReportEvents"
      });
      return refused;
    } catch (error) {
      const drop = cats.length > 2 ? cats[cats.length - 1] : null;
      if (!drop) throw error;
      refused.push(drop + " (" + error.message + ")");
      cats = cats.filter((c) => c !== drop);
    }
}

const start = await focused();
if (!okOpensApp(start)) {
  console.error("put the focus on a Home card first (it is on " + (start || "nothing") + ")");
  close();
  process.exit(1);
}
const ua = await evaluate("navigator.userAgent");
console.log(ua);
for (const use of ["first", "second"]) {
  events = [];
  const fontsBefore = await evaluate(FONTS);
  const refused = await startTrace();
  if (refused.length) console.log("categories refused: " + refused.join(", "));
  // (the first use only: the second is the trace to compare it with, kept free of the sampler)
  const profiled =
    cpuProfile &&
    use === "first" &&
    (await send("Profiler.enable")
      .then(() => send("Profiler.setSamplingInterval", { interval: 500 }))
      .then(() => send("Profiler.start"))
      .then(
        () => true,
        (error) => (console.log("no CPU profile: " + error.message), false)
      ));
  await evaluate("performance.mark('app-back-start')");
  if (!okOpensApp(await focused())) throw new Error("OK refused: focus is not on a Home card");
  await press(KEYS.ok);
  await sleep(2000);
  await press(KEYS.back);
  await sleep(2000);
  await evaluate("performance.mark('app-back-end')");
  if (profiled) {
    const { profile } = await send("Profiler.stop");
    const to = path.join(out, "app-back-" + use + ".cpuprofile");
    writeFileSync(to, JSON.stringify(profile));
    console.log("CPU profile: " + to + " (" + String(profile.samples?.length ?? 0) + " samples)");
    for (const line of selfTimes(profile)) console.log(line);
  }
  const done = new Promise((ok) => {
    complete = ok;
  });
  await send("Tracing.end");
  await done;
  const fontsAfter = await evaluate(FONTS);
  const file = path.join(out, "app-back-" + use + ".trace.json");
  writeFileSync(file, JSON.stringify({ traceEvents: events, metadata: { userAgent: ua } }));
  const summary = summarizeTrace(events, { before: fontsBefore, after: fontsAfter });
  const seen = WANTED.filter((c) => !summary.categories.includes(c));
  console.log("\n" + use + " use: " + file + " (" + String(events.length) + " events)");
  if (seen.length) console.log("no events in: " + seen.join(", "));
  for (const line of summary.lines) console.log(line);
  // (Back to Home on the card it left: the next use starts the same way)
  await sleep(1000);
}
close();
