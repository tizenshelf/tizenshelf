// SPDX-License-Identifier: GPL-3.0-only
// The installer on a computer: the engine and the installer's page in one web view. The page's
// script (packages/installer/src/ui/client.ts) asks for "view" and posts to "act" as it does to the
// Node program's server; here the same requests are answered in the page, with no server.

import { invoke } from "@tauri-apps/api/core";
import type { Action } from "@tizenshelf/installer/build/engine/index";
import type { InstallerState } from "@tizenshelf/installer/build/engine/types";
import { renderView, type ViewExtras } from "@tizenshelf/installer/build/ui/page";
import { checkForUpdate } from "@tizenshelf/installer/build/update-check";
import { startEngine } from "../../installer-android/src/host";

/** Work shorter than this shows nothing: the page keeps what it drew before. */
export const HOLD_MS = 400;

const extras: ViewExtras = {
  update: null,
  firewall: /Windows|Macintosh/.test(navigator.userAgent)
};

async function start(): Promise<{ state(): InstallerState; act(action: Action): void }> {
  const { engine, act } = await startEngine("computer");
  // The state the page draws: work that starts is shown once it has lasted HOLD_MS, so a search
  // that ends sooner changes nothing on the screen.
  let shown = engine.state();
  let hold: ReturnType<typeof setTimeout> | undefined;
  const changed = (): void => {
    window.dispatchEvent(new Event("tizenshelf-state"));
  };
  engine.subscribe((state) => {
    clearTimeout(hold);
    if (state.busy && !shown.busy) {
      hold = setTimeout(() => {
        shown = engine.state();
        changed();
      }, HOLD_MS);
      return;
    }
    shown = state;
    changed();
  });
  // A newer installer, from one look at the releases a day: the page links to it.
  void checkForUpdate({
    cacheFile: "/tizenshelf-installer/update-check.json",
    now: () => Date.now(),
    fetchJson: (url) =>
      fetch(url, { headers: { accept: "application/vnd.github+json" } }).then((answer) =>
        answer.ok ? answer.json() : Promise.reject(new Error("HTTP " + String(answer.status)))
      )
  }).then((latest) => {
    extras.update = latest;
    changed();
  });
  return { state: () => shown, act };
}

const engine = start();
const pageFetch = window.fetch.bind(window);

// The page asks by address only, and posts its action as text.
window.fetch = async (input, init) => {
  const route = new URL(input as string, location.href).pathname;
  if (route === "/view") {
    const html = renderView((await engine).state(), extras);
    // The first view is up: a run with --self-check ends here.
    void invoke("page_ready");
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  if (route === "/act") {
    // The work runs on; the page asks for the view again.
    (await engine).act(JSON.parse(init?.body as string) as Action);
    return new Response("accepted", { status: 202 });
  }
  if (route === "/network-settings") {
    void invoke("open_network_settings");
    return new Response("accepted", { status: 202 });
  }
  return pageFetch(input, init);
};
