import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { probePort, proveToken, startApi } = require("../build/service/api.js");
const { createIconCache } = require("../build/service/icons.js");
const {
  createToken,
  findDataDir,
  loadToken,
  TOKEN_FILE
} = require("../build/service/private-data.js");

function privateDir() {
  const root = tempDir("os-api-");
  mkdirSync(path.join(root, "TizenShelf", "data"), { recursive: true });
  return { root, dir: findDataDir({ roots: [root] }) };
}

function fakeActions(calls) {
  const record =
    (name) =>
    (...args) => {
      calls.push([name, ...args]);
      return Promise.resolve();
    };
  return {
    install: record("install"),
    update: record("update"),
    updateAll: record("updateAll"),
    undo: record("undo"),
    remove: record("remove"),
    setPolicy: record("setPolicy"),
    setSettings: record("setSettings"),
    refreshCatalog: record("refreshCatalog"),
    health: () => Promise.resolve([{ id: "catalog", ok: true, code: "catalog-ok" }])
  };
}

async function start(extra = {}) {
  const { dir } = privateDir();
  createToken(dir);
  const calls = [];
  const listeners = [];
  const api = startApi({
    port: 0,
    token: () => loadToken(dir),
    state: () => ({ apps: [] }),
    subscribe: (listener) => {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    },
    actions: { ...fakeActions(calls), ...extra }
  });
  await api.ready;
  return {
    api,
    dir,
    calls,
    listeners,
    token: () => readFileSync(path.join(dir, TOKEN_FILE), "utf8")
  };
}

function call(api, { method = "GET", route, token, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: api.port,
        path: route,
        method,
        headers: { ...(token ? { "X-TizenShelf-Token": token } : {}), ...headers }
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            text: Buffer.concat(chunks).toString("utf8")
          })
        );
      }
    );
    request.on("error", reject);
    request.end(
      body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body)
    );
  });
}

test("a request needs the token: none or a wrong one gets a bare 403", async () => {
  const { api, token } = await start();
  try {
    for (const given of [undefined, "wrong", token().slice(0, 63), ""]) {
      const result = await call(api, { route: "/state", token: given });
      assert.equal(result.status, 403);
      assert.equal(result.text, "");
    }
    const ok = await call(api, { route: "/state", token: token() });
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.text), { apps: [] });
  } finally {
    api.close();
  }
});

test("a token file that goes missing is replaced and the old token stops working", async () => {
  const { api, dir, token } = await start();
  try {
    const old = token();
    assert.match(old, /^[0-9a-f]{64}$/);
    rmSync(path.join(dir, TOKEN_FILE));
    assert.equal((await call(api, { route: "/state", token: old })).status, 403);
    assert.equal(existsSync(path.join(dir, TOKEN_FILE)), true);
    assert.equal(statSync(path.join(dir, TOKEN_FILE)).mode & 0o777, 0o600);
    assert.notEqual(token(), old);
    assert.equal((await call(api, { route: "/state", token: token() })).status, 200);
  } finally {
    api.close();
  }
});

test("a foreign web origin and a non-loopback host are refused (the token is the real control: every app has a file origin)", async () => {
  const { api, token } = await start();
  try {
    const foreign = await call(api, {
      route: "/state",
      token: token(),
      headers: { Origin: "https://evil.example" }
    });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers["access-control-allow-origin"], undefined);
    for (const origin of ["null", "file://"]) {
      const page = await call(api, {
        route: "/state",
        token: token(),
        headers: { Origin: origin }
      });
      assert.equal(page.status, 200);
      assert.equal(page.headers["access-control-allow-origin"], origin);
    }
    const preflight = await call(api, {
      method: "OPTIONS",
      route: "/install",
      headers: { Origin: "null" }
    });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers["access-control-allow-headers"], /X-TizenShelf-Token/);
    const rebound = await call(api, {
      route: "/state",
      token: token(),
      headers: { Host: "evil.example" }
    });
    assert.equal(rebound.status, 403);
  } finally {
    api.close();
  }
});

test("the api listens on the loopback only", async () => {
  const { api } = await start();
  try {
    // Another address on the same port is free only if the api is bound to 127.0.0.1 alone.
    assert.equal(typeof api.port, "number");
    const probe = await new Promise((resolve) => {
      const other = http.createServer();
      other.once("error", (error) => resolve(error.code));
      other.listen(api.port, "127.0.0.2", () => other.close(() => resolve("free")));
    });
    assert.equal(probe, "free");
  } finally {
    api.close();
  }
});

test("routes call their action and report coded errors", async () => {
  const { api, calls, token } = await start({
    undo: () =>
      Promise.reject(Object.assign(new Error("It is too late."), { code: "UNDO_EXPIRED" })),
    remove: () => Promise.reject(new Error("secret detail")),
    update: () =>
      Promise.reject(Object.assign(new Error("Nothing like it."), { code: "UNKNOWN_ENTRY" }))
  });
  try {
    const post = (route, body) => call(api, { method: "POST", route, token: token(), body });
    assert.equal((await post("/install", { entryId: "tizen-tube" })).status, 200);
    assert.equal((await post("/update-all", {})).status, 200);
    assert.equal((await post("/policy", { entryId: "tizen-tube", policy: "ask" })).status, 200);
    assert.equal((await post("/settings", { quietStart: "23:30" })).status, 200);
    assert.equal((await post("/catalog/refresh")).status, 200);
    assert.deepEqual(calls, [
      ["install", "tizen-tube"],
      ["updateAll"],
      ["setPolicy", "tizen-tube", "ask"],
      ["setSettings", { quietStart: "23:30" }],
      ["refreshCatalog"]
    ]);
    const undo = await post("/undo", { entryId: "tizen-tube" });
    assert.equal(undo.status, 409);
    assert.deepEqual(JSON.parse(undo.text), { code: "UNDO_EXPIRED", message: "It is too late." });
    assert.equal((await post("/update", { entryId: "tizen-tube" })).status, 400);
    const removed = await post("/remove", { entryId: "tizen-tube" });
    assert.equal(removed.status, 500);
    assert.doesNotMatch(removed.text, /secret/);
    assert.equal((await post("/install", { entryId: "No Good" })).status, 400);
    assert.equal((await post("/policy", { entryId: "tizen-tube", policy: "x" })).status, 400);
    assert.equal((await post("/nothing", {})).status, 404);
    const broken = await call(api, {
      method: "POST",
      route: "/install",
      token: token(),
      headers: {}
    });
    assert.equal(broken.status, 400);
    const health = await call(api, { route: "/health", token: token() });
    assert.equal(JSON.parse(health.text)[0].id, "catalog");
    assert.equal((await call(api, { route: "/nothing", token: token() })).status, 404);
  } finally {
    api.close();
  }
});

test("events stream to a client that sends the token as a query, and stop on disconnect", async () => {
  const { api, listeners, token } = await start();
  try {
    const received = await new Promise((resolve, reject) => {
      const request = http.get(
        { host: "127.0.0.1", port: api.port, path: "/events?token=" + token() },
        (response) => {
          assert.equal(response.headers["content-type"], "text/event-stream");
          let text = "";
          response.on("data", (chunk) => {
            text += chunk;
            if (text.includes("event: queue")) {
              request.destroy();
              resolve(text);
            } else if (listeners.length === 1) {
              listeners[0]({ type: "queue", data: { jobs: 1 } });
            }
          });
        }
      );
      request.on("error", (error) => (error.code === "ECONNRESET" ? undefined : reject(error)));
    });
    assert.match(received, /event: queue\ndata: {"jobs":1}\n\n/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(listeners.length, 0);
    const notEvents = await call(api, { route: "/state?token=" + token() });
    assert.equal(notEvents.status, 403);
  } finally {
    api.close();
  }
});

test("the service proves it holds the token before the page sends it anywhere", async () => {
  const { api, token } = await start();
  try {
    const nonce = "ab".repeat(16);
    const answer = await call(api, { route: "/whoami?nonce=" + nonce });
    assert.equal(answer.status, 200);
    assert.equal(JSON.parse(answer.text).proof, proveToken(token(), nonce));
    assert.notEqual(JSON.parse(answer.text).proof, proveToken("0".repeat(64), nonce));
    assert.equal((await call(api, { route: "/whoami?nonce=zz" })).status, 400);
    assert.equal((await call(api, { route: "/whoami" })).status, 400);
    // The proof needs no token, but the host rule still holds.
    assert.equal(
      (await call(api, { route: "/whoami?nonce=" + nonce, headers: { Host: "evil.example" } }))
        .status,
      403
    );
  } finally {
    api.close();
  }
});

test("a twin of the service passes the port probe, an impostor does not", async () => {
  const { api, token } = await start();
  try {
    assert.equal(await probePort(api.port, token()), true);
    assert.equal(await probePort(api.port, "0".repeat(64)), false);
    // Something else that answers HTTP, or nothing at all.
    const impostor = http.createServer((request, response) => response.end('{"proof":"abc"}'));
    await new Promise((resolve) => impostor.listen(0, "127.0.0.1", resolve));
    assert.equal(await probePort(impostor.address().port, token()), false);
    impostor.close();
    const silent = http.createServer(() => {});
    await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const started = Date.now();
    assert.equal(await probePort(silent.address().port, token()), false);
    assert.ok(Date.now() - started < 5000);
    silent.closeAllConnections();
    silent.close();
    const closed = http.createServer();
    await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const free = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    assert.equal(await probePort(free, token()), false);
  } finally {
    api.close();
  }
});

test("a kept icon is served by its hash without the token; nothing else is", async () => {
  const { dir } = privateDir();
  createToken(dir);
  const sha = "e".repeat(64);
  const api = startApi({
    port: 0,
    token: () => loadToken(dir),
    state: () => ({}),
    subscribe: () => () => undefined,
    actions: fakeActions([]),
    icon: (hash) => (hash === sha ? Buffer.from("png bytes") : null)
  });
  await api.ready;
  try {
    const ok = await call(api, { route: "/icon/" + sha });
    assert.equal(ok.status, 200);
    assert.equal(ok.text, "png bytes");
    assert.equal(ok.headers["content-type"], "image/png");
    assert.equal(ok.headers["x-content-type-options"], "nosniff");
    for (const route of ["/icon/" + "f".repeat(64), "/icon/x", "/icon/" + sha + "/x"]) {
      assert.notEqual((await call(api, { route })).status, 200, route);
    }
    const foreign = await call(api, { route: "/icon/" + sha, headers: { Host: "evil.test:1" } });
    assert.equal(foreign.status, 403);
  } finally {
    api.close();
  }
});

test("the page's drawing of a kept picture is kept only with the token, and served as its name says", async () => {
  const { dir } = privateDir();
  createToken(dir);
  // a 256 px PNG's head, as the cache checks a picture
  const pic = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pic);
  pic.write("IHDR", 12, "ascii");
  pic.writeUInt32BE(256, 16);
  pic.writeUInt32BE(256, 20);
  const sha = createHash("sha256").update(pic).digest("hex");
  const icons = createIconCache({
    dir: path.join(dir, "icons"),
    fetch: async () => pic,
    wait: async () => undefined
  });
  await icons.sync([
    { id: "app-a", icon: { url: "https://e.invalid/a", sha256: sha, size: pic.length } }
  ]);
  const api = startApi({
    port: 0,
    token: () => loadToken(dir),
    state: () => ({}),
    subscribe: () => () => undefined,
    actions: fakeActions([]),
    icon: icons.read,
    keepMade: icons.keepMade
  });
  await api.ready;
  const made = () => {
    try {
      return readdirSync(path.join(dir, "icons", "made"));
    } catch {
      return [];
    }
  };
  try {
    const card = "/icon/" + sha + ".card1-logo.png";
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
    // no token or a wrong one: nothing is written
    for (const token of [undefined, "wrong"])
      assert.equal(
        (await call(api, { method: "POST", route: card, token, body: pic })).status,
        403
      );
    assert.deepEqual(made(), []);
    const token = loadToken(dir);
    assert.equal((await call(api, { method: "POST", route: card, token, body: pic })).status, 200);
    const hero = "/icon/" + sha + ".hero1l.jpg";
    assert.equal((await call(api, { method: "POST", route: hero, token, body: jpeg })).status, 200);
    // refused: a name off the list, bytes that are not what the name says, too large
    for (const [route, body] of [
      ["/icon/" + sha + ".card1-logo.jpg", jpeg],
      ["/icon/" + sha + ".lit1.png", jpeg],
      ["/icon/" + "f".repeat(64) + ".lit1.png", pic],
      ["/icon/" + sha + ".lit1.png", Buffer.concat([pic, Buffer.alloc(600 * 1024)])]
    ]) {
      // (a body over the cap is cut off: the connection closes under the sender)
      const answer = await call(api, { method: "POST", route, token, body }).catch(() => null);
      assert.notEqual(answer?.status, 200, route);
    }
    assert.deepEqual(made().sort(), [sha + ".card1-logo.png", sha + ".hero1l.jpg"]);
    // served without the token, as the name says
    const shown = await call(api, { route: card });
    assert.equal(shown.headers["content-type"], "image/png");
    assert.equal(shown.headers["x-content-type-options"], "nosniff");
    assert.equal((await call(api, { route: hero })).headers["content-type"], "image/jpeg");
  } finally {
    api.close();
  }
});

test("the data folder is the first writable one of the TV's layouts, and none off the TV", () => {
  const root = tempDir("os-data-");
  const layout = (name) => path.join(root, name);
  // Missing, a file where the folder should be, read-only, then the usable one.
  mkdirSync(path.join(layout("file"), "TizenShelf"), { recursive: true });
  writeFileSync(path.join(layout("file"), "TizenShelf", "data"), "x");
  mkdirSync(path.join(layout("locked"), "TizenShelf", "data"), { recursive: true });
  chmodSync(path.join(layout("locked"), "TizenShelf", "data"), 0o555);
  mkdirSync(path.join(layout("good"), "TizenShelf", "data"), { recursive: true });
  const roots = ["missing", "file", "locked", "good"].map(layout);
  assert.equal(findDataDir({ roots }), path.join(layout("good"), "TizenShelf", "data"));
  assert.equal(findDataDir({ roots: roots.slice(0, 3) }), null);
  assert.equal(
    findDataDir({ roots, packageId: "Other" }),
    null,
    "another package's folder is not ours"
  );
  // This machine is not a TV: the TV's own paths do not exist here.
  assert.equal(findDataDir(), null);
});

test("a damaged token is replaced by a new one, never by no token", () => {
  const { dir } = privateDir();
  writeFileSync(path.join(dir, TOKEN_FILE), "not-a-token");
  const token = loadToken(dir);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(readFileSync(path.join(dir, TOKEN_FILE), "utf8"), token);
  assert.equal(loadToken(dir), token);
});

test("pin and devtools routes check their body before calling their action", async () => {
  const calls = [];
  const record =
    (name) =>
    (...args) => (calls.push([name, ...args]), Promise.resolve());
  const { api, token } = await start({
    certLock: record("certLock"),
    certUnlock: record("certUnlock"),
    setDevtools: record("setDevtools")
  });
  try {
    const post = (route, body) => call(api, { method: "POST", route, token: token(), body });
    for (const pin of [7, "123", "x".repeat(65)]) {
      assert.equal((await post("/certificate/lock", { pin })).status, 400);
    }
    assert.equal((await post("/certificate/lock", { pin: "1234" })).status, 200);
    assert.equal((await post("/certificate/unlock", { pin: "1234" })).status, 200);
    assert.equal((await post("/dev/devtools", { entryId: "dev-a", on: "yes" })).status, 400);
    assert.equal((await post("/dev/devtools", { entryId: "dev-a", on: true })).status, 200);
    assert.deepEqual(calls, [
      ["certLock", "1234"],
      ["certUnlock", "1234"],
      ["setDevtools", "dev-a", true]
    ]);
  } finally {
    api.close();
  }
});

test("a body that is too large, not an object, or cut off runs no action", async () => {
  const { api, calls, token } = await start();
  try {
    const post = (body) => call(api, { method: "POST", route: "/install", token: token(), body });
    const large = await post({ entryId: "tizen-tube", pad: "x".repeat(17 * 1024) }).catch(
      (error) => ({ status: error.code })
    );
    assert.ok([400, "ECONNRESET", "EPIPE"].includes(large.status), String(large.status));
    assert.equal((await post(["tizen-tube"])).status, 400);
    assert.equal((await post("tizen-tube")).status, 400);
    // The client hangs up in the middle of its body.
    await new Promise((resolve) => {
      const request = http.request({
        host: "127.0.0.1",
        port: api.port,
        path: "/install",
        method: "POST",
        headers: { "X-TizenShelf-Token": token(), "Content-Length": "100" }
      });
      request.on("error", () => resolve());
      request.write('{"entryId":');
      setTimeout(() => request.destroy(), 50);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(calls, []);
  } finally {
    api.close();
  }
});

test("failing tizenbrew and health checks are reported like any action", async () => {
  const { api, token } = await start({
    tizenbrew: () => Promise.reject(Object.assign(new Error("no"), { code: "NOT_AVAILABLE" })),
    health: () => Promise.reject(new Error("sdb is gone"))
  });
  try {
    assert.equal((await call(api, { route: "/tizenbrew", token: token() })).status, 409);
    const health = await call(api, { route: "/health", token: token() });
    assert.equal(health.status, 500);
    assert.doesNotMatch(health.text, /sdb is gone/);
  } finally {
    api.close();
  }
});

test("a request without a Host is refused", async () => {
  const { api } = await start();
  try {
    const answer = await new Promise((resolve, reject) => {
      const socket = net.connect(api.port, "127.0.0.1", () =>
        socket.end("GET /state HTTP/1.0\r\n\r\n")
      );
      let text = "";
      socket.on("data", (chunk) => (text += chunk));
      socket.on("end", () => resolve(text));
      socket.on("error", reject);
    });
    assert.match(answer, /^HTTP\/1\.1 403/);
  } finally {
    api.close();
  }
});

test("the event stream sends a keepalive comment while it is open", async () => {
  const realSetInterval = globalThis.setInterval;
  const pings = [];
  globalThis.setInterval = (fn, ms, ...rest) =>
    ms === 15000
      ? (pings.push(fn), realSetInterval(() => {}, 1e9))
      : realSetInterval(fn, ms, ...rest);
  const { api, token } = await start();
  try {
    const text = await new Promise((resolve, reject) => {
      const request = http.get(
        { host: "127.0.0.1", port: api.port, path: "/events?token=" + token() },
        (response) => {
          let seen = "";
          response.on("data", (chunk) => {
            seen += chunk;
            if (seen.includes(": ping")) {
              request.destroy();
              resolve(seen);
            } else if (pings.length === 1) pings[0]();
          });
        }
      );
      request.on("error", (error) => (error.code === "ECONNRESET" ? undefined : reject(error)));
    });
    assert.match(text, /: ready\n\n: ping\n\n/);
  } finally {
    globalThis.setInterval = realSetInterval;
    api.close();
  }
});

test("a kept screenshot is served as JPEG, and a store without kept pictures serves none", async () => {
  const { dir } = privateDir();
  createToken(dir);
  const sha = "d".repeat(64);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const withIcons = startApi({
    port: 0,
    token: () => loadToken(dir),
    state: () => ({}),
    subscribe: () => () => undefined,
    actions: fakeActions([]),
    icon: () => jpeg
  });
  const without = startApi({
    port: 0,
    token: () => loadToken(dir),
    state: () => ({}),
    subscribe: () => () => undefined,
    actions: fakeActions([])
  });
  await Promise.all([withIcons.ready, without.ready]);
  try {
    const shot = await call(withIcons, { route: "/icon/" + sha });
    assert.equal(shot.headers["content-type"], "image/jpeg");
    assert.equal((await call(without, { route: "/icon/" + sha })).status, 404);
  } finally {
    withIcons.close();
    without.close();
  }
});

test("a port probe answered with something that is not JSON, or cut off, is not a twin", async () => {
  const garbled = http.createServer((request, response) => response.end("hello"));
  const cut = http.createServer((request, response) => {
    response.writeHead(200, { "Content-Length": "100" });
    response.write('{"proof":');
    setTimeout(() => response.socket.destroy(), 20);
  });
  await Promise.all(
    [garbled, cut].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)))
  );
  try {
    assert.equal(await probePort(garbled.address().port, "a".repeat(64)), false);
    assert.equal(await probePort(cut.address().port, "a".repeat(64)), false);
  } finally {
    garbled.close();
    cut.close();
  }
});
