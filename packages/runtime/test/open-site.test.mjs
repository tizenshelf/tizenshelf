// A site mod's start in Chromium, from the app's page to the website with the mod, in one window.
// Web security is off, as a TV has it for an app's own page.
/* global window, document */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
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

// app.test serves the package; site.test is the website, which the running test answers for.
let site;
const MOVED = {
  "/tv": "http://www.site.test/tv",
  "/robots.txt": "http://www.site.test/robots.txt"
};
const server = createServer((request, response) => {
  if (request.url === "/favicon.ico") return response.writeHead(404).end();
  if (request.headers.host === "app.test") return servePackage(request.url, response);
  site.asked.push(request.method + " " + request.headers.host + request.url);
  if (site.down) return request.socket.destroy();
  // as youtube.com does
  if (request.headers.host === "site.test")
    return response.writeHead(301, { Location: MOVED[request.url] }).end();
  if (/^\/host(\.js)?$/.test(request.url)) return servePackage(request.url, response);
  if (request.headers.host === "login.test")
    return response.writeHead(200, { "Content-Type": "text/html", ...site.login }).end("Sign in");
  if (request.url === "/robots.txt") return response.writeHead(200, site.robotsHeaders).end();
  return response.writeHead(200, { "Content-Type": "text/html", ...site.headers }).end(SITE);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
// a file that skips its tests ends all the same
server.unref();
const launch = (...args) =>
  chromium.launch({
    executablePath: findChromium(),
    args: [`--host-resolver-rules=MAP *.test 127.0.0.1:${server.address().port}`, ...args]
  });
const browser = skip
  ? null
  : await launch("--disable-web-security", "--disable-site-isolation-trials");
after(() => browser?.close());

const NAME = "</script><b id=no>Demo & \u2028";
const attribute = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const PAGE = `<!doctype html><html><head><link rel="stylesheet" href="tizenshelf/start.css"></head>
<body><div id="os-start"></div><script src="tizenshelf/shim.js" data-mode="mods"
  data-package="TsAAAAAAAA" data-name="${attribute(NAME)}" data-version="1.0.0"
  data-other-service="TsAAAAAAAA.Svc2" data-icon="tizenshelf/icon.png" data-website="http://site.test/tv" data-main="module/mod.js"
></script></body></html>`;
// a mod with everything that could end its script early
const MOD = `window.mods = (window.mods || 0) + 1; window.text = "</script>\u2028<!--";`;
const SITE = `<!doctype html><body><p>The site</p><script>
  window.keys = []; addEventListener("keydown", function (e) { keys.push(e.keyCode); });
</script></body>`;
const TIZEN = `window.tizen = {
  ApplicationControl: function (op, a, b, c, data) { this.data = data; },
  ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
  application: {
    getCurrentApplication: function () {
      return { exit: function () {}, getRequestedAppControl: function () { return { appControl: { data: [] } }; } };
    },
    launchAppControl: function (control, id, ok, bad, reply) {
      (window.sent = window.sent || []).push(control.data[0].value[0]);
      if (reply) setTimeout(function () {
        reply.onsuccess([{ key: "answer", value: ["ask", "1.2.0", "en"] }]);
      }, 0);
    }
  }
};`;

/** The host document, on its own: only an app's page may read any page, and this one is none. */
const HOST = `<!doctype html><body><div id="os-start"><h1></h1><p></p></div><script>
  window.__tizenshelfHost = { website: "http://www.site.test/tv", script: "", service: "A.Svc", relauncher: "A.Svc",
    name: "Demo", words: { "start.app.failed": "{name} could not start" } };
</script><script src="/host.js"></script></body>`;

function servePackage(url, response) {
  if (url === "/host") return response.writeHead(200, { "Content-Type": "text/html" }).end(HOST);
  if (url === "/") return response.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
  if (url === "/module/mod.js") return response.end(MOD);
  const name = path.basename(url);
  const type = { ".css": "text/css", ".png": "image/png" }[path.extname(name)];
  if (type) response.setHeader("Content-Type", type);
  return response.end(readFileSync(path.join(dist, name === "icon.png" ? "mark.png" : name)));
}

/** The app on a TV of its own, and the website: its headers, and whether it is down. */
async function tv(answers = {}) {
  site = { ...answers, asked: [] };
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addInitScript(`if (window === top) { ${TIZEN}
    tizen.systeminfo = { getCapability: () => "${answers.platform ?? "9.0"}" }; }`);
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto("http://app.test/");
    return page;
  };
  return { open, clock: context.clock, close: () => context.close() };
}

const uncovered = (page) =>
  page.waitForFunction(
    () => window.frames[0]?.mods && document.getElementById("os-start").style.display === "none"
  );
const title = (page) =>
  page.waitForFunction(() => document.querySelector("#os-start h1").textContent);

test(
  "the site opens in the app's window with the mod, the keys and the app's screen",
  { skip },
  async () => {
    const own = await tv({
      headers: {
        "X-Frame-Options": "SAMEORIGIN",
        "Content-Security-Policy": "require-trusted-types-for 'script'"
      }
    });
    const page = await own.open();
    await uncovered(page);
    const seen = await page.evaluate(() => ({
      origin: window.origin,
      address: window.frames[0].location.href,
      mods: window.frames[0].mods,
      text: window.frames[0].text,
      icon: document.querySelector("#os-start img").src.slice(0, 22),
      size: document.querySelector("iframe").getBoundingClientRect().toJSON(),
      markup: document.getElementById("no")
    }));
    assert.equal(seen.origin, "http://www.site.test");
    assert.equal(seen.address, "http://www.site.test/tv");
    assert.equal(seen.mods, 1);
    assert.equal(seen.text, "</script>\u2028<!--");
    assert.equal(seen.icon, "data:image/png;base64,");
    assert.deepEqual([seen.size.width, seen.size.height], [1920, 1080]);
    assert.equal(seen.markup, null, "a name is never markup");
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => Array.from(window.frames[0].keys)), [13]);
    // the site loads itself again
    await page.evaluate(() => {
      window.frames[0].mods = 0;
      window.frames[0].location.reload();
    });
    await page.waitForFunction(() => window.frames[0].mods === 1);
    await own.close();
  }
);

test(
  "Tizen 6.0 tells a loaded service nothing: DevTools is asked of the other one",
  {
    skip
  },
  async () => {
    for (const [platform, relauncher] of [
      ["6.0", "TsAAAAAAAA.Svc2"],
      ["9.0", "TsAAAAAAAA.Svc"]
    ]) {
      const own = await tv({ platform });
      const page = await own.open();
      await uncovered(page);
      const start = await page.evaluate(() =>
        Array.from(document.scripts, (script) => script.text).find((text) => /Host=/.test(text))
      );
      assert.ok(start.includes(`"relauncher":"${relauncher}"`), platform);
      await own.close();
    }
  }
);

test("the next start asks nothing, and offers the update heard of before", { skip }, async () => {
  const own = await tv();
  const first = await own.open();
  await uncovered(first);
  await first.waitForFunction(() => localStorage.getItem("tizenshelf.offer") === "1.2.0 en");
  await first.close();
  assert.equal(site.asked.filter((line) => line.startsWith("HEAD")).length, 2, "and its redirect");
  site.asked.length = 0;
  // (the pages' own clock from here, so that runFor() stands for a wait)
  await own.clock.install();
  const next = await own.open();
  await next.waitForSelector(".ts-plate.on");
  assert.deepEqual(site.asked, ["GET www.site.test/robots.txt"]);
  assert.equal(new URL(next.url()).host, "app.test", "the site waits for the answer");
  // the card takes a key once none has come for half a second of the page's time
  await next.clock.runFor(700);
  await next.keyboard.press("Enter");
  await uncovered(next);
  await own.close();
});

test("a site that cannot be in a frame goes on with DevTools", { skip }, async () => {
  // as mewdew does, and as twitch.tv does for its robots.txt alone
  for (const answers of [
    { headers: { "X-Frame-Options": "DENY" } },
    { robotsHeaders: { "X-Frame-Options": "SAMEORIGIN" } },
    // the host document would have this policy, and none of its scripts
    { robotsHeaders: { "Content-Security-Policy": "default-src 'none'" } },
    { robotsHeaders: { "Content-Security-Policy": "require-trusted-types-for 'script'" } }
  ]) {
    const own = await tv(answers);
    const page = await own.open();
    await page.waitForFunction(() => window.sent.includes("begin"));
    assert.equal(new URL(page.url()).host, "app.test");
    await own.close();
  }
});

test(
  "a site that goes to a sign-in elsewhere is started again with DevTools",
  { skip },
  async (t) => {
    const strict = await launch();
    t.after(() => strict.close());
    for (const login of [{}, { "X-Frame-Options": "DENY" }]) {
      site = { asked: [], login };
      const page = await strict.newPage();
      await page.addInitScript(`if (window === top) { ${TIZEN} }`);
      await page.goto("http://www.site.test/host");
      const start = page.locator("#os-start");
      await start.waitFor({ state: "hidden" });
      await page.frames()[1].evaluate(() => (window.location.href = "http://login.test/"));
      await page.waitForFunction(() => window.sent.includes("relaunch-debug"));
      assert.equal(await start.locator("h1").textContent(), "");
      assert.equal(await page.evaluate(() => localStorage["tizenshelf.failed"]), "elsewhere");
      await page.evaluate(() => localStorage.clear());
      await page.close();
    }
    // the network goes: that is no other page
    const page = await strict.newPage();
    await page.addInitScript(TIZEN);
    await page.goto("http://www.site.test/host");
    await page.locator("#os-start").waitFor({ state: "hidden" });
    site.down = true;
    await page.evaluate(() => (document.querySelector("iframe").src = "http://www.site.test/tv?2"));
    await title(page);
    assert.ok(!(await page.evaluate(() => window.sent.includes("relaunch-debug"))));
  }
);

test(
  "the start after that goes on with DevTools, and the one after it in one window",
  { skip },
  async () => {
    const own = await tv();
    const first = await own.open();
    await uncovered(first);
    await first.evaluate(() => {
      localStorage.removeItem("tizenshelf.offer");
      localStorage.setItem("tizenshelf.failed", "elsewhere");
    });
    await first.close();
    const second = await own.open();
    await second.waitForFunction(() => window.sent.includes("begin"));
    assert.equal(new URL(second.url()).host, "app.test");
    await second.close();
    await uncovered(await own.open());
    await own.close();
  }
);

test("a site that is down says so, and OK opens it once it is back", { skip }, async () => {
  const own = await tv({ down: true });
  const page = await own.open();
  await title(page);
  assert.match(await page.textContent("#os-start h1"), /could not start/);
  site.down = false;
  await page.keyboard.press("Enter");
  await uncovered(page);
  // it goes down while it runs
  site.down = true;
  await page.evaluate(() => window.frames[0].location.reload());
  await title(page);
  site.down = false;
  await page.keyboard.press("Enter");
  await uncovered(page);
  await page.close();
  // from now on it refuses the frame: the kept address may be the reason, so the next start asks again
  site.headers = { "X-Frame-Options": "DENY" };
  await own.clock.install();
  const refused = await own.open();
  await refused.waitForSelector(".ts-plate.on");
  await refused.clock.runFor(700);
  await refused.keyboard.press("Enter");
  await title(refused);
  await refused.close();
  site.headers = {};
  site.asked.length = 0;
  await uncovered(await own.open());
  assert.ok(site.asked.includes("HEAD site.test/tv"));
  await own.close();
});
