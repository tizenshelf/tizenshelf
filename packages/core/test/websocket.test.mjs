import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { startServer } from "./ws-server.mjs";

const require = createRequire(import.meta.url);
const { connectWebSocket } = require("../dist/index.js");

function echoServer(extra) {
  return startServer({
    onConnection: (connection) => {
      connection.on("message", (text) => connection.send(text));
      extra?.(connection);
    }
  });
}

const received = (client) =>
  new Promise((resolve) => {
    client.onMessage(resolve);
  });

test("the handshake works and short messages are echoed, masked by the client", async () => {
  let seen;
  const server = await echoServer((connection) => {
    seen = connection;
  });
  const client = await connectWebSocket(server.url);
  const answer = received(client);
  client.send("hello");
  assert.equal(await answer, "hello");
  assert.equal(seen.sawUnmasked, false);
  client.close();
  await server.close();
});

test("messages of 70 KiB, 100 KiB and 700 KiB cross the 16-bit and 64-bit length forms", async () => {
  const server = await echoServer();
  const client = await connectWebSocket(server.url);
  for (const kib of [1, 70, 100, 700]) {
    const text = "é".repeat((kib * 1024) / 2 - 1) + "x".repeat(2);
    const answer = received(client);
    client.send(text);
    const echoed = await answer;
    assert.equal(echoed.length, text.length);
    assert.equal(echoed, text);
  }
  client.close();
  await server.close();
});

test("a message sent in fragments arrives whole", async () => {
  const server = await startServer({
    onConnection: (connection) =>
      connection.on("message", () => connection.sendFragments(["one ", "two ", "three"]))
  });
  const client = await connectWebSocket(server.url);
  const answer = received(client);
  client.send("go");
  assert.equal(await answer, "one two three");
  client.close();
  await server.close();
});

test("a ping is answered with a pong carrying the same bytes", async () => {
  let pong;
  const server = await startServer({
    onConnection: (connection) => {
      pong = new Promise((resolve) => connection.on("pong", resolve));
      connection.ping("are you there");
    }
  });
  const client = await connectWebSocket(server.url);
  assert.equal(await pong, "are you there");
  client.close();
  await server.close();
});

test("closing sends a close frame and the close handler runs once", async () => {
  let serverSawClose;
  const server = await startServer({
    onConnection: (connection) => {
      serverSawClose = new Promise((resolve) => connection.on("close", resolve));
    }
  });
  const client = await connectWebSocket(server.url);
  let closes = 0;
  const closed = new Promise((resolve) =>
    client.onClose(() => {
      closes += 1;
      resolve();
    })
  );
  client.close();
  client.close();
  await serverSawClose;
  await closed;
  assert.equal(closes, 1);
  assert.equal(client.send("late"), false);
  await server.close();
});

test("a server that closes first ends the client's connection", async () => {
  const server = await startServer({ onConnection: (connection) => connection.close() });
  const client = await connectWebSocket(server.url);
  await new Promise((resolve) => client.onClose(resolve));
  await server.close();
});

test("a wrong Sec-WebSocket-Accept, a plain HTTP answer and other addresses are refused", async () => {
  const bad = await startServer({ badAccept: true });
  await assert.rejects(connectWebSocket(bad.url), { code: "WS_HANDSHAKE" });
  await bad.close();
  await assert.rejects(connectWebSocket("wss://127.0.0.1:1/"), { code: "WS_HANDSHAKE" });
  await assert.rejects(connectWebSocket("http://127.0.0.1:1/"), { code: "WS_HANDSHAKE" });
  await assert.rejects(connectWebSocket("ws://127.0.0.1:1/"), { code: "WS_CONNECT" });
  const http = await import("node:http");
  const plain = http.createServer((request, response) => response.end("no"));
  await new Promise((resolve) => plain.listen(0, "127.0.0.1", resolve));
  await assert.rejects(connectWebSocket(`ws://127.0.0.1:${plain.address().port}/`), {
    code: "WS_HANDSHAKE"
  });
  plain.close();
});

test("a silent server times the handshake out", async () => {
  const net = await import("node:net");
  const silent = net.createServer(() => undefined);
  await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
  await assert.rejects(
    connectWebSocket(`ws://127.0.0.1:${silent.address().port}/`, { timeoutMs: 100 }),
    { code: "WS_TIMEOUT" }
  );
  silent.close();
});

test("a frame announcing more than 16 MiB closes the connection with WS_TOO_LARGE", async () => {
  let connection;
  const server = await startServer({
    onConnection: (value) => {
      connection = value;
    }
  });
  const client = await connectWebSocket(server.url);
  const failure = new Promise((resolve) => client.onError(resolve));
  const closed = new Promise((resolve) => client.onClose(resolve));
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(20 * 1024 * 1024), 2);
  connection.sendRaw(header);
  assert.equal((await failure).code, "WS_TOO_LARGE");
  await closed;
  const huge = Buffer.alloc(10);
  huge[0] = 0x81;
  huge[1] = 127;
  huge.writeBigUInt64BE(2n ** 40n, 2);
  const second = await connectWebSocket(server.url);
  const failed = new Promise((resolve) => second.onError(resolve));
  connection.sendRaw(huge);
  assert.equal((await failed).code, "WS_TOO_LARGE");
  await server.close();
});

test("an unknown frame type is a protocol error, and sending above 16 MiB is refused", async () => {
  let connection;
  const server = await startServer({
    onConnection: (value) => {
      connection = value;
    }
  });
  const client = await connectWebSocket(server.url);
  const failure = new Promise((resolve) => client.onError(resolve));
  connection.sendRaw(Buffer.from([0x83, 0x00]));
  assert.equal((await failure).code, "WS_PROTOCOL");
  const other = await connectWebSocket(server.url);
  assert.throws(() => other.send("x".repeat(16 * 1024 * 1024 + 1)), { code: "WS_TOO_LARGE" });
  other.close();
  await server.close();
});

// One frame by hand: fin/rsv/opcode byte, then a 7-bit length, optionally masked.
const rawFrame = (first, payload, { masked = false } = {}) =>
  Buffer.concat([
    Buffer.from([first, (masked ? 0x80 : 0) | payload.length]),
    masked ? Buffer.alloc(4) : Buffer.alloc(0),
    Buffer.from(payload)
  ]);

async function expectProtocolError(bytes) {
  let connection;
  const server = await startServer({ onConnection: (value) => (connection = value) });
  const client = await connectWebSocket(server.url);
  const failure = new Promise((resolve) => client.onError(resolve));
  const closed = new Promise((resolve) => client.onClose(resolve));
  connection.sendRaw(bytes);
  assert.equal((await failure).code, "WS_PROTOCOL");
  await closed;
  await server.close();
}

test("frames that break the rules fail the connection: lone continuation, nested messages, reserved bits, masked, bad control frames", async () => {
  await expectProtocolError(rawFrame(0x80, "orphan"));
  await expectProtocolError(Buffer.concat([rawFrame(0x01, "a"), rawFrame(0x81, "b")]));
  await expectProtocolError(Buffer.concat([rawFrame(0x02, "a"), rawFrame(0x81, "b")]));
  await expectProtocolError(rawFrame(0xc1, "x"));
  await expectProtocolError(rawFrame(0x81, "x", { masked: true }));
  await expectProtocolError(rawFrame(0x09, "ping"));
  await expectProtocolError(Buffer.concat([Buffer.from([0x89, 126, 0, 126]), Buffer.alloc(126)]));
});

test("nothing is read after a message that breaks the rules", async () => {
  let connection;
  const server = await startServer({ onConnection: (value) => (connection = value) });
  const client = await connectWebSocket(server.url);
  const seen = [];
  client.onMessage((text) => seen.push(text));
  client.onError((error) => seen.push(error.code));
  const closed = new Promise((resolve) => client.onClose(resolve));
  connection.sendRaw(
    Buffer.concat([rawFrame(0x80, "orphan"), rawFrame(0x81, "after"), rawFrame(0x80, "orphan")])
  );
  await closed;
  assert.deepEqual(seen, ["WS_PROTOCOL"]);
  await server.close();
});

test("an answer to the handshake that never ends is refused", async () => {
  const server = await rawServer((socket) => {
    socket.on("error", () => undefined);
    socket.write("HTTP/1.1 101 Switching Protocols\r\nX: " + "a".repeat(20 * 1024));
  });
  await assert.rejects(connectWebSocket(`ws://127.0.0.1:${server.port}/`), {
    code: "WS_HANDSHAKE"
  });
  await server.close();
});

test("a binary message is ignored, and a text message after it still arrives", async () => {
  let connection;
  const server = await startServer({ onConnection: (value) => (connection = value) });
  const client = await connectWebSocket(server.url);
  const answer = received(client);
  connection.sendRaw(Buffer.concat([rawFrame(0x82, "bin"), rawFrame(0x81, "text")]));
  assert.equal(await answer, "text");
  client.close();
  await server.close();
});

test("after the server's close frame nothing more is delivered and sending is a quiet no-op", async () => {
  let connection;
  const server = await startServer({ onConnection: (value) => (connection = value) });
  const client = await connectWebSocket(server.url);
  const seen = [];
  client.onMessage((text) => seen.push(text));
  const closed = new Promise((resolve) => client.onClose(resolve));
  client.onMessage(() => assert.equal(client.send("late reply"), false));
  // One chunk: a close frame, then a message that must not be read.
  connection.sendRaw(
    Buffer.concat([rawFrame(0x88, Buffer.from([3, 232])), rawFrame(0x81, "after")])
  );
  await closed;
  assert.deepEqual(seen, []);
  await server.close();
});

test("a big message that arrives in many small chunks is put together", async () => {
  let connection;
  const server = await startServer({ onConnection: (value) => (connection = value) });
  const client = await connectWebSocket(server.url);
  const text = "z".repeat(300 * 1024);
  const answer = received(client);
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(text.length), 2);
  const bytes = Buffer.concat([header, Buffer.from(text)]);
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    connection.sendRaw(bytes.subarray(offset, offset + 4096));
    if (offset % (64 * 1024) === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal((await answer).length, text.length);
  client.close();
  await server.close();
});

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A bare TCP server that reads the handshake request and leaves every byte of the answer, and
// whether it ever closes, to `onSocket(socket, handshake, request)`.
async function rawServer(onSocket) {
  const net = await import("node:net");
  const crypto = await import("node:crypto");
  const sockets = new Set();
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    // No Nagle: a piece written on its own leaves on its own.
    socket.setNoDelay(true);
    let request = "";
    const onData = (chunk) => {
      request += chunk.toString("binary");
      if (!request.includes("\r\n\r\n")) return;
      socket.off("data", onData);
      const key = /Sec-WebSocket-Key: (.*)\r\n/.exec(request)[1];
      const accept = crypto
        .createHash("sha1")
        .update(key + GUID)
        .digest("base64");
      const handshake =
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`;
      onSocket(socket, handshake, request);
    };
    socket.on("data", onData);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    }
  };
}

test("an address without a port or path goes to port 80 and asks for /", async (t) => {
  const { default: net } = await import("node:net");
  const { default: url } = await import("node:url");
  // Node 4's url.parse leaves the path of a ws: address empty; newer Node writes "/".
  const parse = url.parse;
  t.mock.method(url, "parse", (text) => ({ ...parse(text), path: null }));
  let request;
  const server = await rawServer((socket, handshake, text) => {
    request = text;
    socket.write(handshake);
  });
  const connect = net.connect;
  const asked = [];
  t.mock.method(net, "connect", (options) => {
    asked.push(options);
    return connect({ host: "127.0.0.1", port: server.port });
  });
  const client = await connectWebSocket("ws://localhost");
  assert.deepEqual(asked, [{ host: "localhost", port: 80 }]);
  assert.match(request, /^GET \/ HTTP\/1\.1\r\nHost: localhost\r\n/);
  t.mock.restoreAll();
  client.close();
  await server.close();
});

test("a handshake and frame headers that arrive in pieces are put together", async () => {
  const medium = "m".repeat(300);
  const big = "b".repeat(70000);
  const head16 = Buffer.from([0x81, 126, medium.length >> 8, medium.length & 0xff]);
  const head64 = Buffer.alloc(10);
  head64[0] = 0x81;
  head64[1] = 127;
  head64.writeUInt32BE(big.length, 6);
  const server = await rawServer(async (socket, handshake) => {
    socket.write(handshake.slice(0, 20));
    await pause(30);
    socket.write(handshake.slice(20));
    await pause(30);
    // Each length form, cut inside its extended length.
    for (const [head, text] of [
      [head16, medium],
      [head64, big]
    ]) {
      socket.write(head.subarray(0, 3));
      await pause(30);
      socket.write(Buffer.concat([head.subarray(3), Buffer.from(text)]));
    }
  });
  const client = await new Promise((resolve, reject) => {
    connectWebSocket(`ws://127.0.0.1:${server.port}/`).then((value) => {
      const seen = [];
      value.onMessage((text) => {
        seen.push(text);
        if (seen.length === 2) resolve({ value, seen });
      });
    }, reject);
  });
  assert.deepEqual(
    client.seen.map((text) => text.length),
    [medium.length, big.length]
  );
  client.value.close();
  await server.close();
});

test("a server that never answers a close is cut off after a second, on a close and on an error", async () => {
  // The server answers the handshake and never closes; on /error it then sends a control frame
  // with an opcode that does not exist (0xB), a protocol error that makes the client close.
  const server = await rawServer((socket, handshake, request) => {
    socket.write(handshake);
    // A moment later, so the client has its error handler by then.
    if (request.startsWith("GET /error "))
      setTimeout(() => socket.write(Buffer.from([0x8b, 0])), 50);
  });
  for (const path of ["/", "/error"]) {
    const client = await connectWebSocket(`ws://127.0.0.1:${server.port}${path}`);
    const started = Date.now();
    const closed = new Promise((resolve) => client.onClose(resolve));
    const errors = [];
    client.onError((error) => errors.push(error.code));
    if (path === "/") client.close();
    await closed;
    assert.ok(Date.now() - started >= 900, "waited for the server's close on " + path);
    assert.deepEqual(errors, path === "/" ? [] : ["WS_PROTOCOL"]);
    // Closing again after the close is a no-op.
    client.close();
    assert.equal(client.send("late"), false);
  }
  await server.close();
});

test("a message whose parts add up to more than 16 MiB fails with WS_TOO_LARGE", async () => {
  let connection;
  const server = await startServer({ onConnection: (value) => (connection = value) });
  const client = await connectWebSocket(server.url);
  const failure = new Promise((resolve) => client.onError(resolve));
  const part = "p".repeat(9 * 1024 * 1024);
  connection.sendFragments([part, part]);
  assert.equal((await failure).code, "WS_TOO_LARGE");
  await server.close();
});

test("a message in the same packet as the handshake's answer waits for the first handler", async () => {
  const server = await startServer({ onConnection: (connection) => connection.send("first") });
  const client = await connectWebSocket(server.url);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await received(client), "first");
  client.close();
  await server.close();
});
