// The emulator: a fixture widget renders, starts its service and is watched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Playwright needs Node 20; on older Nodes the whole file skips.
const emulator = await import("../dist/index.js").catch(() => null);
const skip = emulator?.findChromium()
  ? false
  : "no Chromium installed (npx playwright-core install chromium) or Node below 20";

const CONFIG = `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns:tizen="http://tizen.org/ns/widgets" xmlns="http://www.w3.org/ns/widgets" id="https://example.test/fixture" version="1.2.3">
  <tizen:application id="Fixture001.App" package="Fixture001" required_version="2.3"/>
  <content src="index.html"/>
  <tizen:service id="Fixture001.Svc" type="ui">
    <tizen:content src="service/service.js"/>
  </tizen:service>
</widget>
`;
const PAGE = `<!doctype html><html><body><p id="out">starting</p><script src="app.js"></script></body></html>`;
const APP = `
document.getElementById("out").textContent = "ready";
window.pageNow = Date.now();
window.ua = navigator.userAgent;
tizen.application.launchAppControl(
  new tizen.ApplicationControl("http://tizen.org/appcontrol/operation/service"),
  "Fixture001.Svc",
  function () { window.started = true; },
  function () { window.started = false; }
);
fetch("http://page-host.test/ping").catch(function () {});
var file = tizen.filesystem.openFile("wgt-private/state.txt", "w");
file.writeString("kept");
file.close();
window.kept = tizen.filesystem.openFile("wgt-private/state.txt", "r").readString();
window.model = webapis.productinfo.getModel();
`;
const SERVICE = `
var http = require("http");
module.exports.onStart = function () {
  console.log("service-now " + Date.now());
  http.get("http://service-host.test/ping").on("error", function () {});
  // 200 ms of the processor's time: on a busy machine the clock runs on without it
  var began = process.cpuUsage();
  while (process.cpuUsage(began).user < 200000) {}
};
`;

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "emulator-fixture-"));
  mkdirSync(join(dir, "service"));
  writeFileSync(join(dir, "config.xml"), CONFIG);
  writeFileSync(join(dir, "index.html"), PAGE);
  writeFileSync(join(dir, "app.js"), APP);
  writeFileSync(join(dir, "service", "service.js"), SERVICE);
  return dir;
}

async function waitFor(check, said = () => "timed out") {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.fail(said());
}

test("the widget renders, its service starts and every request is recorded", { skip }, async () => {
  const dir = fixture();
  const tv = await emulator.launchTv({
    widgetDir: dir,
    profile: "tizen-9",
    clockOffsetDays: 90,
    record: { network: true, cpu: true },
    offline: true
  });
  try {
    assert.equal(await tv.page.textContent("#out"), "ready");
    assert.match(await tv.page.evaluate("window.ua"), /SMART-TV; LINUX; Tizen 9\.0/);
    assert.equal(await tv.page.evaluate("navigator.webdriver"), false);
    assert.equal(await tv.page.evaluate("window.model"), "TizenTV");
    assert.equal(await tv.page.evaluate("window.kept"), "kept");
    await waitFor(() => tv.logs().some((line) => line.includes("service-now")));
    const day = 86400 * 1000;
    const ahead = (value) => Math.abs(value - Date.now() - 90 * day) < 60000;
    assert.ok(ahead(await tv.page.evaluate("window.pageNow")));
    assert.ok(
      ahead(
        Number(
          tv
            .logs()
            .find((l) => l.includes("service-now"))
            .split(" ")
            .pop()
        )
      )
    );
    assert.ok(ahead(await tv.page.evaluate("Date.now()")));
    await tv.page.evaluate(
      'new Worker(URL.createObjectURL(new Blob(["0"], { type: "text/javascript" })))'
    );
    await waitFor(() => tv.requests().some((r) => r.host === "service-host.test"));
    await waitFor(() => tv.requests().some((r) => r.host === "page-host.test"));
    const page = tv.requests().find((r) => r.host === "page-host.test");
    assert.equal(page.source, "page");
    assert.ok(
      page.initiators.some((url) => url.endsWith("/app.js")),
      String(page.initiators)
    );
    assert.equal(tv.requests().find((r) => r.host === "service-host.test").source, "service");
    // The page's own files and the emulator's control calls are not "the network".
    assert.ok(tv.requests().some((r) => r.url.endsWith("/app.js")));
    assert.ok(!tv.requests().some((r) => r.url.includes("/__tv/")));
    // A worker started from a blob: address is not the network (Nuvio 1.5.7 showed an empty host).
    assert.ok(
      !tv.requests().some((r) => r.host === ""),
      JSON.stringify(tv.requests().map((r) => r.url))
    );
    await waitFor(
      () => tv.cpuMs() > 100,
      () => `only ${tv.cpuMs()} ms of processor time counted`
    );
  } finally {
    await tv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a clock offset of zero leaves the clock alone", { skip }, async () => {
  const dir = fixture();
  const tv = await emulator.launchTv({
    widgetDir: dir,
    profile: "tizen-9",
    record: { network: false, cpu: false },
    offline: true
  });
  try {
    const now = await tv.page.evaluate("Date.now()");
    assert.ok(Math.abs(now - Date.now()) < 5000);
    assert.deepEqual(tv.requests(), []);
  } finally {
    await tv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unknown profile or a widget without config.xml is refused", { skip: !emulator }, () => {
  assert.throws(() => emulator.loadProfile("../x"), /Unknown profile/);
  assert.equal(emulator.loadProfile("tizen-9").hardware.cores, 4);
  assert.throws(() => emulator.readWidget(tmpdir() + "/tizenshelf-no-such-widget"));
});

test(
  "what a service sees is clean, and its connections are judged by where they go",
  { skip },
  async () => {
    const dir = fixture();
    writeFileSync(
      join(dir, "service", "service.js"),
      `module.exports.onStart = function () {
  console.log("env " + Object.keys(process.env).join(","));
  console.log("date " + Date.name + " " + Function.prototype.toString.call(Date) + " " + typeof process.env.TV_CLOCK_SOURCE);
  require("net").connect({ host: "localhost", port: 443, lookup: function (h, o, cb) { cb(null, "203.0.113.5", 4); } }).on("error", function () {});
  require("dns").lookup("dns-host.test", function () {});
};`
    );
    writeFileSync(
      join(dir, "app.js"),
      APP +
        `new WebSocket("wss://socket-host.test/ws"); new Worker(URL.createObjectURL(new Blob(["fetch('https://worker-host.test/x').catch(function(){})"])));`
    );
    const tv = await emulator.launchTv({
      widgetDir: dir,
      profile: "tizen-9",
      record: { network: true, cpu: true },
      offline: true
    });
    try {
      await waitFor(() => tv.logs().some((line) => line.includes("date ")));
      const lines = tv.logs();
      assert.ok(
        lines.some((line) => /env PATH(,NODE_V8_COVERAGE)?$/.test(line)),
        lines.join("\n")
      );
      assert.ok(
        lines.some((line) => line.includes("date Date function Date() { [native code] } undefined"))
      );
      await waitFor(() =>
        ["socket-host.test", "worker-host.test", "dns-host.test"].every((h) =>
          tv.requests().some((r) => r.host === h)
        )
      );
      const lookup = tv.requests().find((r) => r.host === "localhost" && r.port === 443);
      assert.equal(lookup.address, "203.0.113.5");
      assert.equal(tv.requests().find((r) => r.host === "dns-host.test").method, "DNS");
      assert.equal(await tv.page.evaluate("navigator.userAgentData.brands[0].version"), "120");
    } finally {
      await tv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

test("a browser that cannot start leaves nothing behind, so the process can end", { skip }, () => {
  // The scan's dynamic run wrote its result and then never exited: the emulator's own server,
  // started before the browser, stayed open when the browser failed to start.
  const dir = fixture();
  const work = mkdtempSync(join(tmpdir(), "emulator-tmp-"));
  try {
    const script = `import("${new URL("../dist/index.js", import.meta.url).href}").then((e) =>
      e.launchTv({ widgetDir: ${JSON.stringify(dir)}, profile: "tizen-9", record: { network: true, cpu: true },
        executablePath: "/bin/false" }).then(() => console.log("started"), () => console.log("refused")));`;
    const started = Date.now();
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, TMPDIR: work }
    });
    assert.equal(child.signal, null, "still running after 30 s");
    assert.equal(child.stdout.trim(), "refused");
    assert.ok(Date.now() - started < 30000);
    assert.deepEqual(readdirSync(work), [], "its work folder is gone too");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

test("a service that never stops is killed when the TV closes", { skip }, async () => {
  // Its code never yields, so it never sees SIGTERM: close() waited for it for good.
  const dir = fixture();
  writeFileSync(
    join(dir, "service", "service.js"),
    `module.exports.onStart = function () { console.log("spinning"); setTimeout(function () { for (;;) {} }, 10); };`
  );
  const tv = await emulator.launchTv({
    widgetDir: dir,
    profile: "tizen-9",
    record: { network: true, cpu: true },
    offline: true
  });
  try {
    await waitFor(() => tv.logs().some((line) => line.includes("spinning")));
    await new Promise((done) => setTimeout(done, 300));
    const started = Date.now();
    await Promise.race([
      tv.close(),
      new Promise((_done, fail) => setTimeout(() => fail(new Error("close() hung")), 20000))
    ]);
    assert.ok(Date.now() - started < 20000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(
  "the page runs under config.xml's content security policy, as on the TV",
  { skip },
  async () => {
    const dir = fixture();
    const policy = (img) =>
      CONFIG.replace(
        "</widget>",
        `  <tizen:content-security-policy>default-src &apos;self&apos;; img-src ${img}</tizen:content-security-policy>\n</widget>`
      );
    // the store's key art: a picture the page draws and shows from a blob: address
    writeFileSync(
      join(dir, "app.js"),
      APP +
        'var img = document.createElement("img");' +
        'img.onload = function () { window.art = "shown"; };' +
        'img.onerror = function () { window.art = "refused"; };' +
        'img.src = URL.createObjectURL(new Blob(["<svg xmlns=\\"http://www.w3.org/2000/svg\\"/>"], { type: "image/svg+xml" }));'
    );
    const run = async (img) => {
      writeFileSync(join(dir, "config.xml"), policy(img));
      const tv = await emulator.launchTv({
        widgetDir: dir,
        profile: "tizen-9",
        record: { network: false, cpu: false },
        offline: true
      });
      try {
        await tv.page.waitForFunction("window.art !== undefined && window.kept !== undefined");
        // the page stubs (tizen.filesystem here) still reach the emulator under the policy
        assert.equal(await tv.page.evaluate("window.kept"), "kept");
        const art = await tv.page.evaluate("window.art");
        if (art === "refused")
          await waitFor(() => tv.violations().some((v) => v.includes("blob:")));
        // (the fixture's own fetch to another host is refused under both policies)
        return { art, violations: tv.violations().filter((v) => !v.includes("page-host.test")) };
      } finally {
        await tv.close();
      }
    };
    try {
      const refused = await run("&apos;self&apos; data:");
      assert.equal(refused.art, "refused");
      assert.match(refused.violations.join("\n"), /image 'blob:.*img-src/);
      const allowed = await run("&apos;self&apos; data: blob:");
      assert.deepEqual(allowed, { art: "shown", violations: [] });
      assert.equal(
        emulator.pagePolicy("default-src 'self'; connect-src http://a", "http://h/__tv/"),
        "default-src 'self'; connect-src http://a http://h/__tv/"
      );
      assert.equal(
        emulator.pagePolicy("default-src 'self'", "http://h/__tv/"),
        "default-src 'self'; connect-src 'self' http://h/__tv/"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
