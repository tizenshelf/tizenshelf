// SPDX-License-Identifier: GPL-3.0-only
// The machine calibration every timing check shares (bench.mjs, the screens check, frames.mjs): a
// fixed reference workload, timed here, against what it took on the machine the budgets were set
// on. A timing is then judged as if it ran there: a shared CI runner that runs the reference two
// times slower gets its Chromium throttled two times less, and its Node timings halved.
//
//   node scripts/calibrate.mjs     prints this machine's reference times (to set the constants)
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];

// ---- in the browser: script, style and layout ----
export const BROWSER_REFERENCE_MS = 31;
export const BROWSER_WORK = `(function () {
  var t0 = performance.now(), root = document.createElement("div"), n = 0, i, el;
  document.body.appendChild(root);
  for (var round = 0; round < 4; round += 1) {
    for (i = 0; i < 600; i += 1) {
      el = document.createElement("div");
      el.className = "r" + (i % 7);
      el.style.cssText = "display:flex;padding:" + (i % 5) + "px;width:" + (100 + (i % 50)) + "px";
      el.textContent = "Reference row " + i + " " + String(i * 7919).split("").reverse().join("");
      root.appendChild(el);
    }
    n += root.offsetHeight;
    for (i = 0; i < 20000; i += 1) n += JSON.stringify({ a: i, b: [i, i * 2] }).length;
    root.textContent = "";
  }
  root.remove();
  return n > 0 ? performance.now() - t0 : -1;
})()`;

/** The reference's median time in a fresh page of `browser`, at full speed (no throttle). */
export async function browserReference(browser) {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body></body>");
  await page.evaluate(BROWSER_WORK); // warm up
  const runs = [];
  for (let i = 0; i < 5; i += 1) runs.push(await page.evaluate(BROWSER_WORK));
  await page.close();
  return median(runs);
}

/** A CPU slowdown set on the reference machine, for this one (never below 1x). */
export const throttle = (rate, here) => Math.max(1, (rate * BROWSER_REFERENCE_MS) / here);

// ---- in Node: parsing, hashing, sorting ----
export const NODE_REFERENCE_MS = 46;
function nodeWork() {
  const t0 = performance.now();
  let n = 0;
  for (let round = 0; round < 4; round += 1) {
    const rows = [];
    for (let i = 0; i < 20000; i += 1) rows.push({ id: "app" + ((i * 7919) % 20000), n: i });
    const text = JSON.stringify(rows);
    n += JSON.parse(text).sort((a, b) => (a.id < b.id ? -1 : 1)).length;
    n += createHash("sha256").update(text).digest()[0];
  }
  return n > 0 ? performance.now() - t0 : -1;
}

/** The Node reference's median time in this process. */
export function nodeReference() {
  nodeWork();
  return median([1, 2, 3, 4, 5].map(nodeWork));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(
    "node reference " + nodeReference().toFixed(1) + " ms (set on " + NODE_REFERENCE_MS + ")"
  );
