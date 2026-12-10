// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf submit: fork the catalog, add the app's entry on a branch and open a pull request.

import { Buffer } from "node:buffer";
import {
  bumpEntry,
  liveResolver,
  httpsFetch,
  type FetchBytes,
  type SourceResolver
} from "@tizenshelf/catalog-tools";
import { parseModuleSpec, validateEntry, type CatalogEntry } from "@tizenshelf/core";
import { runCheck } from "./check.js";
import { draftEntry, placeholderEntry } from "../draft.js";
import { parseArgs, target } from "../flags.js";
import { readArchive } from "../load.js";

const DEFAULT_CATALOG = "tizenshelf/tizenshelf-catalog";

export interface Reply {
  status: number;
  body: unknown;
}
/** One GitHub REST call made with the developer's own token. */
export type Github = (method: string, path: string, body?: unknown) => Promise<Reply>;

export interface SubmitDeps {
  resolver?: SourceResolver;
  fetchBytes?: FetchBytes;
  github?: Github;
  /** Waits between polls of a new fork. */
  sleep?: (ms: number) => Promise<void>;
}

function githubWith(token: string): Github {
  return async (method, path, body) => {
    const response = await fetch("https://api.github.com" + path, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "tizenshelf-cli",
        ...(body === undefined ? {} : { "content-type": "application/json" })
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000)
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  };
}

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj =>
  typeof value === "object" && value !== null ? (value as Obj) : {};

async function must(call: Promise<Reply>, what: string): Promise<Obj> {
  const reply = await call;
  if (reply.status >= 300) {
    const said = obj(reply.body).message;
    throw new Error(
      `GitHub refused to ${what} (${String(reply.status)}): ${typeof said === "string" ? said : ""}`
    );
  }
  return obj(reply.body);
}

/** The entry for a module's or widget's newest upstream version, with facts from GitHub and npm only. */
async function entryFor(spec: string, flags: Map<string, string>, deps: SubmitDeps) {
  const parsed = parseModuleSpec(spec);
  if (parsed.type === "url")
    throw new Error("Submit an npm/ or gh/ source: url/ modules are not listed");
  if (parsed.type !== "npm" && parsed.ref !== undefined) {
    throw new Error("Submit the newest version: leave out @" + parsed.ref);
  }
  if (parsed.type === "npm" && parsed.version !== undefined) {
    throw new Error("Submit the newest version: leave out @" + parsed.version);
  }
  const asset = flags.get("asset");
  const source: CatalogEntry["source"] =
    parsed.type === "npm"
      ? { type: "npm", package: parsed.name, version: "0", maintainers: [] }
      : asset
        ? {
            type: "github-release",
            repo: `${parsed.owner}/${parsed.repo}`,
            ownerId: 1,
            tag: "v0",
            asset
          }
        : {
            type: "github-tag",
            repo: `${parsed.owner}/${parsed.repo}`,
            ownerId: 1,
            tag: "v0",
            commit: "0".repeat(40)
          };
  const seed = placeholderEntry({ id: "seed-app", source });
  let bytes: Buffer = Buffer.alloc(0);
  const fetchBytes = deps.fetchBytes ?? httpsFetch;
  const next = await bumpEntry(seed, deps.resolver ?? liveResolver(), async (url, max) => {
    bytes = await fetchBytes(url, max);
    return bytes;
  });
  if (!next) throw new Error("Nothing to submit");
  const files = await readArchive(bytes);
  const made = draftEntry(files, flags.get("id"));
  const owner =
    next.source.type === "npm" ? next.source.maintainers[0] : next.source.repo.split("/")[0];
  return {
    files,
    next,
    entry: validateEntry({
      ...made,
      summary: flags.get("summary") ?? made.summary,
      category: flags.get("category") ?? made.category,
      minTizen: flags.get("min-tizen") ?? made.minTizen,
      source: next.source,
      artifact: next.artifact,
      author: {
        name: flags.get("author") ?? owner,
        ...(next.source.type === "npm" ? {} : { github: owner }),
        confirmed: false
      }
    })
  };
}

const sameSource = (a: CatalogEntry["source"], b: CatalogEntry["source"]) =>
  a.type === "npm" || b.type === "npm"
    ? a.type === b.type &&
      (a as { package?: string }).package === (b as { package?: string }).package
    : a.repo.toLowerCase() === b.repo.toLowerCase();

const versionOf = (entry: CatalogEntry) =>
  entry.source.type === "npm" ? entry.source.version : entry.source.tag;

/**
 * A listed app's entry for the new version: what people curated stays, as when the update bot
 * bumps it; only the version pins and what describes the old version change.
 */
function updated(previous: CatalogEntry, next: CatalogEntry): CatalogEntry {
  if (versionOf(previous) === versionOf(next)) {
    throw new Error(`The catalog already lists version ${versionOf(next)} of ${previous.id}`);
  }
  return validateEntry({
    ...previous,
    source: next.source,
    artifact: next.artifact,
    released: next.released,
    changes: next.changes,
    urgent: undefined
  });
}

export async function submitCommand(
  args: string[],
  out: (line: string) => void,
  deps: SubmitDeps
): Promise<number> {
  const parsed = parseArgs(args);
  const spec = target(parsed, "submit");
  const dryRun = parsed.flags.has("dry-run");
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (!token && !deps.github) throw new Error("Set GITHUB_TOKEN to your GitHub token");
  const github = deps.github ?? githubWith(token ?? "");
  const catalog = parsed.flags.get("catalog") ?? DEFAULT_CATALOG;
  const drafted = await entryFor(spec, parsed.flags, deps);
  const files = drafted.files;
  let entry = drafted.entry;
  const path = `apps/${entry.id}.json`;

  // An id that exists under another source is refused before any fork or pull request.
  const base = await must(github("GET", `/repos/${catalog}`), "read the catalog");
  const branch = String(base.default_branch);
  const existing = await github("GET", `/repos/${catalog}/contents/${path}?ref=${branch}`);
  let previous: CatalogEntry | undefined;
  let blob: string | undefined;
  if (existing.status === 200) {
    const file = obj(existing.body);
    previous = validateEntry(
      JSON.parse(Buffer.from(String(file.content), "base64").toString("utf8"))
    );
    blob = String(file.sha);
    if (!sameSource(previous.source, entry.source)) {
      throw new Error(
        `The id "${entry.id}" already belongs to another app in the catalog; pass --id with another one`
      );
    }
    entry = updated(previous, drafted.next);
  } else if (existing.status !== 404) {
    throw new Error(`GitHub could not say whether ${path} exists (${String(existing.status)})`);
  }

  const result = await runCheck({
    files,
    entry,
    previous,
    resolver: deps.resolver ?? liveResolver()
  });
  const content = JSON.stringify(entry, null, 2) + "\n";
  if (dryRun) {
    out(content + "\n" + result.report);
    return 0;
  }

  const fork = await must(github("POST", `/repos/${catalog}/forks`, {}), "fork the catalog");
  const forkName = String(fork.full_name);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let tries = 0; (await github("GET", `/repos/${forkName}`)).status !== 200; tries += 1) {
    if (tries >= 30) throw new Error("The fork is not ready; try again in a minute");
    await sleep(2000);
  }
  const tip = obj(
    obj(
      await must(
        github("GET", `/repos/${catalog}/git/ref/heads/${branch}`),
        "read the catalog branch"
      )
    ).object
  );
  const work = `tizenshelf/${previous ? "update" : "add"}-${entry.id}`;
  const created = await github("POST", `/repos/${forkName}/git/refs`, {
    ref: `refs/heads/${work}`,
    sha: tip.sha
  });
  if (created.status === 422) {
    await must(
      github("PATCH", `/repos/${forkName}/git/refs/heads/${work}`, { sha: tip.sha, force: true }),
      "reset the branch"
    );
  } else if (created.status >= 300) {
    throw new Error(`GitHub refused to create the branch (${String(created.status)})`);
  }
  const title = `${previous ? "Update" : "Add"} ${entry.id}`;
  await must(
    github("PUT", `/repos/${forkName}/contents/${path}`, {
      message: title,
      content: Buffer.from(content).toString("base64"),
      branch: work,
      ...(blob ? { sha: blob } : {})
    }),
    "write the entry"
  );
  const pull = await must(
    github("POST", `/repos/${catalog}/pulls`, {
      title,
      head: `${forkName.split("/")[0]}:${work}`,
      base: branch,
      body: result.report
    }),
    "open the pull request"
  );
  out(String(pull.html_url));
  return 0;
}
