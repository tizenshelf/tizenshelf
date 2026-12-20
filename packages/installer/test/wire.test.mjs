import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { askForStore, productionDeps } = require("../build/wire.js");

test("TizenShelf on the TV is asked for with GET and opened with POST, at one address", async () => {
  const seen = [];
  let reply = (response) => response.end("answer");
  const server = http.createServer((request, response) => {
    seen.push(request.method + " " + request.url);
    reply(response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ask = (open, timeoutMs = 2000) =>
    askForStore("127.0.0.1", open, timeoutMs, server.address().port);
  assert.equal(await ask(false), "answer");
  assert.equal(await ask(true), "answer");
  assert.deepEqual(seen, [
    "GET /api/v2/applications/TizenShelf.App",
    "POST /api/v2/applications/TizenShelf.App"
  ]);
  reply = (response) => response.writeHead(404).end("{}");
  assert.equal(await ask(false), null);
  reply = (response) => response.end("x".repeat(70 * 1024));
  assert.equal(await ask(false), null, "too long");
  // A byte now and then: the whole answer has the time, not each piece.
  const timers = [];
  reply = (response) => timers.push(setInterval(() => response.write("x"), 20));
  assert.equal(await ask(false, 200), null, "too slow");
  timers.forEach(clearInterval);
  server.closeAllConnections();
  server.close();
});

test("an address outside the home network is not asked for TizenShelf", async () => {
  const deps = productionDeps(tempDir(), {});
  assert.equal(await deps.askForStore("127.0.0.1", false, 2000), null);
  assert.equal(await deps.askForStore("8.8.8.8", true, 2000), null);
});
