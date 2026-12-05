// SPDX-License-Identifier: GPL-3.0-only
// The update notice the packed apps read: /home/owner/share/tizenshelf/updates.json, written by the store only.

import * as fs from "fs";
import * as path from "path";
import { SHARED_DIR, writeSafely } from "@tizenshelf/runtime/build/service/files";

import { prepareShareDir } from "./share-dir";

export const NOTICE_FILE = SHARED_DIR + "/updates.json";

export interface NoticeApp {
  packageId: string;
  /** The version the store offers. */
  version: string;
}

/** `{ "apps": { "<packageId>": { "version": "1.9.0", "notified": false } } }`; no secrets, readable by every app. */
export function writeNoticeFile(apps: NoticeApp[], file: string): boolean {
  const body: Record<string, { version: string; notified: boolean }> = {};
  apps.forEach(function (app) {
    body[app.packageId] = { version: app.version, notified: false };
  });
  if (!prepareShareDir(path.dirname(file))) return false;
  if (!writeSafely(file, JSON.stringify({ apps: body }))) return false;
  try {
    fs.chmodSync(file, 420); // 0644
  } catch {
    return false;
  }
  return true;
}
