import assert from "node:assert/strict";
import crypto from "node:crypto";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import test from "node:test";
import tls from "node:tls";

const require = createRequire(import.meta.url);
const { httpFetch } = require("../dist/index.js");
const { createRoots } = require("../dist/roots.js");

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

test("a server whose first address does not answer is asked at its next one", async (t) => {
  const server = await serve((request, response) => response.end("hello"));
  // A home whose IPv6 leads nowhere: nobody listens on the first address.
  t.mock.method(dns, "lookup", (name, options, done) => {
    const addresses = [
      { address: "::1", family: 6 },
      { address: "127.0.0.1", family: 4 }
    ];
    if (options.all) done(null, addresses);
    else done(null, addresses[0].address, addresses[0].family);
  });
  const url = server.base.replace("127.0.0.1", "server.test");
  assert.equal((await httpFetch(url, 100)).toString(), "hello");
  await server.close();
});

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
  await assert.rejects(httpFetch(server.base + "/error", 100), { code: "SERVER_ERROR" });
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

test("a slow but steady download outlives the idle limit; a stalled one is cut off at it", async () => {
  // A download takes longer than the idle limit in all, but never goes quiet for that long: it
  // arrives. The real catalog host is far away; the old single deadline cut every large app off.
  const server = await serve((request, response) => {
    if (request.url === "/stall") {
      response.write("start");
      return;
    }
    let pieces = 0;
    const timer = setInterval(() => {
      response.write(Buffer.alloc(1024, 1));
      pieces += 1;
      if (pieces === 8) {
        clearInterval(timer);
        response.end();
      }
    }, 40);
  });
  const data = await httpFetch(server.base + "/steady", 64 * 1024, {
    idleMs: 150,
    timeoutMs: 5000
  });
  assert.equal(data.length, 8 * 1024);
  await assert.rejects(httpFetch(server.base + "/stall", 1000, { idleMs: 100, timeoutMs: 5000 }), {
    code: "FETCH_TIMEOUT",
    message: /Nothing arrived/
  });
  await server.close();
});

test("each piece of a slow download is counted as it arrives", async () => {
  const server = await serve((request, response) => {
    let pieces = 0;
    const timer = setInterval(() => {
      response.write(Buffer.alloc(1000, 1));
      pieces += 1;
      if (pieces === 4) {
        clearInterval(timer);
        response.end();
      }
    }, 30);
  });
  const seen = [];
  const data = await httpFetch(server.base + "/slow", 10000, {
    onBytes: (received) => seen.push(received)
  });
  assert.equal(data.length, 4000);
  assert.ok(seen.length >= 2, "progress before the end");
  assert.equal(seen[seen.length - 1], 4000);
  assert.deepEqual(
    seen,
    [...seen].sort((a, b) => a - b)
  );
  await server.close();
});

// Serves `versions[n]` to the n-th request (the last one after that), cutting the first answer
// off at 80 %; a Range request gets the rest as 206 unless `ignoreRange`.
async function dropping(versions, { ignoreRange = false, ranges = true } = {}) {
  const asked = [];
  const server = await serve((request, response) => {
    const body = versions[Math.min(asked.length, versions.length - 1)];
    asked.push(request.headers.range ?? null);
    const range = /^bytes=(\d+)-$/.exec(request.headers.range ?? "");
    const head = { "content-length": body.length, ...(ranges ? { "accept-ranges": "bytes" } : {}) };
    if (range && !ignoreRange) {
      const from = Number(range[1]);
      response.writeHead(206, {
        ...head,
        "content-length": body.length - from,
        "content-range": `bytes ${from}-${body.length - 1}/${body.length}`
      });
      response.end(body.subarray(from));
      return;
    }
    response.writeHead(200, head);
    if (asked.length > 1) {
      response.end(body);
      return;
    }
    response.write(body.subarray(0, Math.floor(body.length * 0.8)), () =>
      setTimeout(() => response.socket.destroy(), 20)
    );
  });
  return { server, asked };
}

test("a download dropped at 80 % goes on from there once, when the server takes ranges", async () => {
  const body = Buffer.alloc(50000, 7);
  body.write("start");
  const { server, asked } = await dropping([body]);
  const data = await httpFetch(server.base + "/app.wgt", 100000, { resume: true });
  assert.ok(data.equals(body));
  assert.deepEqual(asked, [null, "bytes=40000-"]);
  // without `resume` the drop fails as before
  const again = await dropping([body]);
  await assert.rejects(httpFetch(again.server.base + "/app.wgt", 100000), { code: "FETCH_FAILED" });
  // a server that never said it takes ranges is not asked for one
  const plain = await dropping([body], { ranges: false });
  await assert.rejects(httpFetch(plain.server.base + "/app.wgt", 100000, { resume: true }), {
    code: "FETCH_FAILED"
  });
  assert.equal(plain.asked.length, 1);
  await Promise.all([server.close(), again.server.close(), plain.server.close()]);
});

test("a server that ignores the range starts over; a file changed between tries is not mended", async () => {
  const body = Buffer.alloc(50000, 7);
  const { server, asked } = await dropping([body], { ignoreRange: true });
  const data = await httpFetch(server.base + "/app.wgt", 100000, { resume: true });
  assert.ok(data.equals(body), "the whole file once, nothing appended twice");
  assert.equal(asked.length, 2);
  // the rest of another file: the bytes are what arrived; the caller's hash check judges them
  const other = Buffer.alloc(50000, 9);
  const changed = await dropping([body, other]);
  const mixed = await httpFetch(changed.server.base + "/app.wgt", 100000, { resume: true });
  assert.equal(mixed.length, body.length);
  assert.ok(!mixed.equals(body) && !mixed.equals(other));
  await Promise.all([server.close(), changed.server.close()]);
});

test("a trickle slower than the least speed is cut off; a slow link above it is not", async () => {
  // A mirror sending a byte now and then never goes quiet for the idle limit, and held the
  // one-at-a-time install queue until the size ceiling, for hours with a large app.
  const server = await serve((request, response) => {
    const piece = request.url === "/trickle" ? 1 : 1024;
    let pieces = 0;
    const timer = setInterval(() => {
      response.write(Buffer.alloc(piece, 1));
      pieces += 1;
      if (pieces === 12) {
        clearInterval(timer);
        response.end();
      }
    }, 25);
  });
  const limits = { idleMs: 1000, timeoutMs: 5000, minBytesPerSecond: 2048, rateWindowMs: 100 };
  try {
    // 1 KB every 25 ms is 40 KB/s, above the least speed of 2 KB/s.
    assert.equal((await httpFetch(server.base + "/steady", 64 * 1024, limits)).length, 12 * 1024);
    await assert.rejects(httpFetch(server.base + "/trickle", 64 * 1024, limits), {
      code: "FETCH_TIMEOUT",
      message: /slower than 2048 bytes/
    });
    // A window of a minute by default: a short download is done long before it is judged.
    const quick = await httpFetch(server.base + "/steady", 64 * 1024, { minBytesPerSecond: 1 });
    assert.equal(quick.length, 12 * 1024);
  } finally {
    await server.close();
  }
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

/** A key and a certificate for localhost that it signed itself: the server's and its own root. */
function selfSigned() {
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts.map((part) => Buffer.from(part)));
    const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
    return Buffer.concat([Buffer.from([tag, ...size]), body]);
  };
  const seq = (...parts) => der(0x30, ...parts);
  const oid = (hex) => der(0x06, Buffer.from(hex, "hex"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaSha256 = seq(oid("2a8648ce3d040302"));
  const name = seq(der(0x31, seq(oid("550403"), der(0x0c, "localhost"))));
  const altName = seq(oid("551d11"), der(0x04, seq(der(0x82, "localhost"))));
  const body = seq(
    der(0xa0, der(0x02, [2])),
    der(0x02, [1]),
    ecdsaSha256,
    name,
    seq(der(0x17, "200101000000Z"), der(0x17, "491231235959Z")),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, seq(altName))
  );
  const signature = der(0x03, [0], crypto.sign("sha256", body, privateKey));
  const text = seq(body, ecdsaSha256, signature).toString("base64");
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }),
    cert: `-----BEGIN CERTIFICATE-----\n${text}\n-----END CERTIFICATE-----`
  };
}

test("a server with a root that Node does not know is reached with the roots a program brings", async (t) => {
  const own = selfSigned();
  let asked = 0;
  const server = https.createServer(own, (request, response) => {
    asked += 1;
    if (request.url === "/moved") response.writeHead(302, { location: "/file" });
    response.end("file");
  });
  let connections = 0;
  server.on("connection", () => (connections += 1));
  await new Promise((resolve) => server.listen(0, "localhost", resolve));
  t.after(() => server.close());
  const url = `https://localhost:${server.address().port}`;
  const get = (roots) => httpFetch(url + "/moved", 100, { roots }).then(String);
  let reads = 0;
  const bring = (pem) => () => ((reads += 1), pem);

  await assert.rejects(get(undefined), { code: "FETCH_FAILED" });
  // Node 4 without any to bring: nothing more to try, so the server is asked once.
  connections = 0;
  await assert.rejects(get(createRoots(bring([]), true)), { code: "FETCH_FAILED" });
  assert.equal(connections, 1);
  await assert.rejects(get(createRoots(bring([]), false)), { code: "FETCH_FAILED" });
  await assert.rejects(get(createRoots(bring([selfSigned().cert]), false)), {
    code: "FETCH_FAILED"
  });
  assert.equal(asked, 0);

  // Two at once are both helped, and the certificates are read once for all requests.
  reads = 0;
  const roots = createRoots(bring([own.cert]), false);
  assert.equal(roots.settings(), undefined);
  assert.deepEqual(await Promise.all([get(roots), get(roots)]), ["file", "file"]);
  assert.equal(await get(roots), "file");
  assert.equal(reads, 1);
  // On Node 4 they go with the first request already; without any, its own list serves.
  const old = createRoots(bring([own.cert]), true);
  assert.deepEqual(old.settings().ca, [own.cert]);
  assert.equal(await get(old), "file");
});

test("on Node 4 a certificate without a subject is checked by its alternative names", (t) => {
  assert.equal(createRoots(() => ["PEM"], false).settings(), undefined, "a newer Node reads them");
  const seen = t.mock.method(tls, "checkServerIdentity", () => undefined);
  const { checkServerIdentity } = createRoots(() => ["PEM"], true).settings();
  const checked = (cert) => {
    checkServerIdentity("good.example", cert);
    const [host, given] = seen.mock.calls.at(-1).arguments;
    assert.equal(host, "good.example");
    return given;
  };
  const subjectaltname = "DNS:good.example";
  assert.deepEqual(checked({ subjectaltname }), { subjectaltname, subject: { CN: "" } });
  // Any other certificate reaches Node's own check as it is.
  for (const cert of [{}, { subject: { CN: "a" } }, { subject: { CN: "a" }, subjectaltname }]) {
    assert.equal(checked(cert), cert);
  }
});

test("a response without a status fails", async (t) => {
  t.mock.method(https, "get", (settings, callback) => {
    assert.equal(settings.hostname, "catalog.example.invalid");
    const request = new EventEmitter();
    request.abort = () => {};
    setImmediate(() => callback({ headers: {}, resume: () => {} }));
    return request;
  });
  await assert.rejects(httpFetch("https://catalog.example.invalid/root.json", 100), {
    code: "FETCH_FAILED",
    message: /answered 0/
  });
});

test("a file that has not changed costs an empty answer", async () => {
  const server = await serve((request, response) => {
    if (request.headers["if-none-match"] === '"a"') response.writeHead(304);
    else response.writeHead(200, { etag: '"a"' });
    response.end(request.headers["if-none-match"] ? undefined : "list");
  });
  let etag;
  const told = (headers) => (etag = headers.etag);
  assert.equal((await httpFetch(server.base, 100, { told })).toString(), "list");
  assert.equal(etag, '"a"');
  await assert.rejects(httpFetch(server.base, 100, { etag }), { code: "NOT_MODIFIED" });
  await server.close();
});
