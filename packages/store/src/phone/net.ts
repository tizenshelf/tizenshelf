// SPDX-License-Identifier: GPL-3.0-only
// The phone page's calls to the store's phone server (relative URLs: the page lives under /p/<path>/).

import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";

export interface PhoneJob {
  entryId: string;
  kind: string;
  state?: "queued" | "running";
  step?: string;
  percent?: number;
}
export interface PhoneState {
  apps: { entryId: string; status: "installed" | "installing"; version: string }[];
  queue: PhoneJob[];
  /** Entry id to the code of its last job's failure, until its next job. */
  failures?: Record<string, string>;
  catalog: { entries: CatalogEntry[] } | null;
  /** Entry id to the SHA-256 of its icon, for the apps whose icon the TV keeps. */
  icons?: Record<string, string>;
}
export type PairResult = "ok" | "bad" | "locked" | "error";

async function post(route: string, body: unknown): Promise<Response> {
  return fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

export async function pair(code: string): Promise<PairResult> {
  try {
    const reply = await post("pair", { code: code });
    if (reply.ok) return "ok";
    return reply.status === 429 ? "locked" : reply.status === 403 ? "bad" : "error";
  } catch {
    return "error";
  }
}

/**
 * What the QR put after the #: the pairing code, and from an app page's QR the app's id after a
 * slash (#K7QF/tizentube). The id is only ever compared with the catalog's ids: one that is not
 * an id's shape is dropped, and one the catalog does not list shows the list.
 */
export function readAddress(hash: string): { code: string; app: string | null } {
  const [code, app] = hash.slice(1, 64).split("/");
  return {
    code: code.toUpperCase(),
    app: app && /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(app) ? app : null
  };
}

/** The trimmed state, "unpaired" when the session is gone, null when the TV cannot be reached. */
export async function loadState(): Promise<PhoneState | "unpaired" | null> {
  try {
    const reply = await fetch("state");
    if (reply.status === 401) return "unpaired";
    return reply.ok ? ((await reply.json()) as PhoneState) : null;
  } catch {
    return null;
  }
}

/** Resolves with the refusal's code, or "" when the install was queued. */
export async function install(entryId: string): Promise<string> {
  try {
    const reply = await post("install", { entryId: entryId });
    if (reply.ok) return "";
    return ((await reply.json()) as { code?: string }).code ?? "INTERNAL";
  } catch {
    return "NETWORK";
  }
}

/** The version the catalog entry pins, from its source. */
export function versionOf(entry: CatalogEntry): string {
  const source = entry.source;
  return source.type === "npm" ? source.version : source.tag.replace(/^v/, "");
}
