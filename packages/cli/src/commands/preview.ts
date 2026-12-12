// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf preview: shows a catalog entry file on a TV before the entry is in the catalog.

// The store on the TV checks the entry as the catalog does and shows it on Home and on its own
// app page, where it can be installed as a development app. The TV keeps it until it restarts.
// The pairing is kept per TV address in the user's cache folder, so the next run needs no code
// while the store's page stays open.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { validateEntry } from "@tizenshelf/core";
import { parseArgs, target, UsageError } from "../flags.js";
import { defaultPost, phonePageOf, type DevDeps } from "./dev.js";

export interface PreviewDeps {
  post?: DevDeps["post"];
  /** Where the pairings are kept. Default: <cache folder>/tizenshelf/tv-sessions.json. */
  sessionsFile?: string;
}

function defaultSessionsFile(): string {
  const cache = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  return join(cache, "tizenshelf", "tv-sessions.json");
}

function readSessions(file: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

function refused(status: number, body: unknown): Error {
  const reply = (body ?? {}) as { code?: string; message?: string };
  if (reply.code === "DEV_CLOSED") {
    return new Error("Open Settings > For developers on the TV, then run this again");
  }
  if (status === 401) {
    return new Error("The TV does not know this computer any more: give --code CODE again");
  }
  return new Error("The TV refused the entry: " + (reply.message ?? reply.code ?? String(status)));
}

/** `tizenshelf preview ENTRY --tv ADDRESS [--code CODE]`. */
export async function previewCommand(
  args: string[],
  out: (line: string) => void,
  deps: PreviewDeps = {}
): Promise<number> {
  const parsed = parseArgs(args);
  const tv = parsed.flags.get("tv");
  if (!tv) {
    throw new UsageError("preview needs --tv ADDRESS, from Settings > For developers on the TV");
  }
  const file = target(parsed, "preview");
  // the catalog's own check first: a mistake is named here, not after a trip to the TV
  const entry = validateEntry(JSON.parse(readFileSync(file, "utf8")));
  const page = phonePageOf(tv);
  const post = deps.post ?? defaultPost;
  const sessionsFile = deps.sessionsFile ?? defaultSessionsFile();
  const sessions = readSessions(sessionsFile);
  const code = parsed.flags.get("code");
  let cookie = sessions[page] as string | undefined;
  if (code) {
    const paired = await post(page + "pair", { code });
    if (paired.status !== 200 || !paired.cookie) {
      throw new Error(
        "The TV does not know that code: use the one Settings > For developers shows now"
      );
    }
    cookie = paired.cookie;
  }
  if (!cookie) throw new UsageError("The first run on a TV needs --code CODE");
  const sent = await post(page + "dev/preview", { entry }, cookie);
  if (sent.status !== 200) throw refused(sent.status, sent.body);
  mkdirSync(dirname(sessionsFile), { recursive: true });
  writeFileSync(sessionsFile, JSON.stringify({ ...sessions, [page]: cookie }), { mode: 0o600 });
  out(`"${entry.name}" is on the TV, not in the catalog, until the TV restarts`);
  return 0;
}
