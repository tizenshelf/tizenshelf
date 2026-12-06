import crypto from "node:crypto";
import http from "node:http";

// A tiny WebSocket server for tests (also used by the runtime's CDP tests):
// it answers the handshake and gives each connection frame-level control.
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encode(opcode, payload, fin = true) {
  const length = payload.length;
  let head;
  if (length < 126) head = Buffer.from([(fin ? 0x80 : 0) | opcode, length]);
  else if (length < 65536) {
    head = Buffer.alloc(4);
    head[0] = (fin ? 0x80 : 0) | opcode;
    head[1] = 126;
    head.writeUInt16BE(length, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = (fin ? 0x80 : 0) | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, payload]);
}

export async function startServer({
  onConnection,
  badAccept = false,
  path = "/",
  host = "127.0.0.1",
  onRequest
} = {}) {
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    if (onRequest?.(request, response)) return;
    response.writeHead(404);
    response.end();
  });
  server.on("upgrade", (request, socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    const key = request.headers["sec-websocket-key"];
    const accept = crypto
      .createHash("sha1")
      .update(key + GUID)
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${badAccept ? "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" : accept}\r\n\r\n`
    );
    const handlers = { message: [], pong: [], close: [] };
    const connection = {
      request,
      socket,
      sawUnmasked: false,
      send: (text) => socket.write(encode(1, Buffer.from(text))),
      sendFragments: (texts) =>
        texts.forEach((text, index) =>
          socket.write(encode(index === 0 ? 1 : 0, Buffer.from(text), index === texts.length - 1))
        ),
      sendRaw: (bytes) => socket.write(bytes),
      ping: (payload) => socket.write(encode(9, Buffer.from(payload))),
      close: () => socket.write(encode(8, Buffer.from([0x03, 0xe8]))),
      destroy: () => socket.destroy(),
      on: (event, handler) => handlers[event].push(handler)
    };
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (pending.length < 2) return;
        const opcode = pending[0] & 0x0f;
        const masked = (pending[1] & 0x80) !== 0;
        let length = pending[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (pending.length < 4) return;
          length = pending.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (pending.length < 10) return;
          length = Number(pending.readBigUInt64BE(2));
          offset = 10;
        }
        const total = offset + (masked ? 4 : 0) + length;
        if (pending.length < total) return;
        if (!masked) connection.sawUnmasked = true;
        const payload = Buffer.from(pending.subarray(offset + (masked ? 4 : 0), total));
        if (masked) for (let i = 0; i < length; i += 1) payload[i] ^= pending[offset + (i % 4)];
        pending = pending.subarray(total);
        if (opcode === 1) handlers.message.forEach((handler) => handler(payload.toString("utf8")));
        else if (opcode === 10)
          handlers.pong.forEach((handler) => handler(payload.toString("utf8")));
        else if (opcode === 8) {
          handlers.close.forEach((handler) => handler());
          socket.write(encode(8, payload));
          socket.end();
        }
      }
    });
    onConnection?.(connection);
  });
  await new Promise((resolve) => server.listen(0, host, resolve));
  const { port } = server.address();
  return {
    port,
    url: `ws://${host}:${port}${path}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}
