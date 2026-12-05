// SPDX-License-Identifier: GPL-3.0-only
// The update notice, read by the service (the pages have no right to read the shared folder).

import * as path from "path";
import { pendingNotice } from "../page/notice";
import { readSmallFile, SHARED_DIR, writeSafely } from "./files";

export const NOTICE_FILE = SHARED_DIR + "/updates.json";

/**
 * The version to announce, if the store wrote one for this app that was not
 * announced yet. The service keeps what it announced in its private folder
 * (`notice-shown.json`), so each version is announced once.
 */
export function dueNotice(
  packageId: string,
  dataDir: string,
  noticeFile: string = NOTICE_FILE
): string | null {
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
  const notice = pendingNotice(readSmallFile(noticeFile), packageId, shownVersion);
  if (!notice) return null;
  writeSafely(shownFile, JSON.stringify({ version: notice.version }));
  return notice.version;
}
