import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { startDev } from "../dist/commands/dev.js";
import { moduleDir } from "./helpers.mjs";

const TV = "192.0.2.7:2792/p/0123456789abcdef";

function fakes({ pairStatus = 200, installStatus = 200 } = {}) {
  const calls = [];
  const watcher = { change: () => {}, closed: false };
  return {
    calls,
    watcher,
    deps: {
      hostAddress: () => "127.0.0.1",
      watch: (_dir, onChange) => {
        watcher.change = onChange;
        return { close: () => (watcher.closed = true) };
      },
      post: async (url, body, cookie) => {
        calls.push({ url, body, cookie });
        return url.endsWith("/pair")
          ? { status: pairStatus, body: null, cookie: "os_phone=abc" }
          : {
              status: installStatus,
              body:
                installStatus === 200
                  ? { ok: true }
                  : { code: installStatus === 403 ? "DEV_CLOSED" : "BAD_REQUEST" }
            };
      }
    }
  };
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

test("pairs with the TV, asks for the dev app and serves the module with the reload client", async () => {
  const f = fakes();
  const out = [];
  const dev = await startDev(
    { dir: moduleDir(), tv: TV, code: "K7F2" },
    (l) => out.push(l),
    f.deps
  );
  try {
    assert.equal(f.calls[0].url, "http://" + TV + "/pair");
    assert.deepEqual(f.calls[0].body, { code: "K7F2" });
    assert.equal(f.calls[1].url, "http://" + TV + "/dev/install");
    assert.equal(f.calls[1].cookie, "os_phone=abc");
    assert.deepEqual(f.calls[1].body, {
      id: "demo-app",
      name: "Demo",
      version: "1.0.0",
      appPath: "index.html",
      keys: [],
      devUrl: dev.url
    });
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
  const dev = await startDev({ dir, tv: TV, code: "K7F2" }, () => {}, fakes().deps);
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
  }
});

test("twenty saves at once are one reload", async () => {
  const f = fakes();
  const dev = await startDev({ dir: moduleDir(), tv: TV, code: "K7F2" }, () => {}, f.deps);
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
  }
});

test("a TV that never fetches the first file gets the port named, and nothing hangs", async () => {
  const f = fakes();
  const out = [];
  const dev = await startDev(
    { dir: moduleDir(), tv: TV, code: "K7F2", firstFetchMs: 40 },
    (l) => out.push(l),
    f.deps
  );
  try {
    await wait(150);
    assert.ok(
      out.some((l) => l.includes("allow TCP port " + dev.port) && l.includes("firewall")),
      out.join("\n")
    );
  } finally {
    dev.close();
  }
});

test("refusals: a wrong code, a TV that says no, a bad address and a site mod", async () => {
  const wrongCode = fakes({ pairStatus: 403 });
  await assert.rejects(
    startDev({ dir: moduleDir(), tv: TV, code: "NOPE" }, () => {}, wrongCode.deps),
    /does not know that code/
  );
  assert.equal(wrongCode.watcher.closed, true);
  const refused = fakes({ installStatus: 400 });
  await assert.rejects(
    startDev({ dir: moduleDir(), tv: TV, code: "K7F2" }, () => {}, refused.deps),
    /did not take the dev app: BAD_REQUEST/
  );
  await assert.rejects(
    startDev(
      { dir: moduleDir(), tv: TV, code: "K7F2" },
      () => {},
      fakes({ installStatus: 403 }).deps
    ),
    /Open Settings > For developers on the TV/
  );
  await assert.rejects(
    startDev({ dir: moduleDir(), tv: "192.0.2.7", code: "K7F2" }, () => {}, fakes().deps),
    /Settings > For developers shows/
  );
  const mods = moduleDir({
    "package.json": JSON.stringify({
      name: "m",
      appName: "M",
      version: "1.0.0",
      packageType: "mods",
      websiteURL: "https://example.com",
      main: "main.js"
    })
  });
  await assert.rejects(
    startDev({ dir: mods, tv: TV, code: "K7F2" }, () => {}, fakes().deps),
    /runs app modules/
  );
});

test("the command pairs over real http, watches with fs.watch and stops on request", async () => {
  const { devCommand } = await import("../dist/commands/dev.js");
  const seen = [];
  const tv = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (c) => chunks.push(c));
    request.on("end", () => {
      seen.push(request.url + " " + Buffer.concat(chunks).toString());
      if (request.url.endsWith("/pair"))
        response.setHeader("Set-Cookie", "os_phone=abc; Path=/; HttpOnly");
      response.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => tv.listen(0, "127.0.0.1", resolve));
  const out = [];
  let stop;
  const stopped = new Promise((resolve) => (stop = resolve));
  try {
    const run = devCommand(
      [
        moduleDir(),
        "--tv",
        `127.0.0.1:${tv.address().port}/p/0123abcd`,
        "--code",
        "K7F2",
        "--host",
        "127.0.0.1"
      ],
      (l) => out.push(l),
      { stop: stopped }
    );
    await wait(200);
    stop();
    assert.equal(await run, 0);
    assert.match(seen[0], /^\/p\/0123abcd\/pair \{"code":"K7F2"\}/);
    assert.match(seen[1], /^\/p\/0123abcd\/dev\/install .*"id":"demo-app"/);
    assert.match(out.join("\n"), /serving .* at http:\/\/127\.0\.0\.1:\d+/);
    await assert.rejects(
      devCommand([moduleDir()], () => {}, {}),
      /dev needs --tv ADDRESS/
    );
  } finally {
    tv.close();
  }
});

test("without --host the computer's own address is looked up", async () => {
  const { startDev } = await import("../dist/commands/dev.js");
  const f = fakes();
  const deps = { ...f.deps, hostAddress: undefined };
  try {
    const dev = await startDev({ dir: moduleDir(), tv: TV, code: "K7F2" }, () => {}, deps);
    assert.match(dev.url, /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/);
    dev.close();
  } catch (error) {
    assert.match(error.message, /No network address/);
  }
});
