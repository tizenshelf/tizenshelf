// SPDX-License-Identifier: GPL-3.0-only
// A minimal RFC 6455 WebSocket client, enough to talk to Chrome DevTools on the TV itself.

// ws:// (DevTools listens on 127.0.0.1), or wss:// over a TLS socket the caller opens (the TV's
// remote control). Text messages in single or
// fragmented frames, ping answered with pong, the close handshake, client
// frames masked. Frames above 16 MiB are refused with WS_TOO_LARGE.

import * as crypto from "crypto";
import * as net from "net";
import * as urlModule from "url";
import * as buffers from "./buffers";
import { codedError } from "./errors";

export interface WebSocketClient {
  /** Sends a text message; false (and nothing sent) once the connection is closing or closed. */
  send(text: string): boolean;
  onMessage(handler: (text: string) => void): void;
  onClose(handler: () => void): void;
  /** Reports a protocol failure (WS_TOO_LARGE, WS_PROTOCOL) just before the connection closes. */
  onError(handler: (error: Error) => void): void;
  close(): void;
}

export interface WebSocketOptions {
  /** How long the connection and the handshake may take; default 5,000 ms. */
  timeoutMs?: number;
  /**
   * Opens the connection in place of net.connect, for a socket the core cannot make (TLS with a
   * root of the caller's, a socket of the app's own). It emits "connect" when bytes can go.
   */
  connect?: () => net.Socket;
}

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_HEAD_BYTES = 16 * 1024;
const CLOSE_WAIT_MS = 1000;
const OP_CONTINUATION = 0;
const OP_TEXT = 1;
const OP_BINARY = 2;
const OP_CLOSE = 8;
const OP_PING = 9;
const OP_PONG = 10;

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = buffers.fromBytes([0x80 | opcode, 0x80 | length]);
  } else if (length < 65536) {
    header = buffers.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = buffers.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeUInt32BE(Math.floor(length / 4294967296), 2);
    header.writeUInt32BE(length % 4294967296, 6);
  }
  const mask = crypto.randomBytes(4);
  const body = buffers.alloc(length);
  for (let i = 0; i < length; i += 1) body[i] = payload[i] ^ mask[i % 4];
  return Buffer.concat([header, mask, body]);
}

/** Opens a WebSocket to a ws:// address, or wss:// with `connect`; resolves when the handshake is done. */
export function connectWebSocket(
  url: string,
  options?: WebSocketOptions
): Promise<WebSocketClient> {
  return new Promise<WebSocketClient>(function (resolve, reject) {
    const parsed = urlModule.parse(url);
    const secure = parsed.protocol === "wss:" && !!options?.connect;
    if ((parsed.protocol !== "ws:" && !secure) || !parsed.hostname) {
      reject(codedError("WS_HANDSHAKE", "Only ws:// addresses are supported"));
      return;
    }
    const hostHeader = parsed.hostname + (parsed.port ? ":" + parsed.port : "");
    const key = crypto.randomBytes(16).toString("base64");
    const expected = crypto
      .createHash("sha1")
      .update(key + GUID)
      .digest("base64");
    const socket = options?.connect
      ? options.connect()
      : net.connect({ host: parsed.hostname, port: Number(parsed.port) || 80 });
    const messageHandlers: ((text: string) => void)[] = [];
    // A message in the same packet as the handshake's answer comes before the caller could listen:
    // it waits here for the first handler.
    let early: string[] = [];
    const closeHandlers: (() => void)[] = [];
    const errorHandlers: ((error: Error) => void)[] = [];
    let pending: Buffer = buffers.alloc(0);
    // Chunks wait here until a whole frame can be there, so a big message is copied once, not once per chunk.
    let incoming: Buffer[] = [];
    let incomingBytes = 0;
    let needed = 2;
    let peerClosed = false;
    let connected = false;
    let closed = false;
    let closeSent = false;
    // The other side broke the protocol: nothing it sends after that is read.
    let broken = false;
    let fragments: Buffer[] = [];
    let fragmentBytes = 0;
    let fragmentOpcode = 0;

    const timer = setTimeout(function () {
      fail(codedError("WS_TIMEOUT", "The WebSocket did not connect in time"));
    }, options?.timeoutMs || 5000);

    function fail(error: Error): void {
      clearTimeout(timer);
      if (!connected) {
        socket.destroy();
        reject(error);
        return;
      }
      broken = true;
      errorHandlers.forEach(function (handler) {
        handler(error);
      });
      sendClose(1002, true);
    }

    // Sends the close frame; `end` also ends our side, so the frame is flushed before the socket goes.
    function sendClose(code: number, end?: boolean): void {
      if (closeSent || socket.destroyed) return;
      closeSent = true;
      const payload = buffers.alloc(2);
      payload.writeUInt16BE(code, 0);
      if (end) {
        socket.end(frame(OP_CLOSE, payload));
        setTimeout(function () {
          socket.destroy();
        }, CLOSE_WAIT_MS);
      } else {
        socket.write(frame(OP_CLOSE, payload));
      }
    }

    const client: WebSocketClient = {
      send: function (text) {
        const payload = buffers.fromString(text);
        if (payload.length > MAX_FRAME_BYTES) {
          throw codedError("WS_TOO_LARGE", "A message above 16 MiB cannot be sent");
        }
        if (closed || closeSent) return false;
        socket.write(frame(OP_TEXT, payload));
        return true;
      },
      onMessage: function (handler) {
        messageHandlers.push(handler);
        const held = early;
        early = [];
        held.forEach(handler);
      },
      onClose: function (handler) {
        closeHandlers.push(handler);
      },
      onError: function (handler) {
        errorHandlers.push(handler);
      },
      close: function () {
        if (closed) return;
        sendClose(1000);
        // The server should answer with its own close; do not wait forever.
        setTimeout(function () {
          socket.destroy();
        }, CLOSE_WAIT_MS);
      }
    };

    function handleHandshake(): boolean {
      const end = pending.indexOf("\r\n\r\n");
      if (end < 0) {
        if (pending.length > MAX_HEAD_BYTES)
          fail(codedError("WS_HANDSHAKE", "The server's answer to the handshake is too long"));
        return false;
      }
      const head = pending.toString("binary", 0, end).split("\r\n");
      pending = pending.slice(end + 4);
      if (!/^HTTP\/1\.1 101\b/.test(head[0])) {
        fail(codedError("WS_HANDSHAKE", "The server did not switch protocols: " + head[0]));
        return false;
      }
      let accept = "";
      head.slice(1).forEach(function (line) {
        const colon = line.indexOf(":");
        if (colon > 0 && line.slice(0, colon).trim().toLowerCase() === "sec-websocket-accept") {
          accept = line.slice(colon + 1).trim();
        }
      });
      if (accept !== expected) {
        fail(codedError("WS_HANDSHAKE", "The server's Sec-WebSocket-Accept is wrong"));
        return false;
      }
      clearTimeout(timer);
      connected = true;
      resolve(client);
      return true;
    }

    function deliver(opcode: number, fin: boolean, payload: Buffer): void {
      if (opcode >= OP_CLOSE) {
        // Control frames are whole and short (RFC 6455 5.5).
        if (!fin || payload.length > 125) {
          fail(codedError("WS_PROTOCOL", "A control frame is fragmented or too long"));
          return;
        }
        if (opcode === OP_PING) {
          socket.write(frame(OP_PONG, payload));
        } else if (opcode === OP_CLOSE) {
          peerClosed = true;
          sendClose(1000);
          socket.end();
        } else if (opcode !== OP_PONG) {
          fail(codedError("WS_PROTOCOL", "An unknown frame type arrived"));
        }
        return;
      }
      if (opcode !== OP_TEXT && opcode !== OP_BINARY && opcode !== OP_CONTINUATION) {
        fail(codedError("WS_PROTOCOL", "An unknown frame type arrived"));
        return;
      }
      if (opcode === OP_CONTINUATION ? fragmentOpcode === 0 : fragmentOpcode !== 0) {
        fail(codedError("WS_PROTOCOL", "A message part is out of order"));
        return;
      }
      if (opcode !== OP_CONTINUATION) fragmentOpcode = opcode;
      fragmentBytes += payload.length;
      if (fragmentBytes > MAX_FRAME_BYTES) {
        fail(codedError("WS_TOO_LARGE", "A message above 16 MiB was received"));
        return;
      }
      if (fragmentOpcode === OP_TEXT) fragments.push(payload);
      if (!fin) return;
      const text = fragmentOpcode === OP_TEXT ? Buffer.concat(fragments).toString("utf8") : null;
      fragments = [];
      fragmentBytes = 0;
      fragmentOpcode = 0;
      if (text === null) return;
      if (messageHandlers.length === 0) early.push(text);
      messageHandlers.forEach(function (handler) {
        handler(text);
      });
    }

    function parseFrames(): void {
      while (connected && !closed && !peerClosed && !broken && pending.length >= 2) {
        const fin = (pending[0] & 0x80) !== 0;
        const opcode = pending[0] & 0x0f;
        const masked = (pending[1] & 0x80) !== 0;
        if ((pending[0] & 0x70) !== 0) {
          fail(codedError("WS_PROTOCOL", "A frame sets reserved bits"));
          return;
        }
        if (masked) {
          fail(codedError("WS_PROTOCOL", "The server sent a masked frame"));
          return;
        }
        let length = pending[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (pending.length < 4) {
            needed = 4;
            return;
          }
          length = pending.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (pending.length < 10) {
            needed = 10;
            return;
          }
          const high = pending.readUInt32BE(2);
          length = high * 4294967296 + pending.readUInt32BE(6);
          if (high > 0 || length > MAX_FRAME_BYTES) {
            fail(codedError("WS_TOO_LARGE", "A frame above 16 MiB was announced"));
            return;
          }
          offset = 10;
        }
        if (pending.length < offset + length) {
          needed = offset + length;
          return;
        }
        const payload = pending.slice(offset, offset + length);
        pending = pending.slice(offset + length);
        needed = 2;
        deliver(opcode, fin, payload);
      }
    }

    socket.on("connect", function () {
      socket.write(
        "GET " +
          (parsed.path || "/") +
          " HTTP/1.1\r\n" +
          "Host: " +
          hostHeader +
          "\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          "Sec-WebSocket-Key: " +
          key +
          "\r\n" +
          "Sec-WebSocket-Version: 13\r\n\r\n"
      );
    });
    socket.on("data", function (chunk: Buffer) {
      incoming.push(chunk);
      incomingBytes += chunk.length;
      // Wait for the bytes the next step needs; before the handshake any new data may hold its end.
      if (connected && pending.length + incomingBytes < needed) return;
      pending = Buffer.concat([pending].concat(incoming));
      incoming = [];
      incomingBytes = 0;
      if (!connected && !handleHandshake()) return;
      parseFrames();
    });
    socket.on("error", function (error: Error) {
      if (!connected) {
        clearTimeout(timer);
        reject(codedError("WS_CONNECT", "Could not connect: " + error.message));
      }
    });
    socket.on("close", function () {
      clearTimeout(timer);
      closed = true;
      if (!connected) {
        reject(codedError("WS_CONNECT", "The server closed the connection during the handshake"));
        return;
      }
      closeHandlers.forEach(function (handler) {
        handler();
      });
    });
  });
}
