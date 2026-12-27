// SPDX-License-Identifier: GPL-3.0-only
// The installer on a computer: the engine and the installer's page in one web view. The page's
// script (packages/installer/src/ui/client.ts) asks for "view" and posts to "act" as it does to the
// Node program's server; here the same requests are answered in the page, with no server.

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Action } from "@tizenshelf/installer/build/engine/index";
import type { InstallerState } from "@tizenshelf/installer/build/engine/types";
import { renderView, type ViewExtras } from "@tizenshelf/installer/build/ui/page";
import { checkForUpdate } from "@tizenshelf/installer/build/update-check";
import { startEngine } from "../../installer-android/src/host";
import { downloadUpdate, latestRelease } from "./update";

/** Work shorter than this shows nothing: the page keeps what it drew before. */
export const HOLD_MS = 400;

const WINDOWS_OR_MAC = /Windows|Macintosh/.test(navigator.userAgent);

const extras: ViewExtras = {
  update: null,
  firewall: WINDOWS_OR_MAC,
  quits: true
};

/** The page draws again now instead of at its next look. */
function changed(): void {
  window.dispatchEvent(new Event("tizenshelf-state"));
}

/** Settled unless the app is about to end for its update: what the person presses then waits for it. */
let ending: Promise<unknown> = Promise.resolve();
/** Settled once the engine has what the person pressed last. */
let handed: Promise<unknown> = Promise.resolve();

/**
 * Updates the app. On Windows and macOS it ends and the new one starts; on Linux the software app takes
 * over. That waits for the person's work: when a TV was chosen during the download, nothing is
 * installed, and the button is there again on the next page that may offer it. A failed check
 * leaves the link to the release page.
 */
async function update(latest: NonNullable<ViewExtras["update"]>): Promise<void> {
  const say = (install: typeof latest.install): void => {
    latest.install = install;
    changed();
  };
  say("busy");
  try {
    await downloadUpdate(latest.version);
    await handed;
    const { step, busy } = (await engine).now();
    if ((step === "find" || step === "done") && !busy) {
      const installed = invoke("update_install");
      if (WINDOWS_OR_MAC) ending = installed.catch(() => undefined);
      await installed;
    }
    say("ready");
  } catch (error) {
    console.error(error);
    say("failed");
  }
}

async function start(): Promise<{
  /** The state that the page draws. */
  state(): InstallerState;
  /** The state of the engine this moment. */
  now(): InstallerState;
  act(action: Action): Promise<void>;
}> {
  const { engine, act } = await startEngine("computer");
  // The state the page draws: work that starts is shown once it has lasted HOLD_MS, so a search
  // that ends sooner changes nothing on the screen.
  let shown = engine.state();
  let hold: ReturnType<typeof setTimeout> | undefined;
  engine.subscribe((state) => {
    if (state.busy && !shown.busy) {
      // Later states of the same work do not start the wait again: progress would hold it off.
      hold ??= setTimeout(() => {
        hold = undefined;
        shown = engine.state();
        changed();
      }, HOLD_MS);
      return;
    }
    clearTimeout(hold);
    hold = undefined;
    shown = state;
    changed();
  });
  // A newer installer, from one look at the releases a day: the app updates itself to it.
  void checkForUpdate({
    cacheFile: "/tizenshelf-installer/update-check.json",
    now: () => Date.now(),
    fetchJson: latestRelease
  }).then((latest) => {
    extras.update = latest && { ...latest, install: "ready" };
    changed();
  });
  return { state: () => shown, now: () => engine.state(), act };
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
    await ending;
    // The work runs on; the page asks for the view again.
    handed = (await engine).act(JSON.parse(init?.body as string) as Action);
    return new Response("accepted", { status: 202 });
  }
  if (route === "/update" && extras.update?.install === "ready") {
    void update(extras.update);
    return new Response("accepted", { status: 202 });
  }
  if (route === "/quit") {
    // The last window closed ends the app, as the window's own close button does.
    void getCurrentWindow().close();
    return new Response("accepted", { status: 202 });
  }
  if (route === "/network-settings") {
    void invoke("open_network_settings");
    return new Response("accepted", { status: 202 });
  }
  return pageFetch(input, init);
};
