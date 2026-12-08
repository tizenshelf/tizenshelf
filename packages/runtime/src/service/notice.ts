// SPDX-License-Identifier: GPL-3.0-only
// The update notice, read by the service (the pages have no right to read the shared folder).

import * as path from "path";
import { isFresh, pendingNotice, type PendingNotice } from "../page/notice";
import { readSmallFile, SHARED_DIR, writeSafely } from "./files";

export const NOTICE_FILE = SHARED_DIR + "/updates.json";

/** Tells the store that the app asks about `version` itself (the store's service/asks.ts reads it). */
function tellStore(packageId: string, version: string, noticeFile: string): void {
  const file = path.join(path.dirname(noticeFile), "asked-" + packageId + ".json");
  writeSafely(file, JSON.stringify({ version: version }));
}

/**
 * The update the store named for this app, whatever its age and whether it was announced or not.
 * The page that asks for it offers it itself.
 */
export function knownNotice(
  packageId: string,
  noticeFile: string = NOTICE_FILE
): PendingNotice | null {
  const notice = pendingNotice(readSmallFile(noticeFile), packageId, null);
  if (notice) tellStore(packageId, notice.version, noticeFile);
  return notice;
}

/** Whether the store looked at its catalog in the last quarter of an hour. */
export function noticeFresh(now: number, noticeFile: string = NOTICE_FILE): boolean {
  return isFresh(readSmallFile(noticeFile), now);
}

/**
 * The page's question, answered as its app control data: ["ask", version, language] for an update
 * to offer now, ["fresh"] when there is none and the store has just looked, ["stale"] when the
 * store has not looked lately. Each version is offered once: the service keeps the one it
 * answered in its private folder (`notice-shown.json`).
 */
export function dueNotice(
  packageId: string,
  dataDir: string,
  now: number,
  noticeFile: string = NOTICE_FILE
): string[] {
  const raw = readSmallFile(noticeFile);
  // An old answer is not offered: the update may be in place already, or the TV offline.
  if (!isFresh(raw, now)) return ["stale"];
  const shownFile = path.join(dataDir, "notice-shown.json");
  const shown = readSmallFile(shownFile);
  let shownVersion: string | null = null;
  if (shown !== null) {
    try {
      const value = (JSON.parse(shown) as { version?: unknown }).version;
      if (typeof value === "string") shownVersion = value;
    } catch {
      shownVersion = null;
    }
  }
  const notice = pendingNotice(raw, packageId, shownVersion);
  if (!notice) return ["fresh"];
  writeSafely(shownFile, JSON.stringify({ version: notice.version }));
  tellStore(packageId, notice.version, noticeFile);
  return ["ask", notice.version, notice.language];
}
