import assert from "node:assert/strict";
import { createRequire } from "node:module";
import net from "node:net";
import test from "node:test";

const require = createRequire(import.meta.url);
const { sdbPull, sdbPush } = require("../dist/index.js");
// Port 1 is privileged: no test run can listen there, unlike a port freed a moment ago, which
// another run may take and never answer on.
const CLOSED_PORT = 1;

const code = (name) => Buffer.from(name).readUInt32LE(0);
const CNXN = code("CNXN");
const OPEN = code("OPEN");
const OKAY = code("OKAY");
const WRTE = code("WRTE");
const CLSE = code("CLSE");

function packet(cmd, arg0, arg1, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(24);
  header.writeUInt32LE(cmd, 0);
  header.writeUInt32LE(arg0, 4);
  header.writeUInt32LE(arg1, 8);
  header.writeUInt32LE(data.length, 12);
  header.writeUInt32LE(
    data.reduce((sum, byte) => (sum + byte) >>> 0, 0),
    16
  );
  header.writeUInt32LE((cmd ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, data]);
}

function sync(id, value, body = Buffer.alloc(0)) {
  const head = Buffer.alloc(8);
  head.write(id, 0, "ascii");
  head.writeUInt32LE(value, 4);
  return Buffer.concat([head, body]);
}

// A fake sdbd that speaks the sync service. `maxData` is what it announces; like a TV, it
// closes the connection on a packet longer than the host announced.
// `ackDelay` slows every acknowledgement; `stallAfter` stops acknowledging after n packets.
function fakeSdbd({
  maxData = 4096,
  ackDelay = 0,
  stallAfter = Infinity,
  failWith = null,
  files = {}
} = {}) {
  const seen = { service: "", target: "", chunks: [], data: Buffer.alloc(0), done: false };
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    let stream = Buffer.alloc(0);
    let writes = 0;
    let hostMax = 4096;
    socket.on("error", () => {});
    const reply = (data) => socket.write(packet(WRTE, 77, 1, data));
    const handleSync = () => {
      for (;;) {
        if (stream.length < 8) return;
        const id = stream.toString("ascii", 0, 4);
        const length = stream.readUInt32LE(4);
        if (id === "SEND" || id === "RECV") {
          if (stream.length < 8 + length) return;
          const text = stream.toString("utf8", 8, 8 + length);
          stream = stream.subarray(8 + length);
          if (id === "SEND") seen.target = text;
          else {
            const file = files[text];
            if (!file) reply(sync("FAIL", 13, Buffer.from("No such file.")));
            else {
              // Two DATA messages split over three packets, to exercise the reader.
              const half = Math.floor(file.length / 2);
              const all = Buffer.concat([
                sync("DATA", half, file.subarray(0, half)),
                sync("DATA", file.length - half, file.subarray(half)),
                sync("DONE", 0)
              ]);
              const cut = Math.floor(all.length / 3);
              reply(all.subarray(0, cut));
              reply(all.subarray(cut, 2 * cut));
              reply(all.subarray(2 * cut));
            }
          }
        } else if (id === "DATA") {
          if (stream.length < 8 + length) return;
          seen.chunks.push(length);
          seen.data = Buffer.concat([seen.data, stream.subarray(8, 8 + length)]);
          stream = stream.subarray(8 + length);
        } else if (id === "DONE") {
          stream = stream.subarray(8);
          seen.done = true;
          reply(failWith ? sync("FAIL", failWith.length, Buffer.from(failWith)) : sync("OKAY", 0));
        } else {
          stream = Buffer.alloc(0);
        }
      }
    };
    socket.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (pending.length < 24 + length) return;
        const cmd = pending.readUInt32LE(0);
        const arg1 = pending.readUInt32LE(8);
        const body = pending.subarray(24, 24 + length);
        pending = pending.subarray(24 + length);
        if (length > hostMax) {
          socket.destroy();
          return;
        }
        if (cmd === CNXN) {
          hostMax = arg1 || 4096;
          socket.write(packet(CNXN, 0x01000000, maxData, Buffer.from("device::\0")));
        } else if (cmd === OPEN) {
          seen.service = body.toString("utf8");
          socket.write(packet(OKAY, 77, 1));
        } else if (cmd === WRTE) {
          writes += 1;
          stream = Buffer.concat([stream, body]);
          if (writes <= stallAfter) setTimeout(() => socket.write(packet(OKAY, 77, 1)), ackDelay);
          handleSync();
        } else if (cmd === CLSE) {
          socket.end(packet(CLSE, 77, 1));
        }
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, seen }))
  );
}

const PUSH_PATH = "/home/owner/share/tmp/sdk_tools/tizenshelf.bin";

test("pushes a file in chunks of the negotiated size minus 8", async () => {
  const sdbd = await fakeSdbd({ maxData: 64 });
  const data = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 251));
  const progress = [];
  await sdbPush(data, PUSH_PATH, {
    port: sdbd.port,
    mode: 0o755,
    onProgress: (sent, total) => progress.push([sent, total])
  });
  sdbd.server.close();
  assert.equal(sdbd.seen.service, "sync:\0");
  assert.equal(sdbd.seen.target, PUSH_PATH + ",493");
  assert.ok(sdbd.seen.chunks.every((size) => size <= 56));
  assert.equal(sdbd.seen.chunks.length, 6);
  assert.deepEqual(sdbd.seen.data, data);
  assert.ok(sdbd.seen.done);
  assert.deepEqual(progress[progress.length - 1], [300, 300]);
  assert.ok(progress.every((entry, i) => i === 0 || entry[0] > progress[i - 1][0]));
});

test("pushes an empty file", async () => {
  const sdbd = await fakeSdbd();
  await sdbPush(Buffer.alloc(0), PUSH_PATH, { port: sdbd.port });
  sdbd.server.close();
  assert.equal(sdbd.seen.chunks.length, 0);
  assert.ok(sdbd.seen.done);
});

test("the TV's refusal comes back as SDB_PUSH_FAILED with its text", async () => {
  const sdbd = await fakeSdbd({ failWith: "No space left on device" });
  await assert.rejects(sdbPush(Buffer.from("x"), PUSH_PATH, { port: sdbd.port }), {
    code: "SDB_PUSH_FAILED",
    message: "No space left on device"
  });
  sdbd.server.close();
});

test("the timeout counts per chunk, not per file", async () => {
  const sdbd = await fakeSdbd({ maxData: 40, ackDelay: 25 });
  // 40 chunks of 32 bytes, about a second in all, with 400 ms allowed per chunk.
  await sdbPush(Buffer.alloc(1280, 7), PUSH_PATH, { port: sdbd.port, timeoutMs: 400 });
  sdbd.server.close();
  assert.equal(sdbd.seen.chunks.length, 40);
});

test("a TV that stops acknowledging times out", async () => {
  const sdbd = await fakeSdbd({ maxData: 40, stallAfter: 3 });
  await assert.rejects(
    sdbPush(Buffer.alloc(1280, 7), PUSH_PATH, { port: sdbd.port, timeoutMs: 150 }),
    { code: "SDB_TIMEOUT" }
  );
  sdbd.server.close();
});

test("pushes only below the sdk_tools folder", async () => {
  for (const bad of [
    "/home/owner/share/tizenshelf.bin",
    "/home/owner/share/tmp/sdk_tools/",
    "/home/owner/share/tmp/sdk_tools/../x",
    "/home/owner/share/tmp/sdk_tools/a b",
    "/etc/passwd",
    "tmp/sdk_tools/x"
  ]) {
    await assert.rejects(sdbPush(Buffer.from("x"), bad, { port: 1 }), { code: "SDB_BAD_ARGUMENT" });
  }
});

test("pulls a file split over several packets", async () => {
  const body = Buffer.from('{"authorCert":"abc"}'.repeat(20));
  const path = "/home/owner/share/tizenbrewInstallerConfig.json";
  const sdbd = await fakeSdbd({ files: { [path]: body } });
  const got = await sdbPull(path, { port: sdbd.port });
  sdbd.server.close();
  assert.deepEqual(got, body);
});

test("a missing file is SDB_PULL_FAILED and a big one SDB_PULL_TOO_BIG", async () => {
  const path = "/home/owner/share/big.bin";
  const sdbd = await fakeSdbd({ files: { [path]: Buffer.alloc(5000, 1) } });
  await assert.rejects(sdbPull("/home/owner/share/none.json", { port: sdbd.port }), {
    code: "SDB_PULL_FAILED",
    message: "No such file."
  });
  await assert.rejects(sdbPull(path, { port: sdbd.port, maxBytes: 4000 }), {
    code: "SDB_PULL_TOO_BIG"
  });
  sdbd.server.close();
});

test("pulls only below /home/owner/share/", async () => {
  for (const bad of ["/etc/passwd", "/home/owner/share/../../etc/passwd", "/home/owner/share/"]) {
    await assert.rejects(sdbPull(bad, { port: 1 }), { code: "SDB_BAD_ARGUMENT" });
  }
});

test("a TV that is not listening is SDB_UNREACHABLE", async () => {
  const port = CLOSED_PORT;
  await assert.rejects(sdbPull("/home/owner/share/x.json", { port }), { code: "SDB_UNREACHABLE" });
});

// A hostile or broken TV: replies are scripted by hand over the same wire.
function scriptedSdbd(onSync) {
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
        const cmd = pending.readUInt32LE(0);
        const body = pending.subarray(24, 24 + pending.readUInt32LE(12));
        pending = pending.subarray(24 + pending.readUInt32LE(12));
        if (cmd === CNXN) socket.write(packet(CNXN, 0x01000000, 4096, Buffer.from("device::\0")));
        else if (cmd === OPEN) socket.write(packet(OKAY, 77, 1));
        else if (cmd === WRTE) {
          socket.write(packet(OKAY, 77, 1));
          onSync(body, (data) => socket.write(packet(WRTE, 77, 1, data)), socket);
        } else if (cmd === CLSE) socket.end(packet(CLSE, 77, 1));
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }))
  );
}

test("a FAIL with an enormous length is refused, not waited for", async () => {
  const tv = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "RECV") reply(sync("FAIL", 0xfffffff0));
  });
  await assert.rejects(sdbPull("/home/owner/share/a.json", { port: tv.port, timeoutMs: 500 }), {
    code: "SDB_CLOSED"
  });
  tv.server.close();
});

test("DATA pieces that are too big or endless and empty are refused", async () => {
  const big = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "RECV") reply(sync("DATA", 0x7fffffff));
  });
  await assert.rejects(sdbPull("/home/owner/share/a.json", { port: big.port, timeoutMs: 500 }), {
    code: "SDB_CLOSED"
  });
  big.server.close();
  const empty = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "RECV")
      reply(Buffer.concat(Array(40).fill(sync("DATA", 0))));
  });
  await assert.rejects(sdbPull("/home/owner/share/a.json", { port: empty.port, timeoutMs: 500 }), {
    code: "SDB_CLOSED"
  });
  empty.server.close();
});

test("a refusal of SEND is reported with the TV's text before the file is sent", async () => {
  let dataSeen = 0;
  const tv = await scriptedSdbd((body, reply) => {
    const id = body.toString("ascii", 0, 4);
    if (id === "SEND") reply(sync("FAIL", 11, Buffer.from("not allowed")));
    if (id === "DATA") dataSeen += 1;
  });
  await assert.rejects(
    sdbPush(Buffer.alloc(100000, 1), PUSH_PATH, { port: tv.port, timeoutMs: 500 }),
    { code: "SDB_PUSH_FAILED", message: "not allowed" }
  );
  assert.ok(dataSeen < 5, "stopped early: " + dataSeen);
  tv.server.close();
});

test("two sync replies in one packet, and a close right after the open, are understood", async () => {
  const two = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "RECV") {
      reply(Buffer.concat([sync("DATA", 3, Buffer.from("abc")), sync("DONE", 0)]));
    }
  });
  assert.equal((await sdbPull("/home/owner/share/a.json", { port: two.port })).toString(), "abc");
  two.server.close();
  const closing = await scriptedSdbd((body, reply, socket) => socket.end());
  await assert.rejects(
    sdbPull("/home/owner/share/a.json", { port: closing.port, timeoutMs: 500 }),
    {
      code: "SDB_CLOSED"
    }
  );
  closing.server.close();
});

// net.connect replaced: each call takes the next entry of `plan`, an error code to fail with or
// a port to really connect to; `asked` records the options of every call.
function connectPlan(t, plan) {
  const connect = net.connect;
  const asked = [];
  t.mock.method(net, "connect", (options) => {
    asked.push(options);
    const step = plan.shift();
    if (typeof step === "number") return connect({ host: "127.0.0.1", port: step });
    const socket = new net.Socket();
    setImmediate(() => socket.emit("error", Object.assign(new Error(step), { code: step })));
    return socket;
  });
  return asked;
}

test("without options the TV's own sdbd is used, and an unreachable host is SDB_UNREACHABLE", async (t) => {
  const asked = connectPlan(t, ["ECONNREFUSED", "EHOSTUNREACH"]);
  await assert.rejects(sdbPull("/home/owner/share/a.json"), { code: "SDB_UNREACHABLE" });
  await assert.rejects(sdbPush(Buffer.from("x"), PUSH_PATH), { code: "SDB_UNREACHABLE" });
  assert.deepEqual(asked, [
    { host: "127.0.0.1", port: 26101 },
    { host: "127.0.0.1", port: 26101 }
  ]);
});

test("a reset before the file service opens is tried again, three times at most", async (t) => {
  const sdbd = await fakeSdbd({ files: { "/home/owner/share/a.json": Buffer.from("abc") } });
  connectPlan(t, ["ECONNRESET", "ECONNRESET", sdbd.port]);
  assert.equal((await sdbPull("/home/owner/share/a.json", { port: 9 })).toString(), "abc");
  t.mock.restoreAll();
  const asked = connectPlan(t, ["ECONNRESET", "ECONNRESET", "ECONNRESET", sdbd.port]);
  await assert.rejects(sdbPull("/home/owner/share/a.json", { port: 9 }), {
    code: "SDB_CLOSED",
    message: /failed: ECONNRESET/,
    opened: false
  });
  assert.equal(asked.length, 3);
  sdbd.server.close();
});

test("a connection for a file that sdbd never answers is given up, and the next one gets the file", async (t) => {
  const sdbd = await fakeSdbd({ files: { "/home/owner/share/a.json": Buffer.from("abc") } });
  const silent = net.createServer((socket) => socket.on("error", () => {}).resume());
  await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const asked = connectPlan(t, [silent.address().port, sdbd.port]);
  const file = await sdbPull("/home/owner/share/a.json", { port: 9 });
  assert.equal(file.toString(), "abc");
  assert.equal(asked.length, 2);
  silent.close();
  sdbd.server.close();
});

test("a TV that never opens the file service times out", async () => {
  const silent = net.createServer((socket) => socket.on("error", () => {}));
  await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
  await assert.rejects(
    sdbPull("/home/owner/share/a.json", { port: silent.address().port, timeoutMs: 100 }),
    { code: "SDB_TIMEOUT", message: /open the file service/, opened: false }
  );
  silent.close();
});

test("no packet is longer than the host announced, whatever the TV allows", async () => {
  // A Tizen 9 TV announces 262044 bytes.
  const sdbd = await fakeSdbd({ maxData: 262044 });
  const data = Buffer.alloc(200000, 5);
  await sdbPush(data, PUSH_PATH, { port: sdbd.port });
  sdbd.server.close();
  assert.deepEqual(sdbd.seen.chunks, [65528, 65528, 65528, 3416]);
  assert.ok(sdbd.seen.data.equals(data));
});

test("a TV that announces no maximum gets packets of the protocol's 4096 bytes", async () => {
  const sdbd = await fakeSdbd({ maxData: 0 });
  await sdbPush(Buffer.alloc(10000, 3), PUSH_PATH, { port: sdbd.port });
  sdbd.server.close();
  assert.deepEqual(sdbd.seen.chunks, [4088, 4088, 1824]);
});

test("a TV that closes the file service, or sends an oversized packet, ends the transfer", async () => {
  for (const [answer, message] of [
    [(socket) => socket.write(packet(CLSE, 77, 1)), /closed the file service/],
    [
      (socket) => {
        const head = packet(WRTE, 77, 1);
        head.writeUInt32LE(70000, 12);
        socket.write(head);
      },
      /oversized packet/
    ],
    // Part of a reply, then the close in the same write: the reader that waits for the rest
    // finds the channel already failed.
    [
      (socket) =>
        socket.write(
          Buffer.concat([
            packet(WRTE, 77, 1, sync("DATA", 10, Buffer.from("abc"))),
            packet(CLSE, 77, 1)
          ])
        ),
      /closed the file service/
    ]
  ]) {
    const tv = await scriptedSdbd((body, reply, socket) => {
      if (body.toString("ascii", 0, 4) === "RECV") answer(socket);
    });
    await assert.rejects(
      sdbPull("/home/owner/share/a.json", { port: tv.port, timeoutMs: 500 }),
      { code: "SDB_CLOSED", message },
      String(message)
    );
    tv.server.close();
  }
});

test("a packet that arrives in pieces is put together", async () => {
  const tv = await scriptedSdbd((body, reply, socket) => {
    if (body.toString("ascii", 0, 4) !== "RECV") return;
    const whole = packet(
      WRTE,
      77,
      1,
      Buffer.concat([sync("DATA", 3, Buffer.from("xyz")), sync("DONE", 0)])
    );
    // No Nagle: the first piece leaves at once instead of waiting to join the second.
    socket.setNoDelay(true);
    socket.write(whole.subarray(0, 30));
    setTimeout(() => socket.write(whole.subarray(30)), 30);
  });
  assert.equal((await sdbPull("/home/owner/share/a.json", { port: tv.port })).toString(), "xyz");
  tv.server.close();
});

test("a TV that does not answer the close is left after a second", async () => {
  // Answers like a TV, but never closes its side.
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => {});
    let pending = Buffer.alloc(0);
    socket.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= 24 && pending.length >= 24 + pending.readUInt32LE(12)) {
        const cmd = pending.readUInt32LE(0);
        const body = pending.subarray(24, 24 + pending.readUInt32LE(12));
        pending = pending.subarray(24 + pending.readUInt32LE(12));
        if (cmd === CNXN) socket.write(packet(CNXN, 0x01000000, 4096, Buffer.from("device::\0")));
        else if (cmd === OPEN) socket.write(packet(OKAY, 77, 1));
        else if (cmd === WRTE) {
          socket.write(packet(OKAY, 77, 1));
          if (body.toString("ascii", 0, 4) === "RECV") {
            socket.write(
              packet(
                WRTE,
                77,
                1,
                Buffer.concat([sync("DATA", 2, Buffer.from("ok")), sync("DONE", 0)])
              )
            );
          }
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const started = Date.now();
  const data = await sdbPull("/home/owner/share/a.json", { port: server.address().port });
  assert.equal(data.toString(), "ok");
  assert.ok(Date.now() - started >= 900);
  server.close();
});

test("a pull that runs past two minutes is stopped", async (t) => {
  const tv = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "RECV") {
      reply(Buffer.concat([sync("DATA", 1, Buffer.from("a")), sync("DATA", 1, Buffer.from("b"))]));
    }
  });
  const now = Date.now();
  let calls = 0;
  // The first reading sets the deadline; every later one is three minutes on.
  t.mock.method(Date, "now", () => now + (calls++ === 0 ? 0 : 180000));
  await assert.rejects(sdbPull("/home/owner/share/a.json", { port: tv.port, timeoutMs: 500 }), {
    code: "SDB_TIMEOUT",
    message: /too long to send the file/
  });
  tv.server.close();
});

test("a reply that is no FAIL during a push, or neither OKAY nor FAIL at its end, is refused", async () => {
  const midPush = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "SEND") reply(sync("OKAY", 0));
  });
  await assert.rejects(
    sdbPush(Buffer.alloc(20000, 1), PUSH_PATH, { port: midPush.port, timeoutMs: 500 }),
    { code: "SDB_CLOSED", message: /unexpected reply/ }
  );
  midPush.server.close();
  const atEnd = await scriptedSdbd((body, reply) => {
    if (body.toString("ascii", 0, 4) === "DONE") reply(sync("DATA", 0));
  });
  await assert.rejects(sdbPush(Buffer.from("x"), PUSH_PATH, { port: atEnd.port, timeoutMs: 500 }), {
    code: "SDB_CLOSED",
    message: /unexpected reply/
  });
  atEnd.server.close();
});
