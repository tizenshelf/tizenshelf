// SPDX-License-Identifier: GPL-3.0-only
// Report triage: which listed apps are under review, and holding their updates back.

import { readdirSync, writeFileSync } from "node:fs";
import { httpJson, type JsonGet } from "./resolve.js";

/** One open report issue, as the form filled it in. */
export interface Report {
  app: string;
  /** The reporter's login and when their account was made. */
  author: string;
  authorCreatedAt: string;
  createdAt: string;
}

export const MIN_ACCOUNT_DAYS = 90;
export const REPORTS_TO_PAUSE = 3;
const DAY_MS = 86_400_000;

/**
 * The listed apps that are under review: 3 reports from different accounts
 * that were older than 90 days when they wrote, or 1 from a trusted reporter
 * (who needs no age). A report for an app that is not listed, or a second
 * one from the same account, counts for nothing, so a flood of new accounts
 * moves nothing. Only open reports count: closing one says a person looked.
 */
export function underReview(
  reports: Report[],
  listed: ReadonlySet<string>,
  trusted: ReadonlySet<string>
): string[] {
  const accounts = new Map<string, Set<string>>();
  for (const report of reports) {
    if (!listed.has(report.app)) continue;
    const login = report.author.toLowerCase();
    const age = Date.parse(report.createdAt) - Date.parse(report.authorCreatedAt);
    if (trusted.has(login)) {
      accounts.set(report.app, new Set([...(accounts.get(report.app) ?? []), "\0trusted"]));
    } else if (age >= MIN_ACCOUNT_DAYS * DAY_MS) {
      accounts.set(report.app, new Set([...(accounts.get(report.app) ?? []), login]));
    }
  }
  return [...accounts]
    .filter(([, who]) => who.has("\0trusted") || who.size >= REPORTS_TO_PAUSE)
    .map(([app]) => app)
    .sort();
}

/** The app id the report form wrote ("### App id" followed by the answer). */
export function appOf(body: string): string | undefined {
  return /^### App id[^\S\n]*\n\s*([a-z0-9-]+)[^\S\n]*$/m.exec(body.replace(/\r/g, ""))?.[1];
}

/** The live source: open issues labelled `report`, and each author's account age. */
export async function liveReports(repo: string, get: JsonGet = httpJson): Promise<Report[]> {
  const reports: Report[] = [];
  const created = new Map<string, string>();
  for (let page = 1; page <= 10; page += 1) {
    const issues = (await get(
      `https://api.github.com/repos/${repo}/issues?labels=report&state=open&per_page=100&page=${String(page)}`
    )) as { body?: string; created_at: string; user: { login: string }; pull_request?: unknown }[];
    for (const issue of issues) {
      const app = appOf(issue.body ?? "");
      if (!app || issue.pull_request) continue;
      const login = issue.user.login;
      let since = created.get(login);
      if (since === undefined) {
        const user = (await get(`https://api.github.com/users/${login}`)) as {
          created_at: string;
        };
        since = user.created_at;
        created.set(login, since);
      }
      reports.push({
        app,
        author: login,
        authorCreatedAt: since,
        createdAt: issue.created_at
      });
    }
    if (issues.length < 100) break;
  }
  return reports;
}

/** `triage --repo OWNER/NAME --entries DIR --out FILE [--trusted a,b]`: writes {"ids": [...]}. */
export async function triageCommand(
  flags: { repo: string; entries: string; out: string; trusted: string },
  out: (line: string) => void,
  reports?: Report[]
): Promise<void> {
  const listed = new Set(
    readdirSync(flags.entries)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
  );
  const trusted = new Set(
    flags.trusted
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean)
  );
  const ids = underReview(reports ?? (await liveReports(flags.repo)), listed, trusted);
  writeFileSync(flags.out, JSON.stringify({ ids }, null, 2) + "\n");
  out(`under review: ${ids.join(",") || "-"}`);
}

const pinOf = (data: Buffer): string => {
  const source = (JSON.parse(data.toString("utf8")) as { source: Record<string, string> }).source;
  return source.type === "npm" ? source.version : source.tag;
};

/**
 * Publish's rule for entries under review: when the new file pins another
 * version than the one published now, the published file stays. An entry that
 * was never published, or whose version did not move, goes out as it is; an
 * entry is never removed here.
 */
export function holdUnderReview<T extends { path: string; data: Buffer }>(
  files: T[],
  ids: readonly string[],
  published: (path: string) => Buffer | undefined
): T[] {
  return files.map((file) => {
    if (!ids.some((id) => file.path === id + ".json")) return file;
    const old = published(file.path);
    return old && pinOf(old) !== pinOf(file.data) ? { ...file, data: old } : file;
  });
}
