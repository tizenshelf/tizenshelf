// SPDX-License-Identifier: GPL-3.0-only
// Previews: a catalog entry that is not in the catalog yet, shown and installable on this TV so a
// developer or the catalog's owner can see it before it is approved. One comes from a pull request
// to the catalog that waits for review, at the commit its review card reported on; the other from
// a paired computer (`tizenshelf preview`). Both are checked as the catalog checks an entry, pin
// their package by hash like any entry, and live in memory only: a restart forgets them.

import { validateEntry, type CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { codedError } from "@tizenshelf/core/dist/errors";
import type { Fetch } from "@tizenshelf/core/dist/tuf-verify";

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
const MAX_PREVIEWS = 3;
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

export type PreviewEntry = CatalogEntry & { preview: true; pull?: number };

export interface Previews {
  /** The pull requests waiting for review, as last fetched. */
  pulls(): PullView[];
  /** Fetches the list again, unless the last one is less than a minute old. */
  refreshPulls(): Promise<void>;
  /** The entry of a pull request, checked and kept as a preview. */
  fromPull(pull: number): Promise<PreviewEntry>;
  /** An entry file sent from a paired computer, checked and kept as a preview. */
  fromEntry(value: unknown): PreviewEntry;
  list(): PreviewEntry[];
  get(id: string): PreviewEntry | null;
  clear(): void;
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

/** A title as plain text of at most 120 characters: GitHub's text never becomes markup. */
function plain(value: unknown): string {
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, 120);
}

/** The rows of a search answer; a row this store does not understand is left out. */
export function readPulls(answer: Record<string, unknown>): PullView[] {
  const items = Array.isArray(answer.items) ? (answer.items as Record<string, unknown>[]) : [];
  const rows: PullView[] = [];
  items.forEach(function (item) {
    const user = (item.user ?? {}) as { login?: unknown };
    if (typeof item.number !== "number" || typeof user.login !== "string") return;
    if (!LOGIN.test(user.login) || !item.pull_request) return;
    rows.push({ number: item.number, title: plain(item.title), user: user.login });
  });
  return rows;
}

function invalid(error: unknown): Error {
  return codedError(
    "PREVIEW_INVALID",
    error instanceof Error ? error.message : "The entry is not valid"
  );
}

export function createPreviews(deps: { fetch: Fetch; now: () => Date }): Previews {
  let pulls: PullView[] = [];
  let fetchedAt = -Infinity;
  let kept: PreviewEntry[] = [];

  const keep = function (value: unknown, pull?: number): PreviewEntry {
    let entry: CatalogEntry;
    try {
      entry = validateEntry(value);
    } catch (error) {
      throw invalid(error);
    }
    const preview: PreviewEntry = {
      ...entry,
      id: "preview-" + entry.id,
      // nobody approved it: it installs and shows as an unreviewed app does
      badge: "community",
      preview: true,
      ...(pull === undefined ? {} : { pull: pull })
    };
    kept = [preview]
      .concat(
        kept.filter(function (item) {
          return item.id !== preview.id;
        })
      )
      .slice(0, MAX_PREVIEWS);
    return preview;
  };

  return {
    pulls: function () {
      return pulls;
    },
    refreshPulls: function () {
      if (deps.now().getTime() - fetchedAt < LIST_MS) return Promise.resolve();
      return json(deps.fetch, SEARCH).then(function (answer) {
        pulls = readPulls(answer);
        fetchedAt = deps.now().getTime();
      });
    },
    fromPull: function (pull) {
      let file = "";
      let head = "";
      let repo = "";
      return json(deps.fetch, API + "/pulls/" + String(pull))
        .then(function (answer) {
          const labels = Array.isArray(answer.labels)
            ? (answer.labels as { name?: unknown }[])
            : [];
          const at = (answer.head ?? {}) as { sha?: unknown; repo?: { full_name?: unknown } };
          head = String(at.sha);
          repo = String(at.repo?.full_name);
          const waiting = labels.some(function (label) {
            return label.name === "needs-review";
          });
          if (answer.state !== "open" || !waiting || !SHA.test(head) || !FULL_NAME.test(repo)) {
            throw codedError("PULL_NOT_ENTRY", "That pull request does not wait for review");
          }
          return json(deps.fetch, API + "/pulls/" + String(pull) + "/files");
        })
        .then(function (answer) {
          const files = (Array.isArray(answer) ? answer : []) as { filename?: unknown }[];
          const name = files.length === 1 ? String(files[0].filename) : "";
          if (!ENTRY_FILE.test(name)) {
            throw codedError("PULL_NOT_ENTRY", "That pull request changes more than one entry");
          }
          file = name;
          return json(deps.fetch, API + "/commits/" + head + "/status");
        })
        .then(function (answer) {
          const statuses = (Array.isArray(answer.statuses) ? answer.statuses : []) as {
            context?: unknown;
            state?: unknown;
          }[];
          const card = statuses.some(function (status) {
            return status.context === "review-card" && status.state === "success";
          });
          if (!card) throw codedError("PULL_NOT_SCANNED", "No review card for that commit yet");
          // the file at the commit the review card reported on, so what shows is what it shows
          return json(
            deps.fetch,
            "https://raw.githubusercontent.com/" + repo + "/" + head + "/" + file
          );
        })
        .then(function (entry) {
          return keep(entry, pull);
        });
    },
    fromEntry: function (value) {
      return keep(value);
    },
    list: function () {
      return kept;
    },
    get: function (id) {
      return (
        kept.find(function (item) {
          return item.id === id;
        }) ?? null
      );
    },
    clear: function () {
      kept = [];
    }
  };
}
