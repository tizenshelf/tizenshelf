// SPDX-License-Identifier: GPL-3.0-only
// The installer on a phone: the engine of the desktop installer, headless in a WebView nobody sees.
// The native screens (MainActivity.kt) get its state on every change and send it actions.

import { registerPlugin } from "@capacitor/core";
import type { Action } from "@tizenshelf/installer/build/engine/index";
import { startEngine } from "./host";

/** The native screens: they take the engine's state as JSON (UiPlugin in MainActivity.kt). */
const Ui = registerPlugin<{ state(options: { json: string }): Promise<void> }>("Ui");

async function start(): Promise<void> {
  const { engine, act } = await startEngine("phone");
  (window as unknown as { tizenshelfAct: (action: Action) => void }).tizenshelfAct = act;
  engine.subscribe((state) => {
    void Ui.state({ json: JSON.stringify(state) });
  });
  // The first state, which may be a resumed step, lets the native splash go.
  void Ui.state({ json: JSON.stringify(engine.state()) });
}

void start();
