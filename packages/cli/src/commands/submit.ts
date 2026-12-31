// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf submit: fork the catalog, add the app's entry on a branch and open a pull request.

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  bumpEntry,
  checkMedia,
  draftEntry,
  liveResolver,
  httpsFetch,
  placeholderEntry,
  statedMinTizen,
  type FetchBytes,
  type SourceResolver
} from "@tizenshelf/catalog-tools";
import {
  catalog as schema,
  parseModuleSpec,
  validateEntry,
  type CatalogEntry,
  type ImagePin
} from "@tizenshelf/core";
import { runCheck } from "./check.js";
import { CliError, parseArgs, target, UsageError, type Parsed } from "../flags.js";
import { readArchive } from "../load.js";

const DEFAULT_CATALOG = "tizenshelf/tizenshelf-catalog";
const MAX_HOST = 253;
const MAX_ADDRESS = 2048;
const OPTIONS = [
  "asset",
  "id",
  "summary",
  "description",
  "icon",
  "host",
  "category",
  "author",
  "min-tizen",
  "catalog",
  "dry-run"
];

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

/** GitHub with the developer's token; without one, reads of public data only. */
function githubWith(token: string | undefined): Github {
  return async (method, path, body) => {
    const response = await fetch("https://api.github.com" + path, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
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

/** Text GitHub sent, fit for a terminal: one line of at most 200 characters, no control codes. */
const plain = (value: unknown): string =>
  typeof value === "string" ? value.slice(0, 200).replace(/\p{Cc}+/gu, " ") : "";

async function must(call: Promise<Reply>, what: string): Promise<Obj> {
  const reply = await call;
  if (reply.status >= 300) {
    const { message, errors } = obj(reply.body);
    const reason = plain(obj(Array.isArray(errors) ? errors[0] : null).message);
    throw new Error(
      `GitHub refused to ${what} (${String(reply.status)}): ${plain(message)}` +
        (reason ? `: ${reason}` : "")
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
      source: next.source,
      artifact: next.artifact,
      author: {
        name: owner,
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
function updated(previous: CatalogEntry, next: CatalogEntry, drafted: CatalogEntry): CatalogEntry {
  if (versionOf(previous) === versionOf(next)) {
    throw new Error(`The catalog already lists version ${versionOf(next)} of ${previous.id}`);
  }
  return validateEntry({
    ...previous,
    source: next.source,
    artifact: next.artifact,
    released: next.released,
    changes: next.changes,
    urgent: undefined,
    ...(drafted.kind === "tpk" ? nativeFacts(previous, drafted) : {})
  });
}

/** The TV installs a native app only when the entry says what the new manifest says. */
function nativeFacts(previous: CatalogEntry, drafted: CatalogEntry): Partial<CatalogEntry> {
  if (previous.files) {
    throw new CliError(
      "The catalog lists several files of this app, one for each kind of TV.",
      "The catalog's update bot proposes the new version with all of them."
    );
  }
  if (drafted.package !== previous.package) {
    throw new CliError(
      `The new version has the package id ${String(drafted.package)}, and the catalog lists ${String(previous.package)}.`,
      "Build it with the same package id: the TV would keep both apps."
    );
  }
  const { privileges, hosts, minTizen, effects = [] } = drafted;
  const listed = (previous.effects ?? []).filter((effect) => effect !== "machine-code");
  return {
    privileges,
    hosts,
    minTizen: Number(minTizen) > Number(previous.minTizen) ? minTizen : previous.minTizen,
    effects: [...new Set([...listed, ...effects])].sort()
  };
}

async function iconPin(url: string, fetchBytes: FetchBytes): Promise<ImagePin> {
  if (url.length > MAX_ADDRESS || !url.startsWith("https://")) {
    throw new UsageError(
      `--icon takes an https address of at most ${String(MAX_ADDRESS)} characters`
    );
  }
  const bytes = await fetchBytes(url, schema.ICON_MAX_BYTES + 1);
  const pin = { url, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
  // The catalog's own picture check: format, bytes and pixel size.
  await checkMedia(validateEntry({ ...placeholderEntry({ id: "icon-check" }), icon: pin }), () =>
    Promise.resolve(bytes)
  );
  return pin;
}

/** The entry with what the author gave on the command line, checked as the catalog's schema checks it. */
async function described(
  entry: CatalogEntry,
  parsed: Parsed,
  fetchBytes: FetchBytes
): Promise<CatalogEntry> {
  const { flags } = parsed;
  const result: CatalogEntry = { ...entry, author: { ...entry.author } };
  const text: [keyof CatalogEntry, string][] = [
    ["summary", "summary"],
    ["category", "category"],
    ["minTizen", "min-tizen"],
    ["description", "description"]
  ];
  for (const [field, flag] of text) {
    const value = flags.get(flag);
    if (value !== undefined) (result as unknown as Record<string, string>)[field] = value;
  }
  const author = flags.get("author");
  if (author !== undefined) result.author.name = author;
  const hosts = parsed.lists.get("host");
  for (const host of hosts ?? []) {
    try {
      if (host.length > MAX_HOST) throw new Error();
      // The schema's rule for a host name, as it checks the hosts the catalog saw.
      validateEntry({ ...result, observedHosts: [host] });
    } catch {
      throw new UsageError(
        `--host ${host.slice(0, 80)} is not a host name such as api.example.com`
      );
    }
  }
  if (hosts) result.hosts = hosts;
  const icon = flags.get("icon");
  if (icon !== undefined) result.icon = await iconPin(icon, fetchBytes);
  return validateEntry(result);
}

/** Where the entry's minTizen came from, for the person who submits it. */
function minTizenLine(entry: CatalogEntry, parsed: Parsed, listed: boolean, stated?: string) {
  const origin = parsed.flags.has("min-tizen")
    ? "from --min-tizen"
    : listed
      ? "kept from the catalog's entry"
      : stated
        ? entry.kind === "tpk"
          ? "from api-version in the package's tizen-manifest.xml"
          : "from required_version in the package's config.xml"
        : "not stated by the package; pass --min-tizen if it needs a newer TV";
  return `minTizen ${entry.minTizen}: ${origin}.`;
}

const NATIVE_RULE =
  "https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/review.md#native-apps";
const PROOF_STEP =
  "Let the workflow that builds the app also upload it to the release, for example with " +
  'gh release upload "$GITHUB_REF_NAME" App.tpk. ' +
  NATIVE_RULE;
/** The account that a workflow's own token uploads as. */
const ACTIONS_BOT = 41898282;

/**
 * Whether GitHub shows that a native app comes from a workflow: a signed build, or the upload of
 * the file into the release. Null when GitHub could not say.
 */
async function fromWorkflow(github: Github, { source, artifact }: CatalogEntry) {
  if (source.type === "npm") return false;
  const digest = `sha256:${artifact.sha256}`;
  try {
    const signed = await github("GET", `/repos/${source.repo}/attestations/${digest}`);
    const { attestations } = obj(signed.body);
    if (Array.isArray(attestations) && attestations.length > 0) return true;
    const release = await github(
      "GET",
      `/repos/${source.repo}/releases/tags/${encodeURIComponent(source.tag)}`
    );
    const { assets } = obj(release.body);
    if (release.status !== 200 || !Array.isArray(assets)) return null;
    const file = (assets as unknown[]).map(obj).find((asset) => asset.digest === digest);
    return file ? obj(file.uploader).id === ACTIONS_BOT : null;
  } catch {
    return null;
  }
}

/** Says early what the catalog's check would stop; throws unless it is a dry run. */
async function proofLines(github: Github, entry: CatalogEntry, dryRun: boolean): Promise<string[]> {
  if (entry.kind !== "tpk") return [];
  const proof = await fromWorkflow(github, entry);
  if (proof) return [];
  if (proof === null) {
    return [
      "Not checked: whether a workflow uploaded this file. The catalog lists a native app only " +
        `when a workflow of its own public repository built it. ${NATIVE_RULE}`
    ];
  }
  const missing =
    "No workflow of the repository uploaded this file, so the catalog cannot list it.";
  if (!dryRun) throw new CliError(missing, PROOF_STEP);
  return [`${missing} ${PROOF_STEP}`];
}

interface Listed {
  branch: string;
  previous?: CatalogEntry;
  blob?: string;
  /** The other id under which the catalog lists this source. */
  listedAs?: string;
}

/** The id under which the catalog lists the app of `source`, if it does. */
async function listedId(
  github: Github,
  catalog: string,
  branch: string,
  source: CatalogEntry["source"]
): Promise<string | undefined> {
  const folder = await github("GET", `/repos/${catalog}/contents/apps?ref=${branch}`);
  if (folder.status === 404) return undefined;
  if (folder.status !== 200) {
    throw new Error(`GitHub could not list the catalog's apps (${String(folder.status)})`);
  }
  for (const { name } of folder.body as { name: string }[]) {
    const file = await must(
      github("GET", `/repos/${catalog}/contents/apps/${name}?ref=${branch}`),
      `read apps/${name}`
    );
    const entry = JSON.parse(Buffer.from(String(file.content), "base64").toString("utf8")) as {
      source: CatalogEntry["source"];
    };
    if (sameSource(entry.source, source)) return name.replace(/\.json$/, "");
  }
  return undefined;
}

/** The catalog's default branch and, when the catalog lists the id, its entry and the file's blob. */
async function readListed(
  github: Github,
  catalog: string,
  path: string,
  source?: CatalogEntry["source"]
): Promise<Listed> {
  const base = await must(github("GET", `/repos/${catalog}`), "read the catalog");
  const branch = String(base.default_branch);
  const existing = await github("GET", `/repos/${catalog}/contents/${path}?ref=${branch}`);
  if (existing.status === 404) {
    return { branch, listedAs: source && (await listedId(github, catalog, branch, source)) };
  }
  if (existing.status !== 200) {
    throw new Error(`GitHub could not say whether ${path} exists (${String(existing.status)})`);
  }
  const file = obj(existing.body);
  return {
    branch,
    previous: validateEntry(
      JSON.parse(Buffer.from(String(file.content), "base64").toString("utf8"))
    ),
    blob: String(file.sha)
  };
}

/** Makes the branch `work` of the fork, or moves it, to the tip of the catalog's `branch`. */
async function branchFrom(
  github: Github,
  catalog: string,
  forkName: string,
  branch: string,
  work: string
): Promise<void> {
  const tip = obj(
    obj(
      await must(
        github("GET", `/repos/${catalog}/git/ref/heads/${branch}`),
        "read the catalog branch"
      )
    ).object
  );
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
}

interface Change {
  /** The catalog's branch, and the fork's branch that carries the change. */
  branch: string;
  work: string;
  path: string;
  blob?: string;
  content: string;
  title: string;
  body: string;
}

/** Writes the entry on the fork's branch and returns the address of its pull request. */
async function propose(
  github: Github,
  catalog: string,
  forkName: string,
  { branch, work, path, blob, content, title, body }: Change
): Promise<string> {
  const head = `${forkName.split("/")[0]}:${work}`;
  const found = await github(
    "GET",
    `/repos/${catalog}/pulls?state=open&head=${encodeURIComponent(head)}`
  );
  if (found.status !== 200) {
    throw new Error(`GitHub could not list the pull requests (${String(found.status)})`);
  }
  const open = (found.body as Obj[])[0] as Obj | undefined;
  let sha = blob;
  if (open) {
    // The branch of an open pull request is written onto: a reset would empty it for a moment.
    const file = await github("GET", `/repos/${forkName}/contents/${path}?ref=${work}`);
    if (file.status !== 200 && file.status !== 404) {
      throw new Error(`GitHub could not read ${path} on ${work} (${String(file.status)})`);
    }
    sha = file.status === 200 ? String(obj(file.body).sha) : undefined;
  } else {
    await branchFrom(github, catalog, forkName, branch, work);
  }
  await must(
    github("PUT", `/repos/${forkName}/contents/${path}`, {
      message: title,
      content: Buffer.from(content).toString("base64"),
      branch: work,
      ...(sha ? { sha } : {})
    }),
    "write the entry"
  );
  const pull = open
    ? await must(
        github("PATCH", `/repos/${catalog}/pulls/${String(open.number)}`, { title, body }),
        "renew the pull request's text"
      )
    : await must(
        github("POST", `/repos/${catalog}/pulls`, { title, head, base: branch, body }),
        "open the pull request"
      );
  return String(pull.html_url);
}

export async function submitCommand(
  args: string[],
  out: (line: string) => void,
  deps: SubmitDeps
): Promise<number> {
  const parsed = parseArgs(args, OPTIONS);
  const spec = target(parsed, "submit");
  const dryRun = parsed.flags.has("dry-run");
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (!token && !deps.github && !dryRun) {
    throw new UsageError(
      "Set GITHUB_TOKEN to your GitHub token to open the pull request; --dry-run needs none"
    );
  }
  const github = deps.github ?? githubWith(token);
  const catalog = parsed.flags.get("catalog") ?? DEFAULT_CATALOG;
  const drafted = await entryFor(spec, parsed.flags, deps);
  const files = drafted.files;
  let entry = drafted.entry;
  const path = `apps/${entry.id}.json`;

  // An id that exists under another source is refused before any fork or pull request.
  let listed: Listed;
  const notes: string[] = [];
  try {
    // Without --id, the id comes from the package's name, which need not be the listed one.
    const source = parsed.flags.has("id") ? undefined : entry.source;
    listed = await readListed(github, catalog, path, source);
  } catch (error) {
    if (!dryRun) throw error;
    listed = { branch: "main" };
    notes.push(
      `Not checked: whether the catalog lists ${entry.id} already. ${(error as Error).message}`
    );
  }
  const { branch, previous, blob } = listed;
  if (listed.listedAs !== undefined) {
    const other = plain(listed.listedAs);
    throw new CliError(
      `The catalog lists this source as "${other}"`,
      `Run it again with --id ${other} to update it, or another --id for a second app`
    );
  }
  if (previous) {
    if (!sameSource(previous.source, entry.source)) {
      throw new Error(
        `The id "${entry.id}" already belongs to another app in the catalog; pass --id with another one`
      );
    }
    entry = updated(previous, drafted.next, drafted.entry);
  }
  entry = await described(entry, parsed, deps.fetchBytes ?? httpsFetch);
  notes.push(...(await proofLines(github, entry, dryRun)));

  const result = await runCheck({
    files,
    entry,
    previous,
    resolver: deps.resolver ?? liveResolver()
  });
  const content = JSON.stringify(entry, null, 2) + "\n";
  const origin = minTizenLine(
    entry,
    parsed,
    previous?.minTizen === entry.minTizen,
    entry.kind === "wgt" || entry.kind === "tpk" ? statedMinTizen(files) : undefined
  );
  const closing = [origin, ...notes];
  if (dryRun) {
    out(content + "\n" + result.report);
    closing.forEach((line) => {
      out(line);
    });
    out(
      "Next: run it again without --dry-run, with GITHUB_TOKEN set to a classic token with the public_repo scope."
    );
    return 0;
  }

  const fork = await must(github("POST", `/repos/${catalog}/forks`, {}), "fork the catalog");
  const forkName = String(fork.full_name);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let tries = 0; (await github("GET", `/repos/${forkName}`)).status !== 200; tries += 1) {
    if (tries >= 30) throw new Error("The fork is not ready; try again in a minute");
    await sleep(2000);
  }
  const work = `tizenshelf/${previous ? "update" : "add"}-${entry.id}`;
  const address = await propose(github, catalog, forkName, {
    branch,
    work,
    path,
    blob,
    content,
    title: `${previous ? "Update" : "Add"} ${entry.id}`,
    body: result.report
  });
  out(address);
  out(`Next: the catalog scans the pull request and answers on it; fix what it asks on ${work}.`);
  closing.forEach((line) => {
    out(line);
  });
  return 0;
}
