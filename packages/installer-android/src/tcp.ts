// SPDX-License-Identifier: GPL-3.0-only
// The native side of the app, as the page sees it (TcpSocketPlugin.kt).

import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface NetworkInterfaceInfo {
  family: string;
  internal: boolean;
  address: string;
  netmask: string;
  /** The adapter's name. Android gives none: it leaves out mobile data and VPNs itself. */
  name?: string;
}

/** What an event brings: the socket or server, and what it is about. */
export interface Payload {
  id: number;
  data?: string;
  code?: string;
  message?: string;
  csr?: string;
  pub?: string;
  has?: string;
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
  /**
   * Serves the second exchange of docs/handoff.md at /handoff/<serveId> to `tvIp` only: gives it `public`
   * (hex), and what `answerExchange` set at each question after it. Reports "asked" with the TV's
   * `pub` and `has`, "shown", "told" when it got a 204 or a 410, "acked" and "contested".
   */
  serveExchange(options: {
    host: string;
    tvIp: string;
    serveId: string;
    public: string;
    ackWaitMs: number;
  }): Promise<{ id: number; port: number }>;
  /** `body` and `ack` with a 200 only; else empty. */
  answerExchange(options: { id: number; status: number; body: string; ack: string }): Promise<void>;
  /** `fetched`: a certificate of the second exchange was read, or a part of it. */
  stopServing(options: { id: number }): Promise<{ fetched: boolean }>;
  /**
   * Catches Samsung's sign-in redirect on 127.0.0.1 and ::1, port `port`, on `path` only; reports "signin" once.
   * Rejects when another app holds the port, since that app would get the redirect.
   */
  listenSignIn(options: { path: string; port: number }): Promise<void>;
  stopSignIn(): Promise<void>;
  httpGet(options: { url: string; timeoutMs: number }): Promise<{ status: number; body: string }>;
  /**
   * TizenShelf on the TV at `host`, by the TV's REST port: asked for (GET) or opened (POST). The TV's
   * Apps can be asked for only; no other app is let through.
   */
  tvApp(options: {
    host: string;
    id: string;
    method: "GET" | "POST";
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
      | "asked"
      | "shown"
      | "told"
      | "signin"
      | "network",
    handler: (payload: Payload) => void
  ): Promise<PluginListenerHandle>;
}

export const Tcp = registerPlugin<TcpPlugin>("Tcp");
