// SPDX-License-Identifier: GPL-3.0-only
// The phone app's Tcp plugin (packages/installer-android/src/tcp.ts), carried by the Rust host
// (src-tauri/src/main.rs). The bundle gives this module in place of Capacitor, so the phone app's
// Node shims run here unchanged.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { NetworkInterfaceInfo, Payload, TcpPlugin } from "../../installer-android/src/tcp";

export interface PluginListenerHandle {
  remove(): Promise<void>;
}

// The calls of one socket go one after the other: the host serves calls side by side, and the
// TV's sdbd must get the packets in the order the core wrote them.
const queues = new Map<number, Promise<unknown>>();
function inOrder<T>(id: number, call: () => Promise<T>): Promise<T> {
  const done = (queues.get(id) ?? Promise.resolve()).then(call, call);
  queues.set(
    id,
    done.catch(() => undefined)
  );
  return done;
}

const Tcp: TcpPlugin = {
  connect: async ({ host, port, ca }) => ({
    id: await invoke<number>("tcp_connect", { host, port, ca: ca ?? null })
  }),
  write: async ({ id, data }) => {
    await inOrder(id, () => invoke("tcp_write", { id, data }));
  },
  end: async ({ id }) => {
    await inOrder(id, () => invoke("tcp_end", { id }));
  },
  close: async ({ id }) => {
    await inOrder(id, () => invoke("tcp_close", { id }));
    queues.delete(id);
  },
  serveOnce: (options) => invoke("tcp_serve_once", { ...options }),
  serveExchange: (options) => invoke("tcp_serve_exchange", { ...options }),
  answerExchange: async (options) => {
    await invoke("tcp_answer_exchange", { ...options });
  },
  stopServing: async ({ id }) => ({ fetched: await invoke<boolean>("tcp_stop_serving", { id }) }),
  listenSignIn: async ({ path, port }) => {
    await invoke("tcp_listen_sign_in", { path, port });
  },
  stopSignIn: async () => {
    await invoke("tcp_stop_sign_in");
  },
  httpGet: ({ url, timeoutMs }) => invoke("tcp_http_get", { url, timeoutMs }),
  tvApp: ({ host, id, method, timeoutMs }) => invoke("tcp_tv_app", { host, id, method, timeoutMs }),
  httpPost: ({ url, headers, body }) => invoke("tcp_http_post", { url, headers, body }),
  interfaces: async () => ({ list: await invoke<NetworkInterfaceInfo[]>("tcp_interfaces") }),
  addListener: async (event, handler) => {
    const stop = await listen<Payload>("tcp:" + event, (message) => {
      handler(message.payload);
    });
    return {
      remove: () => {
        stop();
        return Promise.resolve();
      }
    };
  }
};

/** Capacitor's lookup, as the phone app's modules call it: only the Tcp plugin exists here. */
export function registerPlugin(name: string): TcpPlugin {
  if (name !== "Tcp") throw new Error("No plugin " + name + " on a computer");
  return Tcp;
}
