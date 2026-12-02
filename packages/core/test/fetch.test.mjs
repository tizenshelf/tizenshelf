import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { httpFetch } = require("../dist/index.js");

async function serve(handler) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    }
  };
}

test("a small file is returned, a 404 is null, other statuses fail", async () => {
  const server = await serve((request, response) => {
    if (request.url === "/ok") response.end("hello");
    else if (request.url === "/redirect") {
      response.writeHead(302, { location: "/ok" });
      response.end();
    } else if (request.url === "/loop") {
      response.writeHead(302, { location: "/loop" });
      response.end();
    } else if (request.url === "/missing") {
      response.writeHead(404);
      response.end();
    } else {
      response.writeHead(500);
      response.end();
    }
  });
  assert.equal((await httpFetch(server.base + "/ok", 100)).toString(), "hello");
  assert.equal((await httpFetch(server.base + "/redirect", 100)).toString(), "hello");
  // A caller that allows no redirect gets none: the answer is a failure, not the other page.
  await assert.rejects(httpFetch(server.base + "/redirect", 100, { maxRedirects: 0 }), {
    code: "FETCH_FAILED"
  });
  assert.equal(await httpFetch(server.base + "/missing", 100), null);
  await assert.rejects(httpFetch(server.base + "/error", 100), { code: "FETCH_FAILED" });
  await assert.rejects(httpFetch(server.base + "/loop", 100), { code: "FETCH_FAILED" });
  await assert.rejects(httpFetch("ftp://example.invalid/x", 100), { code: "FETCH_FAILED" });
  await server.close();
});

test("the download stops at the byte limit and the rest is never read", async () => {
  let sent = 0;
  let aborted;
  const closed = new Promise((resolve) => (aborted = resolve));
  const server = await serve((request, response) => {
    response.on("close", aborted);
    const chunk = Buffer.alloc(16 * 1024, 1);
    const timer = setInterval(() => {
      if (response.destroyed) return clearInterval(timer);
      sent += chunk.length;
      response.write(chunk);
    }, 1);
  });
  await assert.rejects(httpFetch(server.base + "/endless", 20 * 1024), { code: "TOO_LARGE" });
  await closed;
  assert.ok(sent < 4 * 1024 * 1024, `the server sent ${sent} bytes`);
  await server.close();
});

test("a server that never finishes hits the time limit, and a closed port fails", async () => {
  const server = await serve((request, response) => {
    response.write("start");
  });
  await assert.rejects(httpFetch(server.base + "/slow", 1000, { timeoutMs: 100 }), {
    code: "FETCH_TIMEOUT"
  });
  await server.close();
  // Port 1, not the port just closed: another run may take that one and never answer.
  await assert.rejects(httpFetch("http://127.0.0.1:1/gone", 1000), { code: "FETCH_FAILED" });
});

test("a redirect from https to http is refused before anything is sent in the clear", async (t) => {
  const plain = t.mock.method(http, "get", () => {
    throw new Error("an http request was made");
  });
  t.mock.method(https, "get", (_settings, callback) => {
    const request = new EventEmitter();
    request.abort = () => {};
    setImmediate(() =>
      callback({
        statusCode: 302,
        headers: { location: "http://catalog.example.invalid/root.json" },
        resume: () => {}
      })
    );
    return request;
  });
  await assert.rejects(httpFetch("https://catalog.example.invalid/root.json", 100), {
    code: "FETCH_FAILED"
  });
  assert.equal(plain.mock.callCount(), 0);
});

test("trusted roots go with every https request; a response without a status fails", async (t) => {
  const seen = [];
  t.mock.method(https, "get", (settings, callback) => {
    seen.push(settings);
    const request = new EventEmitter();
    request.abort = () => {};
    setImmediate(() => callback({ headers: {}, resume: () => {} }));
    return request;
  });
  await assert.rejects(
    httpFetch("https://catalog.example.invalid/root.json", 100, { ca: "PEM ROOT" }),
    { code: "FETCH_FAILED", message: /answered 0/ }
  );
  assert.equal(seen[0].ca, "PEM ROOT");
  assert.equal(seen[0].hostname, "catalog.example.invalid");
});
