// SPDX-License-Identifier: GPL-3.0-only
// The store's local port: the start that listens owns it and writes the token; a start that finds
// it taken asks whether a twin of this service holds it, or another program. It takes over from a
// twin when that one ends: Tizen 6.0 can run the service under two ids at once (page/address.ts).
// Another program's port it tries again later.

import * as fs from "fs";
import { readSmallFile } from "@tizenshelf/runtime/build/service/files";
import { probePort } from "./api";
import { createToken, loadToken, TOKEN_FILE } from "./private-data";
import { writeJsonAtomic } from "./state";
import { pruneTestStatus, type StatusMirror } from "./test-status";

const PROBLEM_FILE = "/port-problem.json";
// A page waits for the store while a twin that is ending still has the port.
const TWIN_LOOK_MS = 1000;

export interface PortDeps {
  dataDir: string;
  port: number;
  now: () => Date;
  log: (event: string, detail?: unknown) => void;
  mirror: StatusMirror;
  /** How long until the next try; 0 for none. */
  retryMs: number;
  retry: () => void;
  /** False once this start was stopped: it must not take the port any more. */
  wanted: () => boolean;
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
  if (d.retryMs > 0) {
    setTimeout(function () {
      if (d.wanted()) d.retry();
    }, d.retryMs);
  }
}

/** Whether a twin of this service has the port: only one can prove that it holds the token. */
function heldByTwin(d: PortDeps): Promise<boolean> {
  const token = readSmallFile(d.dataDir + "/" + TOKEN_FILE);
  return token === null ? Promise.resolve(false) : probePort(d.port, token.trim());
}

function afterTwin(d: PortDeps): void {
  setTimeout(
    function () {
      if (!d.wanted()) return;
      void heldByTwin(d).then(function (still) {
        if (still) afterTwin(d);
        else if (d.wanted()) d.retry();
      });
    },
    Math.min(d.retryMs, TWIN_LOOK_MS)
  );
}

/** The API could not listen. */
export function listenFailed(d: PortDeps, error: unknown): Promise<null> {
  const code = (error as { code?: unknown }).code;
  // Listening fails with an errno code (EADDRINUSE, EACCES, ...) or Node's own ERR_ code.
  d.log("api-not-started", String(code));
  if (code !== "EADDRINUSE") return Promise.resolve(null);
  // The port is taken, by a twin or by another program, which the page must not talk to.
  return heldByTwin(d).then(function (twin) {
    if (!twin) heldByOther(d);
    else if (d.retryMs > 0) afterTwin(d);
    return null;
  });
}
