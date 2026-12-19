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

// Ends the launch screen, and says whether the app's own page has loaded.
const LAUNCH_SCREEN_GOES =
  "if (window.screen && typeof window.screen.show === 'function') window.screen.show();" +
  " location.protocol === 'about:' ? 'loading' : document.readyState";

interface Message {
  id?: number;
  method?: string;
  params?: { frame?: { url?: string; parentId?: string } };
  result?: { result?: { value?: unknown } };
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
  let atSite = false;
  // the id of the call that ends the launch screen; the navigation follows its answer
  let launchScreenGone = 0;
  let ownPageLoads = false;
  const send = function (method: string, params?: object): number {
    nextId += 1;
    client.send(JSON.stringify({ id: nextId, method: method, params: params ?? {} }));
    return nextId;
  };
  const navigate = function (): void {
    send("Page.navigate", { url: options.websiteURL });
    log("cdp-navigate", { url: options.websiteURL });
  };
  const endLaunchScreen = function (): void {
    launchScreenGone = send("Runtime.evaluate", { expression: LAUNCH_SCREEN_GOES });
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
    if (message.id !== undefined && message.id === launchScreenGone) {
      launchScreenGone = 0;
      const state = message.result?.result?.value;
      // Left before it has loaded, the page gives the app's own Content-Security-Policy to the
      // site: the TV sets it late, on the page it then finds. The site's scripts are refused and
      // the screen stays black (seen on 5.0).
      ownPageLoads = state === "loading" || state === "interactive";
      if (ownPageLoads) log("cdp-own-page-loads");
      else navigate();
    }
    const frame = message.method === "Page.frameNavigated" ? message.params?.frame : undefined;
    if (frame && !frame.parentId) {
      // Some TVs load the app's own page again when the running app is opened again (seen on 3.0)
      const ownPage = frame.url?.startsWith("file:") === true;
      if (ownPage && atSite) navigate();
      atSite = !ownPage;
    }
    if (message.method === "Page.loadEventFired" && ownPageLoads) {
      ownPageLoads = false;
      endLaunchScreen();
    } else if (message.method === "Page.loadEventFired") {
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
  // The page DevTools drives is replaced before it may have drawn a frame, so it may never end the
  // TV's launch screen itself (shim.ts ready), and the site cannot: it has no screen.show. The TV
  // then keeps the launch screen over the site. It ends here, in the page, just before it goes.
  // The navigation waits for its answer: sent at once, it overtook the call in the page.
  endLaunchScreen();
  return function () {
    return loaded;
  };
}
