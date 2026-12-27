import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import vm from "node:vm";
import { devCommand, startDev } from "../dist/commands/dev.js";
import { fakeTv } from "./fake-tv.mjs";
import { moduleDir, tempDir } from "./helpers.mjs";

async function fakes(change) {
  const tv = await fakeTv(change);
  const watcher = { change: () => {}, closed: false };
  tv.watcher = watcher;
  tv.deps.watch = (_path, onChange) => {
    watcher.change = onChange;
    return { close: () => (watcher.closed = true) };
  };
  tv.start = (options, out = () => {}) =>
    startDev({ dir: moduleDir(), tv: tv.address, code: "K7QF", ...options }, out, tv.deps);
  return tv;
}

const get = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        const chunks = [];
        response.on("data", (c) => chunks.push(c));
        response.on("end", () =>
          resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString() })
        );
      })
      .on("error", reject);
  });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("asks for the dev app and serves the module with the client", async () => {
  const f = await fakes();
  const out = [];
  const dev = await f.start({}, (l) => out.push(l));
  try {
    assert.deepEqual(f.bodies("POST /computer/dev"), [
      {
        id: "demo-app",
        name: "Demo",
        version: "1.0.0",
        appPath: "index.html",
        keys: [],
        devUrl: dev.url
      }
    ]);
    assert.deepEqual(out.slice(-2), ["sign...", "installed; it opens on the TV"]);
    assert.match(dev.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await get(dev.url + "/__tizenshelf/hello")).status, 200);
    await dev.firstFetch;
    const page = await get(dev.url + "/index.html");
    assert.match(page.text, /<p>hi<\/p><script src="\/__tizenshelf\/reload\.js"><\/script>/);
    assert.equal((await get(dev.url + "/")).status, 200);
    assert.match((await get(dev.url + "/a.css")).text, /color: red/);
    assert.equal((await get(dev.url + "/missing.js")).status, 404);
    const status = await new Promise((resolve) =>
      http.get(
        { host: "127.0.0.1", port: dev.port, path: "/%2e%2e/%2e%2e/etc/passwd" },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        }
      )
    );
    assert.equal(status, 403);
    assert.match((await get(dev.url + "/__tizenshelf/reload.js")).text, /EventSource/);
  } finally {
    dev.close();
    f.close();
  }
  assert.equal(f.watcher.closed, true);
});

test("serves the module to the TV and this computer only, never a hidden file or one outside it", async () => {
  const dir = moduleDir({ ".env": "SECRET=1" });
  mkdirSync(path.join(dir, ".git"));
  writeFileSync(path.join(dir, ".git", "config"), "[remote]");
  const outside = path.join(path.dirname(dir), "outside.txt");
  writeFileSync(outside, "private");
  symlinkSync(outside, path.join(dir, "link.txt"));
  const f = await fakes();
  const dev = await f.start({ dir });
  const ask = (options) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port: dev.port, ...options }, (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode));
        })
        .on("error", reject);
    });
  try {
    assert.equal(await ask({ path: "/index.html" }), 200);
    assert.equal(await ask({ path: "/.env" }), 404);
    assert.equal(await ask({ path: "/.git/config" }), 404);
    assert.equal(await ask({ path: "/link.txt" }), 404);
    // A malformed address is refused, and the server is still there for the next request.
    assert.equal(await ask({ path: "/%E0%A4%A" }), 400);
    // A page of another site that renamed itself to this address (DNS rebinding) gets nothing.
    assert.equal(await ask({ path: "/index.html", headers: { host: "rebind.example:80" } }), 403);
    // Another machine on the network: neither the TV nor this computer.
    assert.equal(await ask({ path: "/index.html", localAddress: "127.0.0.2" }), 403);
    assert.equal(await ask({ path: "/index.html" }), 200);
  } finally {
    dev.close();
    f.close();
  }
});

test("twenty saves at once are one reload", async () => {
  const f = await fakes();
  const dev = await f.start();
  const events = [];
  const request = http.get(dev.url + "/__tizenshelf/reload", (response) => {
    response.on("data", (chunk) => events.push(chunk.toString()));
  });
  try {
    await wait(50);
    for (let i = 0; i < 20; i += 1) {
      f.watcher.change();
      await wait(5);
    }
    await wait(500);
    assert.equal(dev.reloads(), 1);
    assert.equal(events.filter((e) => e.includes("data: reload")).length, 1);
    f.watcher.change();
    await wait(450);
    assert.equal(dev.reloads(), 2);
  } finally {
    request.destroy();
    dev.close();
    f.close();
  }
});

test("a TV that never fetches the first file gets the port named, and nothing hangs", async () => {
  const f = await fakes();
  const out = [];
  const dev = await f.start({ firstFetchMs: 40 }, (l) => out.push(l));
  try {
    await wait(150);
    assert.ok(
      out.some((l) => l.includes("allow TCP port " + dev.port) && l.includes("firewall")),
      out.join("\n")
    );
  } finally {
    dev.close();
    f.close();
  }
});

test("a refusal and a failed install end the command in words", async () => {
  for (const [change, message] of [
    [{ jobs: [{ state: "failed", code: "INSTALL_STAGING_FAILED" }] }, /free some space/],
    [{ jobs: [{ state: "failed", code: "ODD" }] }, /refused \(ODD\)/],
    [{ jobs: [{ state: "gone" }] }, /was removed/],
    [
      { refuse: [400, { code: "DEV_URL_OTHER", args: { address: "192.0.2.9" } }] },
      /sees this computer at 192\.0\.2\.9/
    ]
  ]) {
    const f = await fakes(change);
    await assert.rejects(f.start(), message);
    assert.equal(f.watcher.closed, true);
    f.close();
  }
});

test("a site mod is not run", async () => {
  const f = await fakes();
  const dir = moduleDir({
    "package.json": JSON.stringify({
      name: "m",
      appName: "M",
      version: "1.0.0",
      packageType: "mods",
      websiteURL: "https://example.com",
      main: "main.js"
    })
  });
  await assert.rejects(f.start({ dir }), /runs app modules/);
  f.close();
});

const post = (url, body) => fetch(url, { method: "POST", body: JSON.stringify(body) });

test("what the app logs is printed here and sent to the TV", async () => {
  const f = await fakes();
  const out = [];
  const dev = await f.start({}, (l) => out.push(l));
  try {
    const lines = [
      { level: "error", text: "a\u001b[2Jb" },
      { level: "x", text: "c" }
    ];
    assert.equal((await post(dev.url + "/__tizenshelf/log", lines)).status, 200);
    assert.deepEqual(out.slice(-2), ["[error] a [2Jb", "[log] c"]);
    await wait(50);
    const sent = f.bodies("POST /computer/log")[0];
    assert.deepEqual([sent.id, sent.lines.length], ["dev-demo-app", 2]);
    assert.equal((await post(dev.url + "/__tizenshelf/log", 7)).status, 400);
  } finally {
    dev.close();
    f.close();
  }
});

test("the page's client sends console lines, errors and keys", async () => {
  const f = await fakes();
  const dev = await f.start();
  const sent = [];
  const heard = {};
  class XMLHttpRequest {
    open() {}
    setRequestHeader() {}
    send(body) {
      sent.push(...JSON.parse(body));
    }
  }
  try {
    const { text } = await get(dev.url + "/__tizenshelf/reload.js");
    const page = {
      XMLHttpRequest,
      EventSource: class {},
      console: { log() {}, info() {}, warn() {}, error() {} },
      location: { pathname: "/index.html" },
      setTimeout: (run) => setTimeout(run, 0),
      window: { addEventListener: (type, run) => (heard[type] = run) }
    };
    vm.runInNewContext(text, page);
    page.console.warn("n", { a: 1 });
    heard.keydown({ keyCode: 10009 });
    heard.error({ message: "x is not defined", filename: "http://192.0.2.9/a.js", lineno: 3 });
    await wait(20);
    assert.deepEqual(
      sent.map((line) => line.level + " " + line.text),
      ["start index.html", 'warn n {"a":1}', "key 10009", "error x is not defined (a.js:3)"]
    );
  } finally {
    dev.close();
    f.close();
  }
});

test("a .wgt goes to the TV again when it changes", async () => {
  const { zip } = createRequire(import.meta.url)("@tizenshelf/core");
  const config =
    '<widget xmlns="http://www.w3.org/ns/widgets" id="http://a.example/x" version="1.0.0">' +
    '<content src="app/main.html"/></widget>';
  const file = path.join(tempDir(), "Demo.wgt");
  const write = () =>
    writeFileSync(
      file,
      zip.writeZip([
        { name: "config.xml", data: Buffer.from(config) },
        { name: "app/main.html", data: Buffer.from('<head><script src="a.js"></script>') }
      ])
    );
  write();
  const f = await fakes();
  delete f.deps.watch;
  const out = [];
  let stop;
  const stopped = new Promise((resolve) => (stop = resolve));
  const run = devCommand([file, "--tv", f.address, "--code", "K7QF"], (l) => out.push(l), {
    ...f.deps,
    stop: stopped
  });
  try {
    await wait(300);
    const files = new Map(
      zip
        .readZip(f.bodies("POST /computer/widget")[0])
        .map((entry) => [entry.name, zip.inflateEntry(entry).toString()])
    );
    assert.equal(
      files.get("app/main.html"),
      '<head><script src="../tizenshelf-log.js"></script><script src="a.js"></script>'
    );
    assert.match(files.get("tizenshelf-log.js"), /http:\/\/127\.0\.0\.1:\d+\/__tizenshelf\/log/);
    write();
    await wait(1500);
    assert.equal(f.bodies("POST /computer/widget").length, 2);
  } finally {
    stop();
    assert.equal(await run, 0);
    f.close();
  }
  assert.ok(out.includes("installed; it opens on the TV"));
});

test("a --port that is no port number is refused in words", async () => {
  // (no address to look at: the test never reaches a network)
  const deps = { addresses: () => [] };
  for (const port of ["80a", "65536", "-1"]) {
    await assert.rejects(
      devCommand([moduleDir(), "--port", port], () => {}, deps),
      /--port takes a number from 0 to 65535/
    );
  }
});
