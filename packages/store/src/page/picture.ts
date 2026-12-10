// SPDX-License-Identifier: GPL-3.0-only
// A kept picture: where the service serves it, and when an image of it is ready to show. Shared
// by the art (art.tsx) and the screenshots (app-shots.tsx).

import { BASE } from "./address";

/** Where the service serves a kept picture. */
export function pictureUrl(sha256: string): string {
  return BASE + "/icon/" + sha256;
}

/**
 * Calls `show` once `img` (its address set) is decoded: off the page's thread before it is shown
 * where the engine can (decode(), Chromium 64 and later), so no frame waits on a decode; else
 * once it is loaded. A loaded picture the engine would not decode ahead is shown all the same
 * (decoded in its frame, as a background was); a broken one never is.
 */
export function whenDecoded(img: HTMLImageElement, show: () => void): void {
  const loaded = (): boolean => img.complete && img.naturalWidth > 0;
  if (typeof (img as Partial<HTMLImageElement>).decode === "function")
    img.decode().then(show, () => {
      if (loaded()) show();
    });
  // (loaded already: no load event comes again)
  else if (loaded()) show();
  else img.onload = show;
}
