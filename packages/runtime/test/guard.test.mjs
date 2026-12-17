import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createGuard } = require("../build/service/guard.js");

// The guard on its own, as the sandbox builds it: a data folder, a module folder, a log.
function guard(hosts = []) {
  const root = tempDir("os-guard-");
  const dataDir = path.join(root, "data");
  const moduleDir = path.join(root, "module");
  mkdirSync(dataDir);
  mkdirSync(moduleDir);
  writeFileSync(path.join(dataDir, "mine.txt"), "data");
  writeFileSync(path.join(moduleDir, "own.txt"), "module");
  const logs = [];
  const servers = [];
  const require_ = createGuard({
    dataDir,
    moduleDir,
    hosts,
    log: (line) => logs.push(line),
    realRequire: require,
    onServer: (server) => servers.push(server)
  });
  return { require: require_, dataDir, moduleDir, logs, servers };
}

const refused = (fn, what) =>
  assert.throws(fn, (error) => error.code === "GUARD_REFUSED" && error.message.includes(what));

test("open flags that are neither text nor a number count as a write", () => {
  const g = guard();
  const fs = g.require("fs");
  refused(() => fs.openSync(path.join(g.moduleDir, "own.txt"), {}), "fs.openSync");
  // In the data folder the guard lets it through, and Node's own check speaks.
  assert.throws(() => fs.openSync(path.join(g.dataDir, "mine.txt"), {}), { name: "TypeError" });
});

test("a read stream opened for writing, or on a descriptor, is refused", () => {
  const g = guard();
  const fs = g.require("fs");
  refused(
    () => fs.createReadStream(path.join(g.moduleDir, "own.txt"), { flags: "a" }),
    "fs.createReadStream"
  );
  refused(() => fs.createReadStream(path.join(g.dataDir, "mine.txt"), { fd: 0 }), "descriptor");
  const stream = fs.createReadStream(path.join(g.moduleDir, "own.txt"));
  stream.destroy();
});

test("the callback and promise forms of open are checked, and their descriptors can be used", async () => {
  const g = guard();
  const fs = g.require("fs");
  const fd = await new Promise((resolve, reject) =>
    fs.open(path.join(g.dataDir, "mine.txt"), "r", (error, value) =>
      error ? reject(error) : resolve(value)
    )
  );
  assert.equal(fs.readSync(fd, Buffer.alloc(4), 0, 4, 0), 4);
  fs.closeSync(fd);
  await assert.rejects(
    new Promise((resolve, reject) =>
      fs.open(path.join(g.dataDir, "missing.txt"), "r", (error) =>
        error ? reject(error) : resolve()
      )
    ),
    { code: "ENOENT" }
  );
  refused(() => fs.readSync(fd, Buffer.alloc(1)), "did not open");
  // Without a callback Node's own check speaks, after the guard's.
  assert.throws(() => fs.open(path.join(g.dataDir, "mine.txt"), "r"), { name: "TypeError" });
  refused(() => fs.open(path.join(g.moduleDir, "own.txt"), "w", () => {}), "fs.open");

  const handle = await fs.promises.open(path.join(g.dataDir, "mine.txt"), "r");
  await handle.close();
  refused(() => fs.promises.open(path.join(g.moduleDir, "own.txt"), "w"), "fs.open " + g.moduleDir);
});

test("fs functions on no list are refused, in fs and fs.promises", () => {
  const g = guard();
  const fs = g.require("fs");
  refused(() => fs.readvSync(0, []), "fs.readvSync");
  refused(() => fs.promises.statfs(g.dataDir), "fs.promises.statfs");
  assert.ok(g.logs.includes("guard: fs.readvSync refused"));
});

test("connections without a host go to the TV itself; a hostname option is checked too", async (t) => {
  const g = guard();
  const net = g.require("net");
  const server = net.createServer((socket) => socket.end("hi"));
  t.after(() => server.close());
  assert.deepEqual(g.servers, [server], "the module's server is tracked so stop() closes it");
  // On every address of this machine: a connection without a host goes to "localhost", which is
  // ::1 or 127.0.0.1 depending on the machine, and a server on "localhost" may take the other one.
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const text = await new Promise((resolve, reject) => {
    const socket = net.connect(port);
    let got = "";
    socket.on("data", (chunk) => (got += chunk));
    socket.on("end", () => resolve(got));
    socket.on("error", reject);
  });
  assert.equal(text, "hi");
  refused(() => net.connect({ hostname: "evil.example", port }), "net.connect to evil.example");
});

test("agent: false is allowed; https defaults to port 443, both as a URL and as options", async (t) => {
  const g = guard();
  const server = http.createServer((request, response) => response.end("ok"));
  t.after(() => server.close());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const body = await new Promise((resolve, reject) =>
    g
      .require("http")
      .get({ host: "127.0.0.1", port: server.address().port, agent: false }, (response) => {
        let got = "";
        response.on("data", (chunk) => (got += chunk));
        response.on("end", () => resolve(got));
      })
      .on("error", reject)
  );
  assert.equal(body, "ok");
  const https = g.require("https");
  refused(() => https.get("https://evil.example/"), "https.get to evil.example");
  refused(() => https.request({ hostname: "evil.example" }), "https.request to evil.example");
  // To the TV itself on the default port: let through to the network, where nothing listens.
  for (const request of [https.get("https://127.0.0.1/"), https.request({ host: "127.0.0.1" })]) {
    const error = await new Promise((resolve) => request.on("error", resolve).end());
    assert.notEqual(error.code, "GUARD_REFUSED");
  }
});

test("name lookups go through to the real resolver", async () => {
  const dns = guard().require("dns");
  const address = await new Promise((resolve, reject) =>
    dns.lookup("localhost", (error, value) => (error ? reject(error) : resolve(value)))
  );
  assert.match(address, /^(127\.0\.0\.1|::1)$/);
});
