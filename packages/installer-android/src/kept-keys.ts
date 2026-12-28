// SPDX-License-Identifier: GPL-3.0-only
// The key of each TV that this phone set up, for its next set-up (docs/handoff.md, "The next set-up").
// Each text is sealed with a key of the Android Keystore, one for each TV (KeyLockPlugin.kt), and lies in
// the app's own storage. To seal one asks nothing; to open one, the person unlocks the phone's screen lock.

import { registerPlugin } from "@capacitor/core";
import type { Keys } from "@tizenshelf/installer/build/engine/types";

const KeyLock = registerPlugin<{
  /** Rejects on a phone without a screen lock. */
  seal(options: { duid: string; text: string }): Promise<{ sealed: string }>;
  /** Shows the phone's lock prompt; rejects when it is not passed, with the code "ended" when Android ended the key. */
  open(options: { duid: string; sealed: string[] }): Promise<{ texts: string[] }>;
  forget(options: { duid: string }): Promise<void>;
}>("KeyLock");

const nameFor = (duid: string): string => "tizenshelf-kept-key-" + duid;

interface Kept {
  /** The hash of the author key, in clear: a renewal for another key is not kept. */
  author: string;
  /** The sealed key, then the sealed renewal. */
  sealed: string[];
}

function read(duid: string): Kept | null {
  return JSON.parse(localStorage.getItem(nameFor(duid)) ?? "null") as Kept | null;
}

async function seal(duid: string, { author, sealed }: Kept, text: string): Promise<void> {
  const added = await KeyLock.seal({ duid, text });
  const kept: Kept = { author, sealed: [...sealed, added.sealed] };
  localStorage.setItem(nameFor(duid), JSON.stringify(kept));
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
  has: (duid) => read(duid) !== null,
  save: (duid, text, author) => seal(duid, { author, sealed: [] }, text),
  renew: async (duid, text, author) => {
    const kept = read(duid);
    if (kept?.author === author) await seal(duid, { author, sealed: [kept.sealed[0]] }, text);
  },
  load: async (duid) => {
    const kept = read(duid);
    if (!kept) return [];
    await inFront();
    return KeyLock.open({ duid, sealed: kept.sealed }).then(
      ({ texts }) => texts,
      (error: unknown) => ((error as { code?: unknown }).code === "ended" ? "gone" : "locked")
    );
  },
  forget: (duid) => {
    localStorage.removeItem(nameFor(duid));
    void KeyLock.forget({ duid });
  }
};
