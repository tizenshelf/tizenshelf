// SPDX-License-Identifier: GPL-3.0-only
// The apps that wait for a review, from the one list that the catalog makes of its open pull
// requests (docs/waiting-list.md in the catalog). The list is not signed and its texts are
// strangers': each row is checked and cut here, and a row that does not hold is left out.
// The last list is kept on disk. Nothing is read or fetched before the first call.

import * as fs from "fs";
import { validateEntry, type CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { checkImage, imageInfo } from "@tizenshelf/core/dist/image";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import type { WaitingCard, WaitingRow } from "../page/state-types";
import { entryVersion, limitFetch } from "./catalog-sync";
import { readJson, writeFileAtomic, writeJsonAtomic } from "./state";
import { contains, plain } from "./util";

export const WAITING_BASE =
  "https://raw.githubusercontent.com/tizenshelf/tizenshelf-catalog/waiting/";
const MAX_LIST = 3 * 1024 * 1024;
const MAX_ROWS = 500;
const MAX_ENTRY = 32 * 1024;
/** The list is asked for again after this, or after what the server says (Retry-After). */
export const ASK_AGAIN_MS = 5 * 60 * 1000;
const MAX_WAIT_MS = 6 * 60 * 60 * 1000;
/** Without any answer (no network), the next look may be soon: nobody was asked. */
const OFFLINE_MS = 30 * 1000;
const OLD_MS = 12 * 60 * 60 * 1000;
const PICTURE_MAX = 16 * 1024;
const PICTURE_SIDE = 300;
const PICTURE = /^pictures\/([0-9a-f]{64})\.jpg$/;
const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** Where a package may come from: the TV asks no other host for a stranger. */
const DOWNLOADS = /^https:\/\/(github\.com|codeload\.github\.com|registry\.npmjs\.org)\//;
const PICTURES = "https://raw.githubusercontent.com/";

/** A row with what the page does not get: the whole entry. */
export type Row = WaitingRow & { entry: CatalogEntry | null };

interface Kept {
  etag?: string;
  /** When GitHub last said that this is its list (ISO). */
  checked: string;
  list: unknown;
}

export interface WaitingList {
  /** Fetches the list again unless that is too soon; never rejects. `true` when the list is fresh. */
  refresh: () => Promise<boolean>;
  /** The rows of the last list; empty without one. */
  rows: () => Row[];
  row: (pull: number) => Row | null;
  /** When the list was made and last checked, and how many apps did not fit; null without a list. */
  about: () => { made: string; checked: string; left: number; old: boolean } | null;
  loading: () => boolean;
  /** A kept picture of a row by its hash, or null. */
  picture: (sha256: string) => Buffer | null;
  /** The hashes of the pictures that are kept. */
  kept: () => string[];
  /** Fetches the pictures that the rows miss and forgets those of apps that left. */
  pictures: () => Promise<boolean>;
}

type Obj = Record<string, unknown>;

function object(value: unknown): Obj {
  return typeof value === "object" && value !== null ? (value as Obj) : {};
}

function count(value: unknown): number {
  return typeof value === "number" && value >= 0 && value < 1e6 ? Math.floor(value) : 0;
}

function isoDate(value: unknown): string {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return isNaN(at) ? "" : new Date(at).toISOString();
}

/** Kind to number; null when the list does not say, which is not the same as none. */
function kinds(value: unknown): Record<string, number> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Record<string, number> = {};
  Object.keys(value)
    .slice(0, 40)
    .forEach(function (kind) {
      if (/^[a-z][a-z-]{1,30}$/.test(kind)) out[kind] = count((value as Obj)[kind]);
    });
  return out;
}

function readCard(value: unknown): WaitingCard | null {
  if (typeof value !== "object" || value === null) return null;
  const card = value as Obj;
  const engines = typeof card.virustotal === "object" ? (card.virustotal as Obj | null) : null;
  return {
    findings: count(card.findings),
    kinds: kinds(card.kinds),
    clamav: plain(card.clamav, 40),
    osv: plain(card.osv, 40),
    yara: plain(card.yara, 40),
    emulator: plain(card.emulator, 40),
    emulatorKinds: kinds(card.emulatorKinds),
    virustotal: engines && {
      malicious: count(engines.malicious),
      suspicious: count(engines.suspicious)
    },
    reasons: (Array.isArray(card.reasons) ? card.reasons : []).slice(0, 6).map(function (reason) {
      // (one may name every address that the test saw: the page shows it whole)
      return plain(reason, 2000);
    })
  };
}

/** A stranger's entry, checked as the catalog checks it and cut to what the screen can show; throws. */
export function strangersEntry(value: unknown): CatalogEntry {
  if (JSON.stringify(value).length > MAX_ENTRY) throw new Error("The entry is too large");
  const entry = validateEntry(value);
  // It would run with its own name and code, as nobody has looked at it yet.
  if (entry.kind === "tpk") throw new Error("A native app cannot be tried");
  if (!DOWNLOADS.test(entry.artifact.url)) throw new Error("The download is on an unknown site");
  const cut: CatalogEntry = {
    ...entry,
    name: plain(entry.name, 80),
    summary: plain(entry.summary, 300),
    author: { ...entry.author, name: plain(entry.author.name, 80), confirmed: false }
  };
  if (cut.name === "") throw new Error("The entry has no name");
  if (entry.description) {
    // (its paragraphs stay)
    cut.description = entry.description
      .slice(0, 6000)
      .split("\n")
      .map(function (line) {
        return plain(line, 2000);
      })
      .join("\n");
  }
  if (entry.changes) cut.changes = plain(entry.changes, 600);
  if (entry.icon && !entry.icon.url.startsWith(PICTURES)) delete cut.icon;
  if (entry.screenshots) {
    cut.screenshots = entry.screenshots.filter(function (shot) {
      return shot.url.startsWith(PICTURES);
    });
  }
  delete cut.art;
  delete cut.localized;
  return cut;
}

function readRow(value: unknown): Row | null {
  const row = object(value);
  const pull = row.pull;
  if (typeof pull !== "number" || pull % 1 !== 0 || pull < 1 || pull > 1e7) return null;
  const blocked = row.blocked ? plain(object(row.blocked).code, 30) : "";
  let entry: CatalogEntry | null = null;
  try {
    if (blocked === "") entry = strangersEntry(row.entry);
  } catch {
    // not an entry this store can show: the row stays, and says that it cannot be tried
  }
  if (entry && row.id !== entry.id) entry = null;
  const picture = typeof row.picture === "string" ? PICTURE.exec(row.picture) : null;
  const card = readCard(row.card);
  return {
    pull: pull,
    title: plain(row.title, 120),
    author: plain(row.author, 45),
    opened: isoDate(row.opened),
    draft: row.draft === true,
    commit: COMMIT.test(String(row.commit)) ? String(row.commit) : "",
    change: row.change === "update" ? "update" : "new",
    card: card,
    app: entry && {
      id: entry.id,
      name: entry.name,
      summary: entry.summary,
      author: entry.author.name,
      category: entry.category,
      kind: entry.kind,
      version: plain(entryVersion(entry), 60),
      size: entry.artifact.size,
      minTizen: entry.minTizen
    },
    picture: entry?.icon ? entry.icon.sha256 : picture ? picture[1] : null,
    blocked: entry ? null : /^[a-z-]{1,30}$/.test(blocked) ? blocked : "entry",
    entry: entry
  };
}

/** The rows of a list, one for each pull request; throws when it is not a list this store can read. */
export function readList(value: unknown): { made: string; left: number; rows: Row[] } {
  const list = object(value);
  if (list.format !== 1 || !Array.isArray(list.apps)) throw new Error("Not a list of format 1");
  const seen: Record<number, true | undefined> = {};
  const rows: Row[] = [];
  (list.apps as unknown[]).slice(0, MAX_ROWS).forEach(function (item) {
    const row = readRow(item);
    if (!row || seen[row.pull]) return;
    seen[row.pull] = true;
    rows.push(row);
  });
  return { made: isoDate(list.made), left: count(list.left), rows: rows };
}

export function createWaitingList(d: {
  /** `<private>/testing` */
  dir: string;
  fetch: Fetch;
  now: () => Date;
  log: (event: string, detail?: unknown) => void;
}): WaitingList {
  const file = d.dir + "/list.json";
  const pictureDir = d.dir + "/pictures";
  let kept: Kept | null = null;
  let read: ReturnType<typeof readList> | null = null;
  let loaded = false;
  let failed = false;
  let nextAt = -Infinity;
  let running: Promise<boolean> | null = null;
  let onDisk: string[] = [];

  const load = function (): void {
    if (loaded) return;
    loaded = true;
    kept = readJson<Kept | null>(file, null);
    try {
      if (kept) read = readList(kept.list);
    } catch {
      kept = null;
    }
    try {
      onDisk = fs.readdirSync(pictureDir);
    } catch {
      // No picture yet.
    }
  };
  const later = function (ms: number): void {
    nextAt = d.now().getTime() + ms;
  };
  const picture = function (sha256: string): Buffer | null {
    if (!SHA256.test(sha256) || !contains(onDisk, sha256)) return null;
    try {
      return fs.readFileSync(pictureDir + "/" + sha256);
    } catch {
      return null;
    }
  };
  // (`etag` and `Retry-After` come with the headers, before the body)
  const ask = function (): Promise<boolean> {
    let etag: string | undefined;
    let wait = ASK_AGAIN_MS;
    let answered = false;
    return d
      .fetch(WAITING_BASE + "waiting.json", MAX_LIST, undefined, undefined, {
        etag: kept?.etag,
        told: function (headers) {
          answered = true;
          if (typeof headers.etag === "string") etag = headers.etag;
          const seconds = Number(headers["retry-after"]);
          if (seconds > 0) wait = Math.min(MAX_WAIT_MS, Math.max(wait, seconds * 1000));
        }
      })
      .then(
        function (data) {
          if (!data) throw new Error("There is no list");
          const list = JSON.parse(data.toString("utf8")) as unknown;
          read = readList(list);
          kept = { etag: etag, checked: d.now().toISOString(), list: list };
          writeJsonAtomic(file, kept);
        },
        function (error: unknown) {
          if ((error as { code?: unknown }).code !== "NOT_MODIFIED" || !kept) throw error;
          kept = { ...kept, checked: d.now().toISOString() };
        }
      )
      .then(
        function () {
          failed = false;
          later(wait);
          return true;
        },
        function (error: unknown) {
          failed = true;
          later(answered ? wait : OFFLINE_MS);
          d.log("waiting-list-failed", String(error));
          return false;
        }
      );
  };
  return {
    refresh: function () {
      load();
      if (running) return running;
      if (d.now().getTime() < nextAt) return Promise.resolve(!failed);
      const attempt = ask().then(function (fresh) {
        running = null;
        return fresh;
      });
      running = attempt;
      return attempt;
    },
    rows: function () {
      return read ? read.rows : [];
    },
    row: function (pull) {
      return (
        (read ? read.rows : []).find(function (row) {
          return row.pull === pull;
        }) ?? null
      );
    },
    about: function () {
      if (!read || !kept) return null;
      const age = d.now().getTime() - Date.parse(read.made);
      return {
        made: read.made,
        checked: kept.checked,
        left: read.left,
        old: failed || !(age < OLD_MS)
      };
    },
    loading: function () {
      return running !== null;
    },
    picture: picture,
    kept: function () {
      return onDisk;
    },
    pictures: function () {
      const rows = read ? read.rows : [];
      const wanted = rows
        .map(function (row) {
          return row.picture ?? "";
        })
        .filter(function (name, at, all) {
          return name !== "" && all.indexOf(name) === at;
        });
      onDisk = onDisk.filter(function (name) {
        if (contains(wanted, name)) return true;
        fs.unlinkSync(pictureDir + "/" + name);
        return false;
      });
      const fetch = limitFetch(d.fetch, 3);
      const missing = rows.filter(function (row, at) {
        const name = row.picture;
        return (
          name !== null &&
          !contains(onDisk, name) &&
          rows.findIndex(function (other) {
            return other.picture === name;
          }) === at
        );
      });
      return Promise.all(
        missing.map(function (row) {
          const name = String(row.picture);
          const icon = row.entry?.icon;
          const url = icon ? icon.url : WAITING_BASE + "pictures/" + name + ".jpg";
          return fetch(url, icon ? icon.size : PICTURE_MAX)
            .then(function (data) {
              if (!data) return false;
              if (icon) checkImage(data, icon, "icon");
              else {
                // (its name is the hash of the screenshot it was made from, not of itself)
                const info = imageInfo(data);
                const large = info.width > PICTURE_SIDE || info.height > PICTURE_SIDE;
                if (info.format !== "jpeg" || large || data.length > PICTURE_MAX) return false;
              }
              writeFileAtomic(pictureDir + "/" + name, data);
              onDisk.push(name);
              return true;
            })
            .then(undefined, function (error: unknown) {
              d.log("waiting-picture-failed", String(error));
              return false;
            });
        })
      ).then(function (done) {
        return done.some(Boolean);
      });
    }
  };
}
