// SPDX-License-Identifier: GPL-3.0-only
// The app icons and screenshots the catalog pins, downloaded once, checked like a package and kept
// by their hash.

import * as fs from "fs";
import type { CatalogEntry, ImagePin } from "@tizenshelf/core/dist/catalog";
import { checkImage, type ImageKind } from "@tizenshelf/core/dist/image";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";
import { writeFileAtomic } from "./state";

const SHA256 = /^[0-9a-f]{64}$/;

export interface IconCache {
  /**
   * Downloads the icons and screenshots the entries pin that are not kept yet, one at a time, and
   * forgets the ones no entry pins any more. A download that fails or does not match its pin is left
   * out (the store shows the letter tile, or no screenshot) and tried again at the next sync.
   * Resolves once every one was tried.
   */
  sync(entries: CatalogEntry[], onKept?: () => void): Promise<unknown>;
  /**
   * Entry id to the hash of its kept icon, or "" for an icon given up after every try (the page
   * shows the letter tile); an icon still on its way is left out.
   */
  kept(entries: CatalogEntry[]): Record<string, string>;
  /** Entry id to the hashes of its kept screenshots, in the entry's order, for entries with any. */
  screenshots(entries: CatalogEntry[]): Record<string, string[]>;
  /** The kept icon or screenshot with this hash, or null. */
  read(sha256: string): Buffer | null;
  /** The entry's icon: the kept one, or downloaded and checked now; null when it has none or it fails. */
  iconOf(entry: CatalogEntry): Promise<Buffer | null>;
}

/** The waits before each new try of a picture that did not arrive. */
const RETRY_MS = [2000, 8000, 30000];

export function createIconCache(deps: {
  dir: string;
  fetch: Fetch;
  wait?: (ms: number) => Promise<void>;
}): IconCache {
  makeFolders(deps.dir);
  const wait =
    deps.wait ??
    function (ms: number): Promise<void> {
      return new Promise(function (resolve) {
        setTimeout(resolve, ms);
      });
    };
  const have: Record<string, boolean> = {};
  // Given up after every try.
  const gone: Record<string, boolean> = {};
  let names: string[] = [];
  try {
    names = fs.readdirSync(deps.dir);
  } catch {
    // No folder for them (a full disk, a file in its place): the letter tiles, and no store that
    // fails to start for want of pictures. Keeping one fails like any failed download.
  }
  names.forEach(function (name) {
    if (SHA256.test(name)) have[name] = true;
  });

  const read = function (sha256: string): Buffer | null {
    if (!SHA256.test(sha256) || !have[sha256]) return null;
    try {
      return fs.readFileSync(deps.dir + "/" + sha256);
    } catch {
      return null;
    }
  };

  const fetchIcon = function (pin: ImagePin, kind?: ImageKind): Promise<Buffer> {
    return deps.fetch(pin.url, pin.size + 1).then(function (data) {
      if (data === null) throw new Error("no picture at " + pin.url);
      checkImage(data, pin, kind ?? "icon");
      writeFileAtomic(deps.dir + "/" + pin.sha256, data);
      have[pin.sha256] = true;
      return data;
    });
  };

  return {
    sync: function (entries, onKept) {
      const wanted: Record<string, boolean> = {};
      const missing: { pin: ImagePin; kind?: ImageKind }[] = [];
      const want = function (pin: ImagePin, kind?: ImageKind): void {
        if (wanted[pin.sha256]) return;
        wanted[pin.sha256] = true;
        if (!have[pin.sha256]) missing.push({ pin: pin, kind: kind });
      };
      // Every shown entry's screenshots are kept, like icons (at most 8 MB an entry). Past a few
      // dozen apps in the catalog, fetch them when an app page opens instead.
      entries.forEach(function (entry) {
        if (entry.icon) want(entry.icon);
      });
      entries.forEach(function (entry) {
        (entry.screenshots ?? []).forEach(function (pin) {
          want(pin, "screenshot");
        });
        // the art prepared for the store: Home's backdrop and cards, the app page's backdrop
        if (entry.art?.hero) want(entry.art.hero, "hero");
        if (entry.art?.card) want(entry.art.card, "card");
      });
      Object.keys(have).forEach(function (sha256) {
        if (wanted[sha256] || !have[sha256]) return;
        have[sha256] = false;
        try {
          fs.unlinkSync(deps.dir + "/" + sha256);
        } catch {
          // Already gone.
        }
      });
      // Icons first, then the rest, three at a time; one that does not arrive is tried again
      // after each wait of RETRY_MS, and each kept picture is told at once (onKept).
      let next = 0;
      const one = function (
        item: { pin: ImagePin; kind?: ImageKind },
        tries: number
      ): Promise<void> {
        return fetchIcon(item.pin, item.kind).then(
          function () {
            if (onKept) onKept();
          },
          function () {
            if (tries >= RETRY_MS.length) {
              gone[item.pin.sha256] = true;
              return;
            }
            return wait(RETRY_MS[tries]).then(function () {
              return one(item, tries + 1);
            });
          }
        );
      };
      const worker = function (): Promise<void> {
        if (next >= missing.length) return Promise.resolve();
        next += 1;
        return one(missing[next - 1], 0).then(worker);
      };
      const workers: Promise<void>[] = [];
      // three at a time
      for (let i = 0; i < 3; i += 1) workers.push(worker());
      return Promise.all(workers);
    },
    kept: function (entries) {
      const map: Record<string, string> = {};
      entries.forEach(function (entry) {
        const sha256 = entry.icon?.sha256;
        if (sha256 && (have[sha256] || gone[sha256])) map[entry.id] = have[sha256] ? sha256 : "";
      });
      return map;
    },
    screenshots: function (entries) {
      const map: Record<string, string[]> = {};
      entries.forEach(function (entry) {
        const kept = (entry.screenshots ?? [])
          .map(function (pin) {
            return pin.sha256;
          })
          .filter(function (sha256) {
            return have[sha256];
          });
        if (kept.length > 0) map[entry.id] = kept;
      });
      return map;
    },
    read: read,
    iconOf: function (entry) {
      if (!entry.icon) return Promise.resolve(null);
      const kept = read(entry.icon.sha256);
      if (kept) return Promise.resolve(kept);
      return fetchIcon(entry.icon).then(
        function (data): Buffer | null {
          return data;
        },
        function () {
          return null;
        }
      );
    }
  };
}
