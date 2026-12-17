// SPDX-License-Identifier: GPL-3.0-only
// Node's net.connect for the page: the same calls the core makes, carried by the TCP plugin.

import { Tcp } from "../tcp";

type Handler = (...args: unknown[]) => void;

const sockets = new Map<number, Socket>();
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  void Tcp.addListener("data", (payload) => {
    sockets.get(payload.id)?.emit("data", Buffer.from(payload.data ?? "", "base64"));
  });
  void Tcp.addListener("close", (payload) => {
    sockets.get(payload.id)?.emit("close");
    sockets.delete(payload.id);
  });
  void Tcp.addListener("error", (payload) => {
    const error = Object.assign(new Error(payload.message ?? "connection failed"), {
      code: payload.code
    });
    sockets.get(payload.id)?.emit("error", error);
  });
}

export class Socket {
  private handlers = new Map<string, Handler[]>();
  private id = 0;
  private closed = false;
  private ended = false;
  private queue: Buffer[] = [];
  // Settles once every write sent so far has reached the plugin's socket (or failed).
  private writes: Promise<unknown> = Promise.resolve();

  /** `ca`: a TLS connection that trusts this root (PEM) only, and checks no host name. */
  constructor(host: string, port: number, ca?: string) {
    listen();
    Tcp.connect({ host, port, ...(ca ? { ca } : {}) }).then(
      (answer) => {
        this.id = answer.id;
        sockets.set(answer.id, this);
        if (this.closed) {
          void Tcp.close({ id: answer.id });
          return;
        }
        this.emit("connect");
        for (const data of this.queue) this.send(data);
        this.queue = [];
        if (this.ended) this.halfClose();
      },
      (failure: unknown) => {
        const error = failure as { code?: string; message?: string };
        this.emit("error", Object.assign(new Error(error.message), { code: error.code }));
        this.emit("close");
      }
    );
  }

  on(event: string, handler: Handler): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }

  once(event: string, handler: Handler): this {
    const wrapper: Handler = (...args) => {
      this.removeListener(event, wrapper);
      handler(...args);
    };
    return this.on(event, wrapper);
  }

  removeListener(event: string, handler: Handler): this {
    this.handlers.set(
      event,
      (this.handlers.get(event) ?? []).filter((candidate) => candidate !== handler)
    );
    return this;
  }

  removeAllListeners(event?: string): this {
    if (event) this.handlers.delete(event);
    else this.handlers.clear();
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  private send(data: Buffer): void {
    // A failed write is a broken connection: it is reported, not left to a later timeout.
    const sent = Tcp.write({ id: this.id, data: data.toString("base64") }).catch(
      (failure: unknown) => {
        const error = failure as { code?: string; message?: string };
        this.emit("error", Object.assign(new Error(error.message), { code: error.code }));
      }
    );
    this.writes = this.writes.then(() => sent);
  }

  // Node takes text too: the WebSocket handshake is written as a string.
  write(data: Buffer | string): boolean {
    if (this.closed || this.ended) return false;
    const bytes = typeof data === "string" ? Buffer.from(data) : data;
    if (this.id) this.send(bytes);
    else this.queue.push(bytes);
    return true;
  }

  // Node's end(): what was written goes out first (sdbd must get the closing packet), then only our
  // side closes; the peer's close arrives as "close", and destroy() still cuts it short.
  end(): void {
    if (this.closed || this.ended) return;
    this.ended = true;
    if (this.id) this.halfClose();
  }

  private halfClose(): void {
    const id = this.id;
    void this.writes.then(() => (this.closed ? undefined : Tcp.end({ id }))).catch(() => undefined);
  }

  destroy(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.id) void Tcp.close({ id: this.id });
  }
}

export function connect(options: { host: string; port: number }): Socket {
  return new Socket(options.host, options.port);
}

export default { connect, Socket };
