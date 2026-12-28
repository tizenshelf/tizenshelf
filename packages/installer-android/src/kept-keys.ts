// SPDX-License-Identifier: GPL-3.0-only
// The key of each TV that this phone set up, for its next set-up (docs/handoff.md, "The next set-up").
// Each text is sealed with a key of the Android Keystore (KeyLockPlugin.kt) and lies in the app's
// own storage. To seal one asks nothing; to open one, the person unlocks the phone's screen lock.

import { registerPlugin } from "@capacitor/core";
import type { Keys } from "@tizenshelf/installer/build/engine/types";

const KeyLock = registerPlugin<{
  /** Rejects on a phone without a screen lock. */
  seal(options: { text: string }): Promise<{ sealed: string }>;
  /** Shows the phone's lock prompt; rejects when it is not passed, with the code "ended" when Android ended the key. */
  open(options: { sealed: string[] }): Promise<{ texts: string[] }>;
}>("KeyLock");

const nameFor = (duid: string): string => "tizenshelf-kept-key-" + duid;

/** The sealed key, then the sealed renewal. */
function read(duid: string): string[] {
  return JSON.parse(localStorage.getItem(nameFor(duid)) ?? "[]") as string[];
}

async function seal(duid: string, before: string[], text: string): Promise<void> {
  const { sealed } = await KeyLock.seal({ text });
  localStorage.setItem(nameFor(duid), JSON.stringify([...before, sealed]));
}

/** Android opens no prompt for an app out of sight: the question waits until the person is back. */
function inFront(): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState !== "hidden") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    document.addEventListener(
      "visibilitychange",
      () => {
        resolve();
      },
      { once: true }
    );
  });
}

export const keptKeys: Keys = {
  has: (duid) => read(duid).length > 0,
  save: (duid, text) => seal(duid, [], text),
  renew: async (duid, text) => {
    const [key] = read(duid);
    if (key) await seal(duid, [key], text);
  },
  load: async (duid) => {
    const sealed = read(duid);
    if (!sealed.length) return [];
    await inFront();
    return KeyLock.open({ sealed }).then(
      ({ texts }) => texts,
      (error: unknown) => ((error as { code?: unknown }).code === "ended" ? "gone" : "locked")
    );
  },
  forget: (duid) => {
    localStorage.removeItem(nameFor(duid));
  }
};
