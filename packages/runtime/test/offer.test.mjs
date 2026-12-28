// The update offer as Chromium draws it, in a page that fights for its keys and forbids inline
// styles, as some apps do.
/* global window, document */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
// Playwright needs Node 20; on older Nodes, or without its Chromium, the whole file skips.
const { findChromium } =
  parseInt(process.versions.node, 10) >= 20
    ? await import("../../tizen-emulator/dist/index.js")
    : {};
const skip = findChromium?.() ? false : "no Chromium installed, or Node below 20";
const { chromium } = skip ? {} : await import("playwright-core");
const browser = skip ? null : await chromium.launch({ executablePath: findChromium() });
after(() => browser?.close());

const PAGE = `<!doctype html><html><head>
<script src="tizenshelf/shim.js" data-mode="notice" data-package="TsAAAAAAAA" data-service="TsAAAAAAAA.TsNotice"
  data-name="Demo" data-version="1.0.0" data-icon="icon.png"></script>
<script src="app.js"></script><base href="/elsewhere/"></head>
<body><iframe srcdoc="<input>"></iframe><button></button></body></html>`;
const APP = `["keydown", "keyup"].forEach(function (name) {
  window.addEventListener(name, function (e) { window.seen.push(name + e.keyCode); }, true);
});`;
const TIZEN = (
  answers
) => `window.seen = []; window.sent = []; window.answers = ${JSON.stringify(answers)};
window.tizen = {
  ApplicationControl: function (op, a, b, c, data) { this.data = data; },
  ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
  application: {
    getCurrentApplication: function () { return { exit: function () { window.sent.push("exit"); } }; },
    launchAppControl: function (control, id, ok, bad, reply) {
      window.sent.push(id + " " + control.data[0].key + "=" + control.data[0].value[0]);
      if (window.refuse) return bad(new Error("no"));
      if (ok) ok();
      var value = reply && window.answers.shift();
      if (value) setTimeout(function () { reply.onsuccess([{ key: "answer", value: value }]); }, 20);
    }
  }
};`;

async function open({
  answers = [["ask", "1.2.0", "en"]],
  width = 1920,
  locale = "en-US",
  stopped = false
} = {}) {
  const page = await browser.newPage({ viewport: { width, height: (width * 9) / 16 }, locale });
  // The page's own clock, so that runFor() stands for a wait. `stopped`: its time goes on only as
  // the test says, not with a busy machine either.
  const time = Date.now();
  await page.clock.install({ time });
  if (stopped) await page.clock.pauseAt(time + 60000);
  await page.addInitScript("if (window === top) {" + TIZEN(answers) + "}");
  await page.route("http://app.test/**", (route) => {
    const name = new URL(route.request().url()).pathname;
    const headers = { "Content-Security-Policy": "default-src 'self'" };
    if (name === "/") return route.fulfill({ contentType: "text/html", headers, body: PAGE });
    if (name === "/app.js") return route.fulfill({ contentType: "text/javascript", body: APP });
    if (name === "/icon.png")
      return route.fulfill({ body: readFileSync(path.join(dist, "mark.png")) });
    return name.startsWith("/tizenshelf/")
      ? route.fulfill({ path: path.join(dist, path.basename(name)) })
      : route.fulfill({ status: 404 });
  });
  await page.goto("http://app.test/");
  return page;
}
const shown = (page) => page.waitForSelector(".ts-plate.on");
const gone = (page) => page.waitForSelector(".ts-offer", { state: "detached" });
// The card and its icon are in, and no key has come for half a second of the page's time.
const rested = async (page) => {
  await shown(page);
  // (its slide is the browser's own, not on the page's clock)
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState === "finished")
  );
  await page.waitForFunction(() => document.querySelector(".ts-icon").complete);
  await page.clock.runFor(700);
};
// A stopped page: its time goes on until the card is there.
const comes = async (page) => {
  while (!(await page.$(".ts-plate.on"))) await page.clock.runFor(50);
};
const seen = (page) => page.evaluate(() => window.seen.join(" "));
const sent = (page) => page.evaluate(() => window.sent);

test("it asks with Later focused, keeps every key, and gives them back", { skip }, async () => {
  // (the store looks first, so the app's frame has the focus well before the card comes)
  const page = await open({ answers: [["stale"], ["ask", "1.2.0", "en"]] });
  await page.evaluate(() => document.querySelector("iframe").focus());
  await rested(page);
  assert.equal(await page.textContent(".ts-title"), "TizenShelf has an update for Demo");
  assert.equal(await page.textContent(".ts-text"), "Demo closes, updates and opens again.");
  assert.equal(await page.textContent(".ts-button.f"), "Later");
  assert.ok(await page.$eval(".ts-icon", (icon) => icon.naturalWidth > 0));
  const box = await page.$eval(".ts-plate", (e) => e.getBoundingClientRect().toJSON());
  assert.deepEqual([box.left, box.top, box.width], [1124, 54, 700]);
  assert.equal(await page.evaluate(() => document.activeElement.className), "ts-offer");
  for (const key of ["ArrowLeft", "ArrowDown", "ArrowRight", "a"]) await page.keyboard.press(key);
  await page.keyboard.press("Enter");
  assert.equal(await seen(page), "");
  await gone(page);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "IFRAME");
  await page.evaluate(() => document.querySelector("button").focus());
  await page.keyboard.press("ArrowDown");
  assert.equal(await seen(page), "keydown40 keyup40");
  assert.deepEqual(await sent(page), [
    "TsAAAAAAAA.TsNotice cmd=notice",
    "TizenShelf.Svc cmd=check",
    "TsAAAAAAAA.TsNotice cmd=notice"
  ]);
  await page.close();
});

test("Update now opens the store and leaves; a refusal keeps the app", { skip }, async () => {
  for (const refuse of [false, true]) {
    const page = await open();
    await rested(page);
    await page.evaluate((value) => (window.refuse = value), refuse);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await gone(page);
    const end = refuse ? [] : ["exit"];
    assert.deepEqual((await sent(page)).slice(1), ["TizenShelf.App update=TsAAAAAAAA", ...end]);
    await page.close();
  }
});

test("a key held or hammered while it opens answers nothing", { skip }, async () => {
  const page = await open({ stopped: true });
  // the keys come within the card's rest, however slow the machine
  await comes(page);
  for (const key of ["ArrowLeft", "Enter"]) {
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.down(key);
      await page.clock.runFor(70);
    }
    await page.keyboard.up(key);
  }
  assert.ok(await page.$(".ts-plate.on"));
  assert.equal((await sent(page)).length, 1);
  // Back means Later.
  await page.clock.runFor(700);
  await page.keyboard.press("Escape");
  await page.clock.resume();
  await gone(page);
  await page.close();
});

test("after a key was pressed it says so for six seconds and takes no key", { skip }, async () => {
  const page = await open({ answers: [["stale"], ["ask", "1.2.0", "de"]], stopped: true });
  await page.keyboard.press("ArrowDown");
  await comes(page);
  assert.equal(await page.textContent(".ts-title"), "TizenShelf hat ein Update für Demo");
  assert.deepEqual(await page.$$(".ts-button"), []);
  // nothing happens by itself: it says how to get the update, not that the app closes
  assert.equal(
    await page.textContent(".ts-text"),
    "Du kannst das Update in TizenShelf unter Meine Apps starten."
  );
  await page.keyboard.press("Enter");
  assert.equal(await seen(page), "keydown40 keyup40 keydown13 keyup13");
  await page.clock.runFor(4000);
  assert.ok(await page.$(".ts-plate.on"));
  // past the six seconds, and the card's way out
  await page.clock.runFor(2500);
  await gone(page);
  await page.close();
});

test("a 1280 page shows it as large on the TV, and Arabic mirrors it", { skip }, async () => {
  const page = await open({ width: 1280, answers: [["ask", "1.2.0", "auto"]], locale: "ar-SA" });
  await rested(page);
  const box = await page.$eval(".ts-plate", (e) => e.getBoundingClientRect().toJSON());
  assert.deepEqual([box.left, box.top, Math.round(box.width)], [64, 36, 467]);
  assert.match(await page.textContent(".ts-title"), /لدى TizenShelf تحديث/);
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.textContent(".ts-button.f"), "حدّث الآن");
  await page.close();
});
