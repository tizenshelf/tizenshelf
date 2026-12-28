// SPDX-License-Identifier: GPL-3.0-only
// The app icons and screenshots the catalog pins, downloaded once, checked like a package and kept
// by their hash.

import * as crypto from "crypto";
import * as fs from "fs";
import type { CatalogEntry, ImagePin } from "@tizenshelf/core/dist/catalog";
import { checkImage, type ImageKind } from "@tizenshelf/core/dist/image";
import { letters } from "@tizenshelf/core/dist/letter-tile";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";
import { writeFileAtomic } from "./state";

const SHA256 = /^[0-9a-f]{64}$/;
/**
 * A drawing the page made once from a kept picture (a card, a veil...): the picture's hash, what it
 * is, and its format. It is kept beside the picture and goes with it.
 */
// (the kinds and their formats as the page names them, art.tsx madeName: a card says how its icon
// fills it; the number is the version of how they are drawn; l or r the page's direction)
const MADE =
  /^([0-9a-f]{64})\.(?:(?:card[0-9]{1,3}-(?:square|rounded|logo)|lit[0-9]{1,3}|tile[0-9]{1,3}|icon[0-9]{1,3}|veil[0-9]{1,3}[lr])\.png|(?:hero[0-9]{1,3}[lr]|soft[0-9]{1,3}|(?:shot|lift)[0-9]{1,3})\.jpg)$/;
/**
 * An app's letter tile (no icon, or one given up), named as the page names it (kit.tsx
 * letterHash): the hash of its id and first letter, which are all the tile shows. That of an app
 * that is only tried has two letters, on the colours of its own id (art.tsx keepLetters).
 */
export function letterOf(entry: CatalogEntry & { trial?: { id: string } }): string {
  const what = entry.trial
    ? entry.trial.id + "\n" + letters(entry.name)
    : entry.id + "\n" + String(entry.name.charAt(0).toUpperCase().charCodeAt(0));
  return crypto.createHash("sha256").update(what).digest("hex");
}
/** The largest drawing kept (a card or a veil is tens of KB). */
export const MADE_MAX = 512 * 1024;
/** All drawings together (a few hundred KB an app). */
const MADE_ALL = 64 * 1024 * 1024;

export interface IconCache {
  /**
   * Downloads the icons and screenshots the entries pin that are neither kept nor on their way from
   * an earlier sync, and forgets the ones no entry pins any more. A download that fails or does not match its pin is left
   * out (the store shows the letter tile, or no screenshot) and tried again at the next sync.
   * Resolves once every one it started was tried.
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
  read: (sha256: string) => Buffer | null;
  /** The entry's icon: the kept one, or downloaded and checked now; null when it has none or it fails. */
  iconOf(entry: CatalogEntry): Promise<Buffer | null>;
  /** The page's drawing of the entry's letter tile, or null until there is one. */
  tileOf: (entry: CatalogEntry) => Buffer | null;
  /** The page's drawings kept, by name (MADE). */
  made(): string[];
  /** Keeps a drawing of a kept picture; false when the name, the picture or the size is not one. */
  keepMade: (name: string, data: Buffer) => boolean;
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
  // the listed apps' letter tiles: their drawings are kept as a picture's are
  let tiles: Record<string, boolean> = {};
  // Given up after every try.
  const gone: Record<string, boolean> = {};
  // Waiting for its download, or for its next try, in a sync that still runs.
  const coming: Record<string, boolean> = {};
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

  // each kept drawing's size, by name
  let made: Record<string, number> = {};
  try {
    fs.readdirSync(deps.dir + "/made").forEach(function (name) {
      if (MADE.test(name)) made[name] = fs.statSync(deps.dir + "/made/" + name).size;
    });
  } catch {
    // As for the pictures: none kept, drawn again.
  }
  const madeBytes = function (): number {
    return Object.keys(made).reduce(function (n, name) {
      return n + made[name];
    }, 0);
  };
  const madeOf = function (name: string): string | null {
    const m = MADE.exec(name);
    return m && (have[m[1]] || tiles[m[1]]) ? m[1] : null;
  };

  // a picture by its hash, or a drawing by its name (made/...)
  const read = function (sha256: string): Buffer | null {
    const file =
      SHA256.test(sha256) && have[sha256] ? sha256 : madeOf(sha256) ? "made/" + sha256 : "";
    if (!file) return null;
    try {
      return fs.readFileSync(deps.dir + "/" + file);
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
        if (have[pin.sha256] || coming[pin.sha256]) return;
        coming[pin.sha256] = true;
        missing.push({ pin: pin, kind: kind });
      };
      // Every shown entry's screenshots are kept, like icons (at most 8 MB an entry). Past a few
      // dozen apps in the catalog, fetch them when an app page opens instead.
      tiles = {};
      entries.forEach(function (entry) {
        if (entry.icon) want(entry.icon);
        tiles[letterOf(entry)] = true;
      });
      entries.forEach(function (entry) {
        (entry.screenshots ?? []).forEach(function (pin) {
          want(pin, "screenshot");
        });
        // the art prepared for the store: Home's backdrop and cards, the app page's backdrop
        if (entry.art?.hero) want(entry.art.hero, "hero");
        if (entry.art?.card) want(entry.art.card, "card");
      });
      const still: Record<string, number> = {};
      Object.keys(made).forEach(function (name) {
        const m = MADE.exec(name);
        if (m && (wanted[m[1]] || tiles[m[1]])) {
          still[name] = made[name];
          return;
        }
        try {
          fs.unlinkSync(deps.dir + "/made/" + name);
        } catch {
          // Already gone.
        }
      });
      made = still;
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
            coming[item.pin.sha256] = false;
            if (onKept) onKept();
          },
          function () {
            if (tries >= RETRY_MS.length) {
              coming[item.pin.sha256] = false;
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
    made: function () {
      return Object.keys(made).filter(madeOf);
    },
    keepMade: function (name, data) {
      // (and what its name says: a PNG or a JPEG, as it is served)
      const png = data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
      const jpg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
      const room = MADE_ALL - madeBytes() + (made[name] ?? 0);
      if (!madeOf(name) || data.length > Math.min(MADE_MAX, room)) return false;
      if (!(name.endsWith(".png") ? png : jpg)) return false;
      try {
        makeFolders(deps.dir + "/made");
        writeFileAtomic(deps.dir + "/made/" + name, data);
      } catch {
        // A full disk: drawn again at the next start.
        return false;
      }
      made[name] = data.length;
      return true;
    },
    tileOf: function (entry) {
      const start = letterOf(entry) + ".tile";
      const name = Object.keys(made).find(function (file) {
        return file.startsWith(start);
      });
      return name === undefined ? null : read(name);
    },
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
