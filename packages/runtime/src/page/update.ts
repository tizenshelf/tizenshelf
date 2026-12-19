// SPDX-License-Identifier: GPL-3.0-only
// A page's look for an update of its app, and the update a site mod keeps for its next start.

// The service reads the store's notice file and answers the page. When that file is old, the page
// starts the store's service, which looks at the catalog and writes the file again; no store comes
// on screen.

import { sendToService } from "./tizen-calls";

export interface Update {
  version: string;
  /** The store's language, or "auto" for the TV's. */
  language: string;
}

export const STORE_SERVICE = "TizenShelf.Svc";
// The page asks its service again this long after each answer, while the store looks: 20 s in all.
const LOOK_AGAIN_MS = [2000, 3000, 5000, 10000];
const KEPT = "tizenshelf.offer";

/** Asks the app's `service` for an update to offer; `nothing` runs when there is none. */
export function lookForUpdate(
  service: string,
  found: (update: Update) => void,
  nothing?: () => void
): void {
  let asked = 0;
  const look = function (): void {
    sendToService(service, "notice", undefined, function (answer) {
      if (answer[0] === "ask") {
        found({ version: answer[1], language: answer[2] });
        return;
      }
      if (answer[0] !== "stale" || asked === LOOK_AGAIN_MS.length) {
        if (nothing) nothing();
        return;
      }
      if (asked === 0) sendToService(STORE_SERVICE, "check");
      setTimeout(look, LOOK_AGAIN_MS[asked]);
      asked += 1;
    });
  };
  look();
}

/** Keeps an update a site mod heard of while it ran: it is offered before the next start. */
export function keepUpdate(storage: Storage, update: Update): void {
  storage.setItem(KEPT, update.version + " " + update.language);
}

/**
 * The update kept for this start, or null; it is kept no more. The storage is the website's, which
 * may have written anything there. The app may have the update by now (`version`).
 */
export function takeUpdate(storage: Storage, version: string): Update | null {
  const kept = /^(\S{1,64}) (\S{1,16})$/.exec(storage.getItem(KEPT) || "");
  storage.removeItem(KEPT);
  return kept && kept[1] !== version ? { version: kept[1], language: kept[2] } : null;
}
