// SPDX-License-Identifier: GPL-3.0-only
// The installer on a phone: the engine of the desktop installer, headless in a WebView nobody sees.
// The native screens (MainActivity.kt) get its state on every change and send it actions.

import { registerPlugin } from "@capacitor/core";
import type { Action } from "@tizenshelf/installer/build/engine/index";
import type { InstallerState } from "@tizenshelf/installer/build/engine/types";
import { checkForUpdate, type Latest } from "@tizenshelf/installer/build/update-check";
import { startEngine } from "./host";
import { keptKeys } from "./kept-keys";

/** The native screens: they take the engine's state as JSON (UiPlugin in MainActivity.kt). */
const Ui = registerPlugin<{ state(options: { json: string }): Promise<void> }>("Ui");

/** GitHub's answer about the latest release. The API allows calls from any page (CORS). */
async function fetchJson(url: string): Promise<unknown> {
  const answer = await fetch(url, { headers: { accept: "application/vnd.github+json" } });
  if (!answer.ok) throw new Error("HTTP " + String(answer.status));
  return answer.json();
}

async function start(): Promise<void> {
  const { engine, act } = await startEngine("phone", keptKeys);
  (window as unknown as { tizenshelfAct: (action: Action) => void }).tizenshelfAct = (action) => {
    void act(action);
  };
  // A newer installer, from one look at the releases a day: the screens link to its release page.
  let update: Latest | null = null;
  const send = (state: InstallerState): void => {
    void Ui.state({ json: JSON.stringify({ ...state, update }) });
  };
  engine.subscribe(send);
  // The first state, which may be a resumed step, lets the native splash go.
  send(engine.state());
  update = await checkForUpdate({
    cacheFile: "/tizenshelf-installer/update-check.json",
    now: () => Date.now(),
    fetchJson
  });
  if (update) send(engine.state());
}

void start();
