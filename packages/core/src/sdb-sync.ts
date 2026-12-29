// SPDX-License-Identifier: GPL-3.0-only
// Pushes and pulls files over sdbd's sync service (the ADB file transfer wire format).

// The same connection as `sdbShell`, but the service is "sync:": after OPEN the
// host sends sync messages (4-byte id, 4-byte little-endian length) inside
// WRTE packets and waits for an OKAY per packet before the next one.

import * as net from "net";
import * as buffers from "./buffers";
import { CodedError, codedError } from "./errors";
import { greetingMs, isSafeShellToken, SdbOptions, SILENT } from "./sdb";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 26101;
// Per packet, not per file: a slow TV may take long over a 20 MB widget.
const DEFAULT_TIMEOUT_MS = 30000;
const ADB_VERSION = 0x01000000;
// The most one packet carries when a side announces nothing.
const DEFAULT_MAX_DATA = 4096;
// What this side announces. sdbd holds the host to it: a TV that announced 256 KiB itself
// still closes the connection on a packet longer than the host's own figure.
const ADB_MAX_DATA = 64 * 1024;
const LOCAL_ID = 1;
const SYNC_HEADER = 8;
const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 400;
const CLOSE_WAIT_MS = 1000;

export const PULL_ROOT = "/home/owner/share/";
export const PUSH_ROOT = "/home/owner/share/tmp/sdk_tools/";
const DEFAULT_PULL_MAX = 1024 * 1024;
// What a TV may make us hold: a text of its own, one data piece, and how long a pull may drip.
const MAX_FAIL_TEXT = 4096;
const MAX_DATA_PIECE = 64 * 1024;
const MAX_EMPTY_PIECES = 16;
const PULL_DEADLINE_MS = 120000;

function commandCode(name: string): number {
  return (
    (name.charCodeAt(0) |
      (name.charCodeAt(1) << 8) |
      (name.charCodeAt(2) << 16) |
      (name.charCodeAt(3) << 24)) >>>
    0
  );
}

const CNXN = commandCode("CNXN");
const OPEN = commandCode("OPEN");
const OKAY = commandCode("OKAY");
const WRTE = commandCode("WRTE");
const CLSE = commandCode("CLSE");

function encodePacket(command: number, arg0: number, arg1: number, data?: Buffer): Buffer {
  const body: Buffer = data || buffers.alloc(0);
  const header = buffers.alloc(24);
  let checksum = 0;
  for (let i = 0; i < body.length; i += 1) checksum = (checksum + body[i]) >>> 0;
  header.writeUInt32LE(command, 0);
  header.writeUInt32LE(arg0 >>> 0, 4);
  header.writeUInt32LE(arg1 >>> 0, 8);
  header.writeUInt32LE(body.length, 12);
  header.writeUInt32LE(checksum, 16);
  header.writeUInt32LE((command ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([header, body]);
}

function syncMessage(id: string, value: number, body?: Buffer): Buffer {
  const header = buffers.fromString(id, "ascii");
  const length = buffers.alloc(4);
  length.writeUInt32LE(value >>> 0, 0);
  return Buffer.concat(body ? [header, length, body] : [header, length]);
}

interface Channel {
  /** The most data one WRTE may carry. */
  maxData: number;
  /** Sends one WRTE and resolves when the TV acknowledges it. */
  send(data: Buffer): Promise<void>;
  /** Whether data from the TV is already waiting. */
  hasData(): boolean;
  /** The data of the next WRTE from the TV. */
  receive(): Promise<Buffer>;
  close(): Promise<void>;
}

interface Waiter<T> {
  resolve(value: T): void;
  reject(error: CodedError): void;
  timer: ReturnType<typeof setTimeout>;
}

// Opens "sync:" on sdbd. Rejects with `opened` false on the error when the
// service was never opened, so the caller may retry.
function openChannel(settings: SdbOptions, attempt: number): Promise<Channel> {
  const timeoutMs = settings.timeoutMs || DEFAULT_TIMEOUT_MS;
  return new Promise<Channel>(function (resolve, reject) {
    const socket = net.connect({
      host: settings.host || DEFAULT_HOST,
      port: settings.port || DEFAULT_PORT
    });
    let pending: Buffer = buffers.alloc(0);
    let remoteId = 0;
    let maxData = DEFAULT_MAX_DATA;
    let failure: CodedError | null = null;
    let closing = false;
    const inbox: Buffer[] = [];
    let ackWaiter: Waiter<void> | null = null;
    let dataWaiter: Waiter<Buffer> | null = null;
    let openTimer: ReturnType<typeof setTimeout> | null = setTimeout(function () {
      fail(codedError("SDB_TIMEOUT", "The TV did not open the file service in time"));
    }, timeoutMs);
    const silentMs = greetingMs(attempt, RETRY_ATTEMPTS, timeoutMs);
    const greetingTimer =
      silentMs < timeoutMs
        ? setTimeout(function () {
            fail(codedError(SILENT, "The TV's sdbd did not answer the connection"));
          }, silentMs)
        : undefined;

    function fail(error: CodedError): void {
      if (failure) return;
      failure = error;
      clearTimeout(greetingTimer);
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = null;
        (error as CodedError & { opened: boolean }).opened = false;
        reject(error);
      }
      socket.destroy();
      const ack = ackWaiter;
      const data = dataWaiter;
      ackWaiter = null;
      dataWaiter = null;
      if (ack) {
        clearTimeout(ack.timer);
        ack.reject(error);
      }
      if (data) {
        clearTimeout(data.timer);
        data.reject(error);
      }
    }

    function wait<T>(slot: "ack" | "data", start: () => void): Promise<T> {
      return new Promise<T>(function (done, bad) {
        if (failure) {
          bad(failure);
          return;
        }
        const waiter: Waiter<T> = {
          resolve: done,
          reject: bad,
          timer: setTimeout(function () {
            fail(codedError("SDB_TIMEOUT", "The TV did not answer in time"));
          }, timeoutMs)
        };
        if (slot === "ack") ackWaiter = waiter as unknown as Waiter<void>;
        else dataWaiter = waiter as unknown as Waiter<Buffer>;
        start();
      });
    }

    const channel: Channel = {
      get maxData(): number {
        return maxData;
      },
      send: function (data) {
        return wait<undefined>("ack", function () {
          socket.write(encodePacket(WRTE, LOCAL_ID, remoteId, data));
        });
      },
      hasData: function () {
        return inbox.length > 0;
      },
      receive: function () {
        const queued = inbox.shift();
        if (queued) return Promise.resolve(queued);
        return wait<Buffer>("data", function () {
          // the data arrives on its own
        });
      },
      close: function () {
        return new Promise<void>(function (done) {
          if (failure || closing) {
            done();
            return;
          }
          closing = true;
          socket.write(encodePacket(CLSE, LOCAL_ID, remoteId));
          socket.end();
          const timer = setTimeout(function () {
            socket.destroy();
            done();
          }, CLOSE_WAIT_MS);
          socket.on("close", function () {
            clearTimeout(timer);
            done();
          });
        });
      }
    };

    function onPacket(type: number, arg0: number, data: Buffer): void {
      if (type === CNXN) {
        clearTimeout(greetingTimer);
        socket.write(encodePacket(OPEN, LOCAL_ID, 0, buffers.fromString("sync:\0")));
      } else if (type === OKAY) {
        if (!remoteId) {
          remoteId = arg0;
          if (openTimer) clearTimeout(openTimer);
          openTimer = null;
          resolve(channel);
        } else if (ackWaiter) {
          const waiter = ackWaiter;
          ackWaiter = null;
          clearTimeout(waiter.timer);
          waiter.resolve();
        }
      } else if (type === WRTE) {
        socket.write(encodePacket(OKAY, LOCAL_ID, arg0));
        if (dataWaiter) {
          const waiter = dataWaiter;
          dataWaiter = null;
          clearTimeout(waiter.timer);
          waiter.resolve(data);
        } else {
          inbox.push(data);
        }
      } else if (type === CLSE && !closing) {
        fail(codedError("SDB_CLOSED", "The TV's sdbd closed the file service"));
      }
    }

    socket.on("connect", function () {
      socket.write(encodePacket(CNXN, ADB_VERSION, ADB_MAX_DATA, buffers.fromString("host::\0")));
    });
    socket.on("data", function (chunk: Buffer) {
      pending = Buffer.concat([pending, chunk]);
      while (!failure && pending.length >= 24) {
        const length = pending.readUInt32LE(12);
        if (length > ADB_MAX_DATA) {
          fail(codedError("SDB_CLOSED", "The TV's sdbd sent an oversized packet"));
          return;
        }
        if (pending.length < 24 + length) return;
        const type = pending.readUInt32LE(0);
        const arg0 = pending.readUInt32LE(4);
        const arg1 = pending.readUInt32LE(8);
        const body = pending.slice(24, 24 + length);
        pending = pending.slice(24 + length);
        if (type === CNXN) maxData = Math.min(arg1 || DEFAULT_MAX_DATA, ADB_MAX_DATA);
        onPacket(type, arg0, body);
      }
    });
    socket.on("error", function (error: NodeJS.ErrnoException) {
      const refused = error.code === "ECONNREFUSED" || error.code === "EHOSTUNREACH";
      fail(
        codedError(
          refused ? "SDB_UNREACHABLE" : "SDB_CLOSED",
          refused
            ? "The TV's sdbd is not reachable on this TV"
            : "The connection to the TV's sdbd failed: " + error.message
        )
      );
    });
    socket.on("close", function () {
      if (!closing) fail(codedError("SDB_CLOSED", "The TV's sdbd closed the connection"));
    });
  });
}

// Runs `job` on a fresh channel; a reset or a silence before the service opened is retried.
function withChannel<T>(settings: SdbOptions, job: (channel: Channel) => Promise<T>): Promise<T> {
  function attempt(count: number): Promise<T> {
    return openChannel(settings, count).then(
      function (channel) {
        return job(channel).then(
          function (value) {
            return channel.close().then(function () {
              return value;
            });
          },
          function (error: unknown) {
            return channel.close().then(function () {
              throw error;
            });
          }
        );
      },
      function (error: unknown) {
        const code = (error as CodedError).code;
        if (code === SILENT || (code === "SDB_CLOSED" && count < RETRY_ATTEMPTS)) {
          return new Promise<void>(function (done) {
            setTimeout(done, RETRY_DELAY_MS);
          }).then(function () {
            return attempt(count + 1);
          });
        }
        throw error;
      }
    );
  }
  return attempt(1);
}

// Reads exactly `count` bytes of the sync reply stream from `held` plus what arrives.
function reader(channel: Channel): { take(count: number): Promise<Buffer> } {
  let held: Buffer = buffers.alloc(0);
  return {
    take: function take(count: number): Promise<Buffer> {
      if (held.length >= count) {
        const out = held.slice(0, count);
        held = held.slice(count);
        return Promise.resolve(out);
      }
      return channel.receive().then(function (data) {
        held = Buffer.concat([held, data]);
        return take(count);
      });
    }
  };
}

function plainPath(value: string, root: string): boolean {
  return (
    value.startsWith(root) &&
    value.length > root.length &&
    isSafeShellToken(value) &&
    !value.split("/").some(function (part) {
      return part === "..";
    })
  );
}

/**
 * Reads a file under /home/owner/share/ (at most `maxBytes`, default 1 MiB).
 * Rejects with SDB_BAD_ARGUMENT for any other path, SDB_PULL_FAILED with the
 * TV's text (for example when the file does not exist) and SDB_PULL_TOO_BIG.
 */
export function sdbPull(
  remotePath: string,
  options?: SdbOptions & { maxBytes?: number }
): Promise<Buffer> {
  if (!plainPath(remotePath, PULL_ROOT)) {
    return Promise.reject(
      codedError("SDB_BAD_ARGUMENT", "Only files under " + PULL_ROOT + " can be read")
    );
  }
  const settings = options || {};
  const maxBytes = settings.maxBytes === undefined ? DEFAULT_PULL_MAX : settings.maxBytes;
  return withChannel(settings, function (channel) {
    const input = reader(channel);
    const parts: Buffer[] = [];
    const deadline = Date.now() + PULL_DEADLINE_MS;
    let total = 0;
    let empty = 0;
    function next(): Promise<Buffer> {
      if (Date.now() > deadline) {
        return Promise.reject(codedError("SDB_TIMEOUT", "The TV took too long to send the file"));
      }
      return input.take(SYNC_HEADER).then(function (head) {
        const id = head.toString("ascii", 0, 4);
        const length = head.readUInt32LE(4);
        if (id === "DONE") return Buffer.concat(parts);
        if (id === "FAIL") {
          if (length > MAX_FAIL_TEXT)
            throw codedError("SDB_CLOSED", "The TV sent an oversized reply");
          return input.take(length).then(function (text) {
            throw codedError("SDB_PULL_FAILED", text.toString("utf8"));
          });
        }
        if (id !== "DATA" || length > MAX_DATA_PIECE) {
          throw codedError("SDB_CLOSED", "The TV sent an unexpected reply");
        }
        empty = length === 0 ? empty + 1 : 0;
        if (empty > MAX_EMPTY_PIECES) throw codedError("SDB_CLOSED", "The TV sent empty data");
        total += length;
        if (total > maxBytes) {
          throw codedError("SDB_PULL_TOO_BIG", "The file is larger than " + String(maxBytes));
        }
        return input.take(length).then(function (piece) {
          parts.push(piece);
          return next();
        });
      });
    }
    const name = buffers.fromString(remotePath);
    return channel.send(syncMessage("RECV", name.length, name)).then(next);
  });
}

/**
 * Writes `data` to a file under /home/owner/share/tmp/sdk_tools/ in chunks of
 * the negotiated size. The timeout applies to each chunk, not to the file.
 * Rejects with SDB_BAD_ARGUMENT for any other path and SDB_PUSH_FAILED with
 * the TV's text when it refuses.
 */
export function sdbPush(
  data: Buffer,
  remotePath: string,
  options?: SdbOptions & { mode?: number; onProgress?: (sent: number, total: number) => void }
): Promise<void> {
  if (!plainPath(remotePath, PUSH_ROOT)) {
    return Promise.reject(
      codedError("SDB_BAD_ARGUMENT", "Only files under " + PUSH_ROOT + " can be written")
    );
  }
  const settings = options || {};
  const mode = settings.mode === undefined ? 0o644 : settings.mode;
  return withChannel(settings, function (channel) {
    const input = reader(channel);
    const target = buffers.fromString(remotePath + "," + String(mode));
    const size = Math.max(1, channel.maxData - SYNC_HEADER);
    // A refusal that arrives mid-push (a rejected SEND) is read at once, not after the whole file.
    function refused(): Promise<void> {
      if (!channel.hasData()) return Promise.resolve();
      return input.take(SYNC_HEADER).then(function (head) {
        const length = head.readUInt32LE(4);
        if (head.toString("ascii", 0, 4) !== "FAIL" || length > MAX_FAIL_TEXT) {
          throw codedError("SDB_CLOSED", "The TV sent an unexpected reply");
        }
        return input.take(length).then(function (text) {
          throw codedError("SDB_PUSH_FAILED", text.toString("utf8"));
        });
      });
    }
    function chunk(offset: number): Promise<void> {
      if (offset >= data.length) return Promise.resolve();
      const piece = data.slice(offset, offset + size);
      return refused()
        .then(function () {
          return channel.send(syncMessage("DATA", piece.length, piece));
        })
        .then(function () {
          if (settings.onProgress) settings.onProgress(offset + piece.length, data.length);
          return chunk(offset + piece.length);
        });
    }
    return channel
      .send(syncMessage("SEND", target.length, target))
      .then(function () {
        return chunk(0);
      })
      .then(function () {
        return channel.send(syncMessage("DONE", Math.floor(Date.now() / 1000)));
      })
      .then(function () {
        return input.take(SYNC_HEADER);
      })
      .then(function (head) {
        const id = head.toString("ascii", 0, 4);
        if (id === "OKAY") return;
        if (id !== "FAIL" || head.readUInt32LE(4) > MAX_FAIL_TEXT) {
          throw codedError("SDB_CLOSED", "The TV sent an unexpected reply");
        }
        return input.take(head.readUInt32LE(4)).then(function (text) {
          throw codedError("SDB_PUSH_FAILED", text.toString("utf8"));
        });
      });
  });
}
