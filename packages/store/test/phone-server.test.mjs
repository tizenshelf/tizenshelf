import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const {
  startPhoneServer,
  lanAddress,
  CODE_TTL_MS,
  PHONE_PORT
} = require("../build/service/phone-server.js");

async function start(extra = {}) {
  const widgetDir = tempDir("os-phone-");
  mkdirSync(path.join(widgetDir, "phone"));
  writeFileSync(path.join(widgetDir, "phone", "index.html"), "<p>phone</p>");
  let clock = 1000000;
  const installs = [];
  const listeners = [];
  const phone = startPhoneServer({
    widgetDir,
    address: "127.0.0.1",
    port: 0,
    now: () => clock,
    state: () => ({
      apps: [{ entryId: "demo-app", status: "installed", version: "1.0.0", counter: 7 }],
      queue: [],
      catalog: { entries: [{ id: "demo-app" }], fetchedAt: "x" },
      settings: { language: "en" },
      certificate: { present: true }
    }),
    subscribe: (listener) => {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    },
    install: async (id) => {
      installs.push(id);
      if (id === "taken-app") throw Object.assign(new Error("x"), { code: "JOB_RUNNING" });
    },
    log: () => {},
    ...extra
  });
  assert.equal(await phone.ready, true);
  const base = new URL(phone.url);
  return { phone, base, installs, listeners, tick: (ms) => (clock += ms) };
}

function call(ctx, { method = "GET", route = "", cookie, body, headers = {}, raw, from }) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        localAddress: from,
        port: ctx.phone.port,
        path: raw ?? ctx.base.pathname + route,
        method,
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }
      },
      (response) => {
        const chunks = [];
        response.on("data", (c) => chunks.push(c));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({ status: response.statusCode, headers: response.headers, text, json });
        });
      }
    );
    request.on("error", reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const pairWith = (ctx, code) => call(ctx, { method: "POST", route: "pair", body: { code } });
async function paired(ctx) {
  const reply = await pairWith(ctx, ctx.phone.code);
  assert.equal(reply.status, 200);
  return reply.headers["set-cookie"][0].split(";")[0];
}

test("the code uses the allowed alphabet and the url holds a random path and the tv address", async () => {
  const ctx = await start();
  assert.match(ctx.phone.code, /^[A-HJ-NP-Z2-9]{4}$/);
  assert.match(ctx.phone.url, /^http:\/\/127\.0\.0\.1:\d+\/p\/[0-9a-f]{16}\/$/);
  const other = await start();
  assert.notEqual(other.phone.url.split("/p/")[1], ctx.phone.url.split("/p/")[1]);
  assert.equal((await call(ctx, { raw: "/p/0000000000000000/" })).status, 404);
  assert.equal((await call(ctx, { raw: "/" })).status, 404);
  ctx.phone.close();
  other.phone.close();
});

test("serves the page files without a session and nothing else", async () => {
  const ctx = await start();
  const page = await call(ctx, {});
  assert.equal(page.status, 200);
  assert.match(page.headers["content-security-policy"], /default-src 'none'/);
  assert.equal((await call(ctx, { route: "../../etc/passwd" })).status, 401);
  assert.equal((await call(ctx, { route: "phone.js" })).status, 404); // listed but not built here
  ctx.phone.close();
});

test("a code pairs once; the old code and a second phone's reuse fail (Review Focus 1)", async () => {
  const ctx = await start();
  const first = ctx.phone.code;
  const cookie = await paired(ctx);
  assert.match(cookie, /^os_phone=[0-9a-f]{32}$/);
  assert.equal(ctx.phone.paired, 1);
  assert.notEqual(ctx.phone.code, first);
  assert.equal((await pairWith(ctx, first)).status, 403);
  assert.equal((await pairWith(ctx, ctx.phone.code.toLowerCase())).status, 200);
  assert.equal(ctx.phone.paired, 2);
  ctx.phone.close();
});

test("the cookie is HttpOnly and SameSite=Strict, scoped to the path", async () => {
  const ctx = await start();
  const reply = await pairWith(ctx, ctx.phone.code);
  const header = reply.headers["set-cookie"][0];
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  assert.ok(header.includes("Path=" + ctx.base.pathname));
  ctx.phone.close();
});

test("a code expires after ten minutes and a new one is shown", async () => {
  const ctx = await start();
  const old = ctx.phone.code;
  ctx.tick(CODE_TTL_MS - 1);
  assert.equal(ctx.phone.code, old);
  ctx.tick(1);
  const fresh = ctx.phone.code;
  assert.equal((await pairWith(ctx, old === fresh ? "ZZZZ" : old)).status, 403);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("five wrong codes lock that address for a minute, even for the right code", async () => {
  const ctx = await start();
  for (let i = 0; i < 5; i += 1) assert.equal((await pairWith(ctx, "ZZZZ")).status, 403);
  const locked = await pairWith(ctx, ctx.phone.code);
  assert.equal(locked.status, 429);
  assert.equal(locked.headers["retry-after"], "60");
  ctx.tick(60 * 1000);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("wrong codes from many addresses lock pairing for everyone for a minute", async () => {
  const ctx = await start();
  // Four wrong codes from each of five addresses: no address is locked, but the network is guessing.
  for (let host = 2; host <= 6; host += 1) {
    for (let i = 0; i < 4; i += 1) {
      const reply = await call(ctx, {
        method: "POST",
        route: "pair",
        body: { code: "ZZZZ" },
        from: "127.0.0." + String(host)
      });
      assert.equal(reply.status, 403);
    }
  }
  const locked = await call(ctx, {
    method: "POST",
    route: "pair",
    body: { code: ctx.phone.code },
    from: "127.0.0.9"
  });
  assert.equal(locked.status, 429);
  ctx.tick(60 * 1000);
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("wrong codes older than a minute do not add up", async () => {
  const ctx = await start();
  for (let i = 0; i < 4; i += 1) await pairWith(ctx, "ZZZZ");
  ctx.tick(61 * 1000);
  for (let i = 0; i < 4; i += 1) await pairWith(ctx, "ZZZZ");
  assert.equal((await pairWith(ctx, ctx.phone.code)).status, 200);
  ctx.phone.close();
});

test("everything but the page and pairing needs the session", async () => {
  const ctx = await start();
  for (const route of ["state", "events", "backup"]) {
    assert.equal((await call(ctx, { route })).status, 401, route);
  }
  assert.equal((await call(ctx, { method: "POST", route: "install", body: {} })).status, 401);
  assert.equal(
    (await call(ctx, { route: "state", cookie: "os_phone=" + "0".repeat(32) })).status,
    401
  );
  ctx.phone.close();
});

test("state is trimmed: no settings, certificate or install counters", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const reply = await call(ctx, { route: "state", cookie });
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.json).sort(), ["apps", "backup", "catalog", "icons", "queue"]);
  assert.deepEqual(reply.json.icons, {});
  assert.deepEqual(reply.json.apps[0], {
    entryId: "demo-app",
    status: "installed",
    version: "1.0.0",
    updateVersion: null
  });
  assert.deepEqual(reply.json.catalog, { entries: [{ id: "demo-app" }] });
  ctx.phone.close();
});

test("install is queued by entry id; bad ids and a running job are refused", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const post = (body) => call(ctx, { method: "POST", route: "install", cookie, body });
  assert.equal((await post({ entryId: "demo-app" })).status, 200);
  assert.deepEqual(ctx.installs, ["demo-app"]);
  assert.equal((await post({ entryId: "../x" })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ entryId: "taken-app" })).status, 409);
  ctx.phone.close();
});

test("undo, remove, update, policy, settings and the store's own api have no route", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  for (const route of [
    "undo",
    "remove",
    "update",
    "update-all",
    "policy",
    "settings",
    "health",
    "catalog/refresh"
  ]) {
    for (const method of ["GET", "POST"]) {
      const reply = await call(ctx, {
        method,
        route,
        cookie,
        body: method === "POST" ? { entryId: "demo-app" } : undefined
      });
      assert.equal(reply.status, 404, method + " " + route);
    }
  }
  assert.deepEqual(ctx.installs, []);
  ctx.phone.close();
});

test("the backup downloads once after the tv arms it, then is gone", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  assert.equal((await call(ctx, { route: "backup", cookie })).status, 404);
  ctx.phone.armBackup(Buffer.from("sealed"));
  assert.equal((await call(ctx, { route: "state", cookie })).json.backup, true);
  const download = await call(ctx, { route: "backup", cookie });
  assert.equal(download.status, 200);
  assert.equal(download.text, "sealed");
  assert.match(download.headers["content-disposition"], /attachment/);
  assert.equal((await call(ctx, { route: "backup", cookie })).status, 404);
  assert.equal((await call(ctx, { route: "state", cookie })).json.backup, false);
  ctx.phone.close();
});

test("queue events stream to a paired phone; other event types do not", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  const seen = await new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: ctx.phone.port,
        path: ctx.base.pathname + "events",
        headers: { Cookie: cookie }
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += chunk;
          if (text.includes("event: queue")) {
            request.destroy();
            resolve(text);
          }
        });
        setTimeout(() => {
          ctx.listeners.forEach((l) => {
            l({ type: "notice", data: { secret: 1 } });
            l({ type: "queue", data: { entryId: "demo-app", step: "queued" } });
          });
        }, 30);
      }
    );
    request.on("error", reject);
    request.end();
  });
  assert.match(seen, /event: queue\ndata: \{"entryId":"demo-app","step":"queued"\}/);
  assert.doesNotMatch(seen, /secret/);
  ctx.phone.close();
});

test("a foreign origin or host is refused, even with a session", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  assert.equal(
    (await call(ctx, { route: "state", cookie, headers: { Origin: "http://evil.example" } }))
      .status,
    404
  );
  assert.equal(
    (await call(ctx, { route: "state", cookie, headers: { Host: "evil.example" } })).status,
    404
  );
  ctx.phone.close();
});

test("lanAddress skips loopback and picks the first IPv4", () => {
  assert.equal(
    lanAddress({
      lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
      eth0: [
        { address: "fe80::1", family: "IPv6", internal: false },
        { address: "192.0.2.10", family: "IPv4", internal: false }
      ]
    }),
    "192.0.2.10"
  );
  assert.equal(lanAddress({}), null);
  // An interface without addresses, and the numeric family older Nodes report.
  assert.equal(
    lanAddress({ wlan0: undefined, eth1: [{ address: "192.0.2.11", family: 4, internal: false }] }),
    "192.0.2.11"
  );
});

test("a paired phone gets the kept icons by their hash, and nothing else by that route", async () => {
  const sha = "e".repeat(64);
  const ctx = await start({ icon: (hash) => (hash === sha ? Buffer.from("png") : null) });
  assert.equal((await call(ctx, { route: "icon/" + sha })).status, 401);
  const cookie = await paired(ctx);
  const reply = await call(ctx, { route: "icon/" + sha, cookie });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers["content-type"], "image/png");
  for (const route of ["icon/" + "f".repeat(64), "icon/../state", "icon/" + sha.toUpperCase()]) {
    assert.equal((await call(ctx, { route, cookie })).status, 404, route);
  }
  ctx.phone.close();
});

test("a TV without a network has no phone page, and one whose port is taken says so", async () => {
  const logs = [];
  const real = os.networkInterfaces;
  os.networkInterfaces = () => ({ lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }] });
  try {
    const none = startPhoneServer({
      widgetDir: tempDir("os-phone-"),
      now: () => 0,
      state: () => ({}),
      subscribe: () => () => undefined,
      install: async () => {},
      log: (event) => logs.push(event)
    });
    assert.equal(none, null);
    assert.deepEqual(logs, ["phone-no-network"]);
  } finally {
    os.networkInterfaces = real;
  }
  const ctx = await start();
  const taken = startPhoneServer({
    widgetDir: tempDir("os-phone-"),
    address: "127.0.0.1",
    port: ctx.phone.port,
    now: () => 0,
    state: () => ({}),
    subscribe: () => () => undefined,
    install: async () => {},
    log: (event, detail) => logs.push([event, detail])
  });
  assert.equal(taken.url, "", "no address before it listens");
  assert.equal(await taken.ready, false);
  assert.deepEqual(logs.at(-1), ["phone-server-failed", "EADDRINUSE"]);
  assert.equal(taken.port, 0);
  // Without a port it takes the phone page's own, when it is free.
  const own = startPhoneServer({
    widgetDir: tempDir("os-phone-"),
    address: "127.0.0.1",
    now: () => 0,
    state: () => ({}),
    subscribe: () => () => undefined,
    install: async () => {},
    log: (event, detail) => logs.push([event, detail])
  });
  if (await own.ready) assert.equal(own.port, PHONE_PORT);
  else assert.deepEqual(logs.at(-1), ["phone-server-failed", "EADDRINUSE"]);
  own.close();
  ctx.phone.close();
  assert.equal(ctx.phone.url, "");
});

test("a pairing body that is too large, not an object or empty is refused, and so is a code that is not text", async () => {
  const ctx = await start();
  const pair = (body) => call(ctx, { method: "POST", route: "pair", body });
  assert.equal((await pair(["ABCD"])).status, 400);
  assert.equal((await pair({ code: 1234 })).status, 403);
  assert.equal((await call(ctx, { method: "POST", route: "pair" })).status, 403);
  const large = await pair({ code: "x".repeat(20000) }).catch((error) => ({ status: error.code }));
  assert.ok([400, "ECONNRESET", "EPIPE"].includes(large.status), String(large.status));
  // A phone that hangs up in the middle of its body pairs nothing.
  await new Promise((resolve) => {
    const request = http.request({
      host: "127.0.0.1",
      port: ctx.phone.port,
      path: ctx.base.pathname + "pair",
      method: "POST",
      headers: { "Content-Length": "100" }
    });
    request.on("error", () => resolve());
    request.write('{"code":');
    setTimeout(() => request.destroy(), 50);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(ctx.phone.paired, 0);
  ctx.phone.close();
});

test("a store state with parts missing reads as empty lists for the phone", async () => {
  let state = null;
  const ctx = await start({ state: () => state });
  const cookie = await paired(ctx);
  assert.deepEqual((await call(ctx, { route: "state", cookie })).json, {
    apps: [],
    queue: [],
    catalog: null,
    icons: {},
    backup: false
  });
  state = {
    apps: [{ entryId: "a-app", status: "installed", version: "1", updateVersion: "2" }],
    catalog: {}
  };
  const view = (await call(ctx, { route: "state", cookie })).json;
  assert.equal(view.apps[0].updateVersion, "2");
  assert.deepEqual(view.catalog, { entries: [] });
  state = { icons: { "a-app": "e".repeat(64) } };
  assert.deepEqual((await call(ctx, { route: "state", cookie })).json.icons, {
    "a-app": "e".repeat(64)
  });
  ctx.phone.close();
});

test("install and dev install failures map to the phone's status codes", async () => {
  const ctx = await start({
    install: async (id) => {
      if (id === "odd-app") throw "not an error";
      if (id === "gone-app") throw Object.assign(new Error("x"), { code: "UNKNOWN_ENTRY" });
    },
    devInstall: async (body) => {
      if (body.id === "busy") throw Object.assign(new Error("x"), { code: "JOB_RUNNING" });
      if (body.id === "odd") throw "not an error";
      if (body.id === "Bad Id") throw Object.assign(new Error("x"), { code: "BAD_REQUEST" });
    }
  });
  const cookie = await paired(ctx);
  const post = (route, body) => call(ctx, { method: "POST", route, cookie, body });
  assert.deepEqual([(await post("install", { entryId: "odd-app" })).status], [500]);
  const gone = await post("install", { entryId: "gone-app" });
  assert.deepEqual([gone.status, gone.json], [400, { code: "UNKNOWN_ENTRY" }]);
  const devUrl = "http://127.0.0.1:4567";
  assert.equal((await post("dev/install", { id: "busy", devUrl })).status, 409);
  assert.equal((await post("dev/install", { id: "odd", devUrl })).status, 500);
  assert.equal((await post("dev/install", { id: "Bad Id", devUrl })).status, 400);
  assert.equal((await post("dev/install", { id: "fine", devUrl })).status, 200);
  // Only a dev server on the machine that asks; the checks of the body itself answer 400.
  assert.equal(
    (await post("dev/install", { id: "fine", devUrl: "http://192.0.2.1:4567" })).status,
    400
  );
  assert.equal((await post("dev/install", { id: "fine", devUrl: 4567 })).status, 400);
  ctx.phone.close();
});

test("a dev install is refused while the TV does not allow one", async () => {
  const ctx = await start({ devInstall: async () => undefined, devAllowed: () => false });
  const cookie = await paired(ctx);
  const refused = await call(ctx, {
    method: "POST",
    route: "dev/install",
    cookie,
    body: { id: "fine", devUrl: "http://127.0.0.1:4567" }
  });
  assert.deepEqual([refused.status, refused.json], [403, { code: "DEV_CLOSED" }]);
  ctx.phone.close();
});

test("without kept pictures a paired phone gets no icon, and a route it does not know is 404", async () => {
  const ctx = await start();
  const cookie = await paired(ctx);
  assert.equal((await call(ctx, { route: "icon/" + "e".repeat(64), cookie })).status, 404);
  const unknown = await call(ctx, { method: "DELETE", route: "state", cookie });
  assert.deepEqual([unknown.status, unknown.json], [404, { code: "NOT_FOUND" }]);
  ctx.phone.close();
});

test("the phone's event stream sends a keepalive comment and ends when the page closes", async () => {
  const realSetInterval = globalThis.setInterval;
  const pings = [];
  globalThis.setInterval = (fn, ms, ...rest) =>
    ms === 15000
      ? (pings.push(fn), realSetInterval(() => {}, 1e9))
      : realSetInterval(fn, ms, ...rest);
  const ctx = await start();
  try {
    const cookie = await paired(ctx);
    const text = await new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: "127.0.0.1",
          port: ctx.phone.port,
          path: ctx.base.pathname + "events",
          headers: { Cookie: cookie }
        },
        (response) => {
          let seen = "";
          response.on("data", (chunk) => {
            seen += chunk;
            if (seen.includes(": ping") && pings.length === 1) ctx.phone.close();
            else if (pings.length === 1) pings[0]();
          });
          response.on("end", () => resolve(seen));
        }
      );
      request.on("error", reject);
      request.end();
    });
    assert.match(text, /: ready\n\n: ping\n\n/);
  } finally {
    globalThis.setInterval = realSetInterval;
    ctx.phone.close();
  }
});

test("a phone page closed before it listens lets its port go", async () => {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const phone = startPhoneServer({
    widgetDir: tempDir("os-phone-"),
    address: "127.0.0.1",
    port,
    now: () => 0,
    state: () => ({}),
    subscribe: () => () => undefined,
    install: async () => {},
    log: () => {}
  });
  phone.close();
  assert.equal(await phone.ready, false);
  assert.equal(phone.url, "");
  // Once the address lookup is over, the port is free for the next start.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const next = http.createServer();
  await new Promise((resolve, reject) => {
    next.once("error", reject);
    next.listen(port, "127.0.0.1", resolve);
  });
  next.close();
});
