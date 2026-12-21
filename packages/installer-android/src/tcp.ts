// SPDX-License-Identifier: GPL-3.0-only
// The native side of the app, as the page sees it (TcpSocketPlugin.kt).

import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface NetworkInterfaceInfo {
  family: string;
  internal: boolean;
  address: string;
  netmask: string;
}

export interface TcpPlugin {
  /**
   * The TV's sdb port; or its remote control: port 8001, or 8002 with `ca`, a TLS connection that
   * trusts that root (PEM) only and checks no host name (the TV's certificate names no address).
   */
  connect(options: { host: string; port: number; ca?: string }): Promise<{ id: number }>;
  write(options: { id: number; data: string }): Promise<void>;
  /** Sends what is queued, then closes this side only; "close" follows when the TV closes its side. */
  end(options: { id: number }): Promise<void>;
  close(options: { id: number }): Promise<void>;
  /**
   * Serves `body` (base64) at /handoff/<serveId> to `tvIp` only and takes the acknowledgement of
   * docs/handoff.md; reports "fetched", "acked" and "contested", and "csr" with the certificate
   * request the store posts when it is asked for one. Resolves with the port.
   */
  serveOnce(options: {
    host: string;
    tvIp: string;
    serveId: string;
    key: string;
    body: string;
    ackWaitMs: number;
  }): Promise<{ id: number; port: number }>;
  stopServing(options: { id: number }): Promise<void>;
  /**
   * Catches Samsung's sign-in redirect on 127.0.0.1 and ::1, port `port`, on `path` only; reports "signin" once.
   * Rejects when another app holds the port, since that app would get the redirect.
   */
  listenSignIn(options: { path: string; port: number }): Promise<void>;
  stopSignIn(): Promise<void>;
  httpGet(options: { url: string; timeoutMs: number }): Promise<{ status: number; body: string }>;
  /**
   * TizenShelf or Samsung's Apps on the TV at `host`, by the TV's REST port: asked for (GET), opened
   * (POST) or closed (DELETE).
   */
  tvApp(options: {
    host: string;
    id: string;
    method: "GET" | "POST" | "DELETE";
    timeoutMs: number;
  }): Promise<{ status: number; body: string }>;
  httpPost(options: {
    url: string;
    headers: Record<string, string>;
    body: string;
  }): Promise<{ status: number; body: string }>;
  interfaces(): Promise<{ list: NetworkInterfaceInfo[] }>;
  addListener(
    event:
      | "data"
      | "close"
      | "error"
      | "fetched"
      | "acked"
      | "contested"
      | "notneeded"
      | "csr"
      | "signin"
      | "network",
    handler: (payload: {
      id: number;
      data?: string;
      code?: string;
      message?: string;
      csr?: string;
    }) => void
  ): Promise<PluginListenerHandle>;
}

export const Tcp = registerPlugin<TcpPlugin>("Tcp");
