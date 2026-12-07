// SPDX-License-Identifier: GPL-3.0-only
// Records how smooth the store page is on a TV, for smooth.mjs --calibrate. Run on the laptop
// against the DevTools address `tv-store-check --look` prints, with the store open on Home at rest:
// it plays smooth-probe.mjs's scenarios with the same keys in the store's page only, and writes one
// JSON file of what the page's probe saw (animation frames, key to focus drawn, hero pictures, the
// cards' art) and the page's Performance metrics, per scenario.
//
//   node packages/store/scripts/tv-smooth-record.mjs <devtools http://host:port> <out.json> [--start]
//
// --start first loads the page again (a warm start: the pictures are kept) and records it too.
// Talks the DevTools protocol over a WebSocket itself: nothing to install on the TV, no browser
// here.
import { writeFileSync } from "node:fs";
import {
  KEYS,
  PROBE,
  SCENARIOS,
  VISIBLE_CARDS,
  cardsShown,
  okOpensApp,
  summarizeProbe
} from "./smooth-probe.mjs";

const [address, out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!address || !out) {
  console.error("usage: tv-smooth-record.mjs <devtools http://host:port> <out.json> [--start]");
  process.exit(2);
}
const base = address.replace(/\/+$/, "");
const targets = await (await fetch(base + "/json")).json();
const target = targets.find((t) => t.type === "page" && /index\.html/.test(t.url));
if (!target) {
  console.error("no store page among " + targets.map((t) => t.url).join(", "));
  process.exit(1);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, fail) => {
  ws.onopen = ok;
  ws.onerror = fail;
});
let id = 0;
const waiting = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(String(m.data));
  if (msg.id && waiting.has(msg.id)) {
    const [ok, fail] = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (msg.error) fail(new Error(msg.error.message));
    else ok(msg.result);
  }
};
const send = (method, params = {}) =>
  new Promise((ok, fail) => {
    id += 1;
    waiting.set(id, [ok, fail]);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) =>
  (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result
    .value;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const metrics = async () => {
  try {
    const { metrics: list } = await send("Performance.getMetrics");
    return Object.fromEntries(list.map((x) => [x.name, x.value]));
  } catch {
    return null;
  }
};
await send("Performance.enable").catch(() => undefined);
await send("Page.enable");

const ua = await evaluate("navigator.userAgent");
const scenarios = [];
if (process.argv.includes("--start")) {
  await send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE }).catch(() =>
    send("Page.addScriptToEvaluateOnLoad", { scriptSource: PROBE })
  );
  await send("Page.reload");
  const until = Date.now() + 60000;
  while (
    Date.now() < until &&
    !(await evaluate("!!document.querySelector('#f-home-primary.f')").catch(() => false))
  )
    await sleep(100);
  const cards = await evaluate(VISIBLE_CARDS);
  await sleep(8000);
  const to = await evaluate("performance.now()");
  const sm = await evaluate("window.__sm");
  const home = sm.focus.length ? sm.focus[0][0] : 0;
  scenarios.push({
    name: "start-warm",
    ...summarizeProbe(sm, 0, to),
    firstHomeMs: Math.round(home),
    iconsShownMs: cardsShown(sm, cards, home, to),
    heroShownMs: sm.hero.length ? Math.round(sm.hero[0][0] - home) : null
  });
} else await evaluate(PROBE);

const rtl = await evaluate("document.documentElement.dir === 'rtl'");
const code = (k) =>
  k === "end"
    ? rtl
      ? KEYS.left
      : KEYS.right
    : k === "start"
      ? rtl
        ? KEYS.right
        : KEYS.left
      : KEYS[k];
const press = async (k) => {
  const c = code(k);
  if (k === "ok") {
    const on = await evaluate("(document.querySelector('.f') || {}).id || ''");
    if (!okOpensApp(on)) throw new Error("OK refused: focus is on " + on);
  }
  for (const type of ["rawKeyDown", "keyUp"])
    await send("Input.dispatchKeyEvent", {
      type,
      windowsVirtualKeyCode: c,
      nativeVirtualKeyCode: c
    });
};
const play = async (steps) => {
  for (const s of steps) {
    if (s.key) await press(s.key);
    await sleep(s.wait);
  }
};
for (const sc of SCENARIOS) {
  await play(sc.setup ?? []);
  const before = await metrics();
  const from = await evaluate("performance.now()");
  await play(sc.keys);
  const to = await evaluate("performance.now()");
  const after = await metrics();
  const sm = await evaluate("window.__sm");
  const used = {};
  if (before && after)
    for (const k of ["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration"])
      if (k in after) used[k + "Ms"] = Math.round((after[k] - before[k]) * 1000);
  scenarios.push({ name: sc.name, ...summarizeProbe(sm, from, to), ...used });
  console.log(sc.name + " " + JSON.stringify(scenarios[scenarios.length - 1]));
}
writeFileSync(
  out,
  JSON.stringify({ device: ua, recordedAt: new Date().toISOString(), scenarios }, null, 2)
);
console.log("wrote " + out);
ws.close();
