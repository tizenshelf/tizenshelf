// SPDX-License-Identifier: GPL-3.0-only
// The store's local port: the start that listens owns it and writes the token; a start that finds
// it taken asks whether a twin of this service holds it, or another program, and tries again later.

import * as fs from "fs";
import { readSmallFile } from "@tizenshelf/runtime/build/service/files";
import { probePort } from "./api";
import { createToken, loadToken, TOKEN_FILE } from "./private-data";
import { writeJsonAtomic } from "./state";
import { pruneTestStatus, type StatusMirror } from "./test-status";

const PROBLEM_FILE = "/port-problem.json";

export interface PortDeps {
  dataDir: string;
  port: number;
  now: () => Date;
  log: (event: string, detail?: unknown) => void;
  mirror: StatusMirror;
  /** How long until the next try; 0 for none. */
  retryMs: number;
  retry: () => void;
}

/** This start listens: the token of this start, and no port problem left over. */
export function claimPort(dir: string, now: Date): void {
  try {
    createToken(dir);
  } catch {
    // A full disk: the token of the start before stays. Without one there is no store.
    loadToken(dir);
  }
  // The status logs test builds leave in the shared folder are the store's to clear.
  pruneTestStatus(now);
  try {
    fs.unlinkSync(dir + PROBLEM_FILE);
  } catch {
    // There was none.
  }
}

function heldByOther(d: PortDeps): void {
  d.log("port-held-by-other");
  d.mirror("port", { held: true });
  try {
    writeJsonAtomic(d.dataDir + PROBLEM_FILE, { at: d.now().toISOString() });
  } catch {
    // The log and the status mirror have it.
  }
  if (d.retryMs > 0) setTimeout(d.retry, d.retryMs);
}

/** The API could not listen. */
export function listenFailed(d: PortDeps, error: unknown): Promise<null> {
  const code = (error as { code?: unknown }).code;
  // Listening fails with an errno code (EADDRINUSE, EACCES, ...) or Node's own ERR_ code.
  d.log("api-not-started", String(code));
  if (code !== "EADDRINUSE") return Promise.resolve(null);
  // The port is taken. A twin of this service can prove it holds the token; anything else is
  // another program sitting on the store's port, which the page must not talk to.
  const token = readSmallFile(d.dataDir + "/" + TOKEN_FILE);
  const twin = token === null ? Promise.resolve(false) : probePort(d.port, token.trim());
  return twin.then(function (isTwin) {
    if (!isTwin) heldByOther(d);
    return null;
  });
}
