// SPDX-License-Identifier: GPL-3.0-only
// A DevTools session that injects a site modification's script and opens the site.

import type { WebSocketClient } from "@tizenshelf/core/dist/websocket";
import type { Logger } from "./log";

export interface CdpOptions {
  client: WebSocketClient;
  websiteURL: string;
  userAgent: string | null;
  /** The module's main script. */
  script: string;
  /** Register it for every new document, or evaluate it after every load. */
  atDocumentStart: boolean;
  log: Logger;
}

interface Message {
  id?: number;
  method?: string;
  error?: { message?: string };
}

/**
 * Drives one page: user agent, injection, then the navigation. With
 * `atDocumentStart` the script is registered once and DevTools runs it in every
 * new document, so reloads and in-site navigation need nothing more; without it
 * the script is evaluated once per `Page.loadEventFired`. Returns whether a page has loaded yet.
 */
export function startSession(options: CdpOptions): () => boolean {
  const { client, log } = options;
  let nextId = 0;
  let loaded = false;
  const send = function (method: string, params?: object): void {
    nextId += 1;
    client.send(JSON.stringify({ id: nextId, method: method, params: params ?? {} }));
  };
  client.onMessage(function (text) {
    let message: Message;
    try {
      message = JSON.parse(text) as Message;
    } catch {
      return;
    }
    if (message.error)
      log("cdp-error", { id: message.id ?? null, message: message.error.message ?? "" });
    if (message.method === "Page.loadEventFired") {
      log("page-load");
      loaded = true;
      if (!options.atDocumentStart) send("Runtime.evaluate", { expression: options.script });
    }
  });
  log("cdp-open");
  send("Page.enable");
  if (options.userAgent !== null) {
    send("Network.enable");
    send("Network.setUserAgentOverride", { userAgent: options.userAgent });
  }
  if (options.atDocumentStart)
    send("Page.addScriptToEvaluateOnNewDocument", { source: options.script });
  send("Page.navigate", { url: options.websiteURL });
  log("cdp-navigate", { url: options.websiteURL });
  return function () {
    return loaded;
  };
}
