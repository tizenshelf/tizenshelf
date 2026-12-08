// SPDX-License-Identifier: GPL-3.0-only
// Which updates the person is to be asked about, by the store's own card and by the app's (the
// notice file): each version once, an urgent one at each opening of the store.

import * as path from "path";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import type { AppRecord } from "./apps";
import { entryVersion, sameVersion, type CatalogSync } from "./catalog-sync";
import { readJson, readUntrusted, writeJsonAtomic } from "./state";

const DAY_MS = 24 * 60 * 60 * 1000;

interface Kept {
  /** The version the store asked about. */
  asked?: string;
  /** The version last tried, and when (see `stamp`). */
  tried?: { version: string; at: number };
}

export interface AsksDeps {
  file: string;
  /** The notice file, next to which an app says what it asked about itself. */
  noticeFile: string;
  catalog: Pick<CatalogSync, "entry" | "usable">;
  now(): Date;
  /** The latest expiry a verified catalog timestamp gave: it was signed at most a day before; 0 for none. */
  signedUntil(): number;
}

export interface Asks {
  /** What the page is to ask about the update `next`: null for nothing, `why` when it is urgent. */
  ask(record: AppRecord, next: CatalogEntry): { why?: string } | null;
  /** The person was asked about the version the catalog offers. */
  asked(entryId: string): void;
  wasAsked: (record: AppRecord, version: string) => boolean;
  /** An update begins. If it ends well, its version is asked about no more anyway. */
  trying(entryId: string): void;
}

export function createAsks(deps: AsksDeps): Asks {
  const kept = readJson<Record<string, Kept | undefined>>(deps.file, {});
  const keep = function (entryId: string, change: (version: string) => Kept): void {
    const entry = deps.catalog.entry(entryId);
    if (!entry) return;
    kept[entryId] = { ...kept[entryId], ...change(entryVersion(entry)) };
    try {
      writeJsonAtomic(deps.file, kept);
    } catch {
      // A full disk: known until the service ends.
    }
  };
  /**
   * The time of a try. The TV's clock may be years off, or be put right at any time, but a signed
   * catalog bounds the time: where the clock does not fit, the bound's end stands in for it.
   */
  const stamp = function (): number {
    const now = deps.now().getTime();
    const until = deps.signedUntil();
    const fits = now >= until - DAY_MS && now <= until + 2 * DAY_MS;
    return until === 0 || fits ? now : until;
  };
  /**
   * Whether a day has not passed since the last try of this version, good or bad, cut short or not.
   * A clock far ahead does not end it: the catalog has then run out, and nothing is asked at all.
   */
  const pausing = function (entryId: string, version: string): boolean {
    const tried = kept[entryId]?.tried;
    if (!tried || !sameVersion(tried.version, version)) return false;
    return Math.max(deps.now().getTime(), deps.signedUntil() - DAY_MS) < tried.at + DAY_MS;
  };
  // Any app can write the file: at worst one card less, for an update that still waits in My apps.
  const askedInApp = function (packageId: string): unknown {
    const raw = readUntrusted(
      path.join(path.dirname(deps.noticeFile), "asked-" + packageId + ".json"),
      1024
    );
    try {
      return (JSON.parse(String(raw)) as { version?: unknown } | null)?.version;
    } catch {
      return undefined;
    }
  };
  const wasAsked = function (record: AppRecord, version: string): boolean {
    const asked = kept[record.entryId]?.asked;
    return (
      (asked !== undefined && sameVersion(asked, version)) ||
      askedInApp(record.packageId) === version
    );
  };
  return {
    ask: function (record, next) {
      const version = entryVersion(next);
      // The update would be refused.
      if (!deps.catalog.usable()) return null;
      // Signed is not enough: a version that merged without a person's approval is never urgent.
      const urgent = next.rollout.approvedBy === "human" ? next.urgent : undefined;
      if (urgent && sameVersion(urgent.version, version)) {
        return pausing(record.entryId, version) ? null : { why: urgent.reason };
      }
      return record.policy === "manual" || wasAsked(record, version) ? null : {};
    },
    asked: function (entryId) {
      keep(entryId, function (version) {
        return { asked: version };
      });
    },
    wasAsked: wasAsked,
    trying: function (entryId) {
      keep(entryId, function (version) {
        return { tried: { version: version, at: stamp() } };
      });
    }
  };
}
