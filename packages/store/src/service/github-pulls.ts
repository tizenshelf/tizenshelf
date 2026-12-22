// SPDX-License-Identifier: GPL-3.0-only
// GitHub's own way to the pull requests of the catalog that wait for review, for when the list of
// waiting apps (waiting-list.ts) cannot be had: one request for their names, five for the app of
// one of them. GitHub answers 60 requests an hour, so nothing here is asked ahead.

import { codedError } from "@tizenshelf/core/dist/errors";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";
import { plain } from "./util";

const REPO = "tizenshelf/tizenshelf-catalog";
const API = "https://api.github.com/repos/" + REPO;
// One page of 100, GitHub's most: a minute's refresh of more pages would pass its 60 an hour. 77
// waiting pull requests answered with 371 KB (21 Dec).
const SEARCH =
  "https://api.github.com/search/issues?per_page=100&q=repo:" +
  REPO +
  "+is:pr+is:open+label:needs-review";
/** A pull request list is fetched again after a minute: GitHub allows 60 requests an hour. */
const LIST_MS = 60000;
const MAX_ANSWER = 1024 * 1024;
const ENTRY_FILE = /^apps\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\.json$/;
const LOGIN = /^[A-Za-z0-9-]{1,39}(\[bot\])?$/;
const SHA = /^[0-9a-f]{40}$/;
const FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

export interface PullView {
  number: number;
  title: string;
  user: string;
}

/** A pull request's app: its entry as it was written, not checked, and what the scan's card says. */
export interface PullEntry {
  entry: unknown;
  author: string;
  commit: string;
  clamav: string;
  virustotal: { malicious: number; suspicious: number } | null;
}

export interface GithubPulls {
  /** The pull requests waiting for review, as last fetched. */
  pulls(): PullView[];
  /** Fetches the list again, unless the last one is less than a minute old. */
  refresh(): Promise<void>;
  /** The app of a pull request, at the commit its review card reported on. */
  entryOf(pull: number): Promise<PullEntry>;
  /** What became of a pull request; null while it is open. */
  answerTo(pull: number): Promise<{ what: "approved" | "closed"; at: string } | null>;
}

/** A GitHub answer as JSON; anything else is GitHub being out of reach. */
function json(fetch: Fetch, url: string): Promise<Record<string, unknown>> {
  return fetch(url, MAX_ANSWER).then(
    function (data) {
      if (!data) throw codedError("GITHUB_UNREACHABLE", "GitHub has no " + url);
      try {
        return JSON.parse(data.toString("utf8")) as Record<string, unknown>;
      } catch {
        throw codedError("GITHUB_UNREACHABLE", "GitHub's answer is not JSON");
      }
    },
    function () {
      throw codedError("GITHUB_UNREACHABLE", "GitHub cannot be reached");
    }
  );
}

/** The rows of a search answer; a row this store does not understand is left out. */
export function readPulls(answer: Record<string, unknown>): PullView[] {
  const items = Array.isArray(answer.items) ? (answer.items as Record<string, unknown>[]) : [];
  const rows: PullView[] = [];
  items.forEach(function (item) {
    const user = (item.user ?? {}) as { login?: unknown };
    if (typeof item.number !== "number" || typeof user.login !== "string") return;
    if (!LOGIN.test(user.login) || !item.pull_request) return;
    rows.push({ number: item.number, title: plain(item.title, 120), user: user.login });
  });
  return rows;
}

/** What the review card says of the two virus checks; null when there is no card. */
function readCard(answer: unknown): Pick<PullEntry, "clamav" | "virustotal"> | null {
  const comments = (Array.isArray(answer) ? answer : []) as {
    body?: unknown;
    user?: { type?: unknown } | null;
  }[];
  const card = comments
    .map(function (comment) {
      // (anybody can write a comment that looks like the card: only a bot's counts)
      return comment.user?.type === "Bot" ? String(comment.body) : "";
    })
    .find(function (body) {
      return /^privileges \+.* ClamAV /m.test(body);
    });
  if (card === undefined) return null;
  const engines = /(\d+) malicious, (\d+) suspicious,/.exec(card);
  return {
    clamav: /ClamAV \**(\w+)/.exec(card)?.[1] ?? "unknown",
    virustotal: engines ? { malicious: Number(engines[1]), suspicious: Number(engines[2]) } : null
  };
}

export function createGithubPulls(deps: { fetch: Fetch; now: () => Date }): GithubPulls {
  let pulls: PullView[] = [];
  let fetchedAt = -Infinity;
  const ask = function (path: string): Promise<Record<string, unknown>> {
    return json(deps.fetch, API + path);
  };
  const text = function (value: unknown): string {
    return typeof value === "string" ? value : "";
  };

  return {
    pulls: function () {
      return pulls;
    },
    refresh: function () {
      if (deps.now().getTime() - fetchedAt < LIST_MS) return Promise.resolve();
      return json(deps.fetch, SEARCH).then(function (answer) {
        pulls = readPulls(answer);
        fetchedAt = deps.now().getTime();
      });
    },
    answerTo: function (pull) {
      return ask("/pulls/" + String(pull)).then(function (answer) {
        if (answer.state !== "closed") return null;
        const at = Date.parse(text(answer.merged_at) || text(answer.closed_at));
        return {
          what: answer.merged_at ? "approved" : "closed",
          at: new Date(at || deps.now().getTime()).toISOString()
        };
      });
    },
    entryOf: function (pull) {
      const found = { commit: "", author: "", clamav: "", virustotal: null } as Omit<
        PullEntry,
        "entry"
      >;
      let file = "";
      let repo = "";
      return ask("/pulls/" + String(pull))
        .then(function (answer) {
          const labels = Array.isArray(answer.labels)
            ? (answer.labels as { name?: unknown }[])
            : [];
          const at = (answer.head ?? {}) as { sha?: unknown; repo?: { full_name?: unknown } };
          const user = (answer.user ?? {}) as { login?: unknown };
          found.commit = String(at.sha);
          found.author = LOGIN.test(text(user.login)) ? text(user.login) : "ghost";
          repo = String(at.repo?.full_name);
          const waiting = labels.some(function (label) {
            return label.name === "needs-review";
          });
          if (
            answer.state !== "open" ||
            !waiting ||
            !SHA.test(found.commit) ||
            !FULL_NAME.test(repo)
          ) {
            throw codedError("PULL_NOT_ENTRY", "That pull request does not wait for review");
          }
          return ask("/pulls/" + String(pull) + "/files");
        })
        .then(function (answer) {
          const files = (Array.isArray(answer) ? answer : []) as { filename?: unknown }[];
          const name = files.length === 1 ? String(files[0].filename) : "";
          if (!ENTRY_FILE.test(name)) {
            throw codedError("PULL_NOT_ENTRY", "That pull request changes more than one entry");
          }
          file = name;
          return ask("/commits/" + found.commit + "/status");
        })
        .then(function (answer) {
          const statuses = (Array.isArray(answer.statuses) ? answer.statuses : []) as {
            context?: unknown;
            state?: unknown;
          }[];
          const done = statuses.some(function (status) {
            return status.context === "review-card" && status.state === "success";
          });
          if (!done) throw codedError("PULL_NOT_SCANNED", "No review card for that commit yet");
          return ask("/issues/" + String(pull) + "/comments?per_page=100");
        })
        .then(function (answer) {
          const card = readCard(answer);
          if (!card) throw codedError("PULL_NOT_SCANNED", "The review card cannot be read");
          Object.assign(found, card);
          // the file at the commit the review card reported on, so what shows is what it shows
          return json(
            deps.fetch,
            "https://raw.githubusercontent.com/" + repo + "/" + found.commit + "/" + file
          );
        })
        .then(function (entry) {
          return { ...found, entry: entry };
        });
    }
  };
}
