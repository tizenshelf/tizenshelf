// SPDX-License-Identifier: GPL-3.0-only
// The daily roster: every search of a person's round, a verdict for each app it finds, and the
// entry of each app the catalog should propose.

// Searches only propose names. Every fact is read again from GitHub or npm, the package is
// downloaded and scanned here, and nothing in it runs. Text from a repository is data: it is
// cut to a bound, kept on one line and never turned into markup.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateEntry, type CatalogEntry, type Category } from "@tizenshelf/core";
import { integrityMatches, type FetchBytes } from "./artifact.js";
import { idFor } from "./discover.js";
import { draftEntry } from "./draft.js";
import { pictures, type PictureDeps } from "./listing.js";
import type { JsonGet, SourceResolver } from "./resolve.js";
import { scanPackage } from "./scan.js";

/** The GitHub searches of the round of 2026-12-10, in the order a person ran them. */
export const GITHUB_QUERIES = [
  "topic:tizen",
  "topic:tizen-tv",
  "topic:samsung-tv",
  "topic:tizenbrew",
  "topic:tizen-app",
  "topic:smart-tv tizen",
  "topic:tizen-web-app",
  "topic:samsung-smart-tv",
  "topic:tizenbrew-module",
  "tizen in:name,description",
  "samsung tv in:name,description",
  "tizenbrew",
  "tizen tv",
  "samsung smart tv",
  "tizen wgt",
  "tizen widget",
  "tizen jellyfin",
  "tizen player",
  "tizen iptv",
  "tizen youtube",
  "tizen emulator",
  "tizen game",
  "tizen client",
  "tizen app",
  "smart tv tizen",
  "tizen stremio",
  "tizen plex",
  "tizen kodi"
];
/** Community lists of Samsung TV apps: every GitHub repository their README links to. */
export const COMMUNITY_LISTS = [
  "Apps2Samsung/tizen-community-packages",
  "vitalets/awesome-smart-tv"
];
export const NPM_QUERIES = [
  "keywords:tizenbrew",
  "tizenbrew",
  "keywords:tizen",
  "tizen tv",
  "keywords:tizenbrew-module"
];

/** GitHub's licence ids that are open source, as the SPDX id an entry gives. */
const LICENSES: Record<string, string> = {
  MIT: "MIT",
  "MIT-0": "MIT-0",
  "Apache-2.0": "Apache-2.0",
  "GPL-2.0": "GPL-2.0-only",
  "GPL-3.0": "GPL-3.0-only",
  "LGPL-2.1": "LGPL-2.1-only",
  "LGPL-3.0": "LGPL-3.0-only",
  "AGPL-3.0": "AGPL-3.0-only",
  "MPL-2.0": "MPL-2.0",
  "BSD-2-Clause": "BSD-2-Clause",
  "BSD-3-Clause": "BSD-3-Clause",
  ISC: "ISC",
  Unlicense: "Unlicense",
  "0BSD": "0BSD",
  Zlib: "Zlib",
  "EUPL-1.2": "EUPL-1.2",
  "BSL-1.0": "BSL-1.0"
};
const SPDX_OPEN = new Set([
  ...Object.values(LICENSES),
  ...["GPL-2.0", "GPL-3.0", "LGPL-2.1", "LGPL-3.0", "AGPL-3.0"].map((id) => id + "-or-later")
]);

/** An SPDX id an entry may give for a licence GitHub or npm names; undefined when not open source. */
export function openLicense(id: string | undefined): string | undefined {
  if (!id) return undefined;
  return LICENSES[id] ?? (SPDX_OPEN.has(id) ? id : undefined);
}

// Scan rules that only say "this code is dynamic"; any other finding needs a person first.
const LIGHT_RULES = new Set(["eval", "websocket", "new-function", "dynamic-code"]);
// Apps with another finding go to the owner too (owner, 2026-12-16), with the finding on top; this
// many a run, apart from maxProposals, so they never crowd out clean apps.
const MAX_READ_FIRST = 2;
const readFirst = (rules: string[]) => rules.filter((rule) => !LIGHT_RULES.has(rule));
const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
const MONTHS_24 = 730 * 86_400_000;
const SEARCH_PAUSE_MS = 2100; // GitHub allows 30 searches a minute
const GITHUB_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export type Verdict = "propose" | "no" | "later" | "listed" | "open";

/** One app the searches found and what became of it. */
export interface RosterRow {
  id: string;
  /** owner/repo on GitHub, or the npm package name. */
  upstream: string;
  version?: string;
  verdict: Verdict;
  /** One line: why not, which pull request has it, or what the proposal rests on. */
  reason: string;
}

export interface Roster {
  version: 1;
  generatedAt: string;
  searched: { github: number; lists: number; npm: number; hits: number };
  rows: RosterRow[];
}

/** What a proposal hands to the pull request: the entry and the facts a person checks. */
export interface Proposal {
  entry: CatalogEntry;
  facts: ProposalFacts;
}

export interface ProposalFacts {
  upstream: string;
  stars?: number;
  /** Days from the upstream release to this run. */
  releaseAgeDays?: number;
  scanRules: string[];
  icon: "package" | "repository" | "none";
  /** The project's own words, cut and on one line: the summary until a person rewrites it. */
  summaryFromProject: boolean;
}

/** A pull request of the catalog that adds an app, as the workflow reads it. */
export interface CatalogPull {
  number: number;
  open: boolean;
  id: string;
  upstream?: string;
}

interface Found {
  upstream: string;
  kind: "github" | "npm";
  name: string;
  description: string;
  license?: string;
  /** No package to pin, so not a candidate at all: only a search hit. */
  candidate: boolean;
  /** A reason from the cheap facts, before any download. */
  no?: string;
  stars?: number;
  homepage?: string;
  ownerId?: number;
  version?: string;
  /** When the version was published (ISO), when GitHub or npm says. */
  releasedAt?: string;
}

export interface RosterDeps extends PictureDeps {
  get: JsonGet;
  /** A GitHub GraphQL query; resolves to its `data`. */
  graphql: (query: string) => Promise<unknown>;
  getBytes: FetchBytes;
  resolver: SourceResolver;
  unpack: (data: Buffer) => Promise<Map<string, Buffer>>;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Outside text on one line, without markup characters, cut to `max`. */
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/!?\[([^\]]{0,200})\]\([^)]{0,500}\)/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[`*_#<>[\]|\\]/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** owner/repo of every GitHub repository a Markdown text links to. */
export function linkedRepos(markdown: string): string[] {
  const found = new Set<string>();
  for (const match of markdown.matchAll(
    /https?:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})/g
  )) {
    let name = match[2].replace(/\.git$/, "");
    while (name.endsWith(".")) name = name.slice(0, -1);
    const repo = `${match[1]}/${name}`;
    if (GITHUB_NAME.test(repo) && !/^(topics|orgs|sponsors|apps|features)\//.test(repo))
      found.add(repo);
  }
  return [...found];
}

async function searchGithub(deps: RosterDeps): Promise<Set<string>> {
  const repos = new Set<string>();
  for (const query of GITHUB_QUERIES) {
    const before = repos.size;
    let hits = 0;
    // GitHub answers at most 1000 results a search: ten pages.
    for (let page = 1; page <= 10; page += 1) {
      await deps.sleep(SEARCH_PAUSE_MS);
      const result = obj(
        await deps.get(
          `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=100&page=${String(page)}`
        )
      );
      const items = list(result.items);
      hits += items.length;
      for (const item of items) {
        const name = obj(item).full_name;
        if (typeof name === "string" && GITHUB_NAME.test(name)) repos.add(name);
      }
      if (items.length < 100) break;
    }
    deps.log(
      `${query}: ${String(hits)} repositories, ${String(repos.size - before)} not found before`
    );
  }
  for (const source of COMMUNITY_LISTS) {
    const readme = obj(await deps.get(`https://api.github.com/repos/${source}/readme`));
    const text =
      typeof readme.content === "string" ? Buffer.from(readme.content, "base64").toString() : "";
    for (const repo of linkedRepos(text)) if (repo !== source) repos.add(repo);
  }
  return repos;
}

/** GitHub's facts for many repositories, 40 to a query. */
async function githubFacts(repos: string[], now: Date, deps: RosterDeps): Promise<Found[]> {
  const found: Found[] = [];
  for (let start = 0; start < repos.length; start += 40) {
    const batch = repos.slice(start, start + 40);
    // The names passed GITHUB_NAME: they hold no quote or brace.
    const fields = batch.map((repo, i) => {
      const [owner, name] = repo.split("/");
      return `r${String(i)}: repository(owner: "${owner}", name: "${name}") {
        nameWithOwner isFork isArchived description homepageUrl stargazerCount
        owner { ... on User { databaseId } ... on Organization { databaseId } }
        licenseInfo { spdxId }
        releases(first: 5, orderBy: {field: CREATED_AT, direction: DESC}) {
          nodes { tagName publishedAt isDraft isPrerelease releaseAssets(first: 30) { nodes { name } } }
        }
      }`;
    });
    let data: Json;
    try {
      data = obj(await deps.graphql(`query { ${fields.join("\n")} }`));
    } catch (error) {
      deps.log(
        `GitHub facts for ${batch[0]} and ${String(batch.length - 1)} more: ${String(error)}`
      );
      continue;
    }
    batch.forEach((asked, i) => {
      const repo = obj(data[`r${String(i)}`]);
      const upstream = typeof repo.nameWithOwner === "string" ? repo.nameWithOwner : asked;
      const releases = list(obj(repo.releases).nodes)
        .map(obj)
        .filter((release) => release.isDraft !== true && release.isPrerelease !== true)
        .filter((release) =>
          list(obj(release.releaseAssets).nodes).some((asset) =>
            String(obj(asset).name).toLowerCase().endsWith(".wgt")
          )
        );
      const newest = releases.at(0);
      const spdx = obj(repo.licenseInfo).spdxId;
      const license = typeof spdx === "string" ? spdx : "";
      const ownerId = obj(repo.owner).databaseId;
      const item: Found = {
        upstream,
        kind: "github",
        name: upstream.split("/")[1],
        description: oneLine(repo.description, 400),
        candidate: newest !== undefined,
        ...(openLicense(license) ? { license: openLicense(license) } : {}),
        ...(typeof repo.stargazerCount === "number" ? { stars: repo.stargazerCount } : {}),
        ...(typeof repo.homepageUrl === "string" &&
        /^https:\/\/[^\s]{1,200}$/.test(repo.homepageUrl)
          ? { homepage: repo.homepageUrl }
          : {}),
        ...(typeof ownerId === "number" ? { ownerId } : {}),
        ...(newest ? { version: String(newest.tagName) } : {}),
        ...(typeof newest?.publishedAt === "string" ? { releasedAt: newest.publishedAt } : {})
      };
      if (repo.isFork === true) item.no = "A fork of another repository";
      else if (repo.isArchived === true) item.no = "Archived by its owner";
      else if (!item.license)
        item.no = `No open-source licence that GitHub recognises (${license || "none"}); a person can read it`;
      else if (newest && now.getTime() - Date.parse(String(newest.publishedAt)) > MONTHS_24)
        item.no = "No release with a .wgt in the last 24 months";
      found.push(item);
    });
  }
  return found;
}

async function searchNpm(now: Date, deps: RosterDeps): Promise<Found[]> {
  const names = new Map<string, string>();
  for (const query of NPM_QUERIES) {
    for (let from = 0; from < 1000; from += 250) {
      const result = obj(
        await deps.get(
          `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=250&from=${String(from)}`
        )
      );
      const objects = list(result.objects);
      for (const item of objects) {
        const pkg = obj(obj(item).package);
        if (typeof pkg.name === "string" && NPM_NAME.test(pkg.name))
          names.set(pkg.name, typeof pkg.date === "string" ? pkg.date : "");
      }
      if (objects.length < 250) break;
    }
  }
  const found: Found[] = [];
  for (const [name, date] of names) {
    let manifest: Json;
    try {
      manifest = obj(
        await deps.get(`https://registry.npmjs.org/${name.replaceAll("/", "%2f")}/latest`)
      );
    } catch (error) {
      deps.log(`${name}: ${String(error)}`);
      continue;
    }
    const license = typeof manifest.license === "string" ? manifest.license : undefined;
    const item: Found = {
      upstream: name,
      kind: "npm",
      name: name.replace(/^@[^/]+\//, ""),
      description: oneLine(manifest.description, 400),
      // A TizenBrew module says what it is in packageType; any other package is only a search hit.
      candidate: typeof manifest.packageType === "string",
      ...(openLicense(license) ? { license: openLicense(license) } : {}),
      ...(typeof manifest.version === "string" ? { version: manifest.version } : {}),
      ...(date ? { releasedAt: date } : {})
    };
    if (!item.license)
      item.no = `No open-source licence in package.json (${oneLine(license, 40) || "none"})`;
    else if (date && now.getTime() - Date.parse(date) > MONTHS_24)
      item.no = "No version published in the last 24 months";
    found.push(item);
  }
  return found;
}

const CATEGORY_WORDS: [Category, RegExp][] = [
  [
    "games",
    /\b(game|games|gaming|emulat\w*|moonlight|retro|chess|steam|arcade|puzzle|sudoku|tetris|solitaire|tic[ -]?tac[ -]?toe)\b/i
  ],
  ["audio", /\b(music|radio|audio|podcasts?|spotify|songs?|karaoke)\b/i],
  ["photos", /\b(photos?|pictures?|gallery|slideshow|wallpapers?)\b/i],
  [
    "video",
    /\b(video|iptv|player|movies?|films?|youtube|jellyfin|plex|emby|stremio|anime|streaming)\b/i
  ],
  ["developers", /\b(developers?|debug\w*|devtools?|sdk)\b/i]
];

/** The category its own words suggest; a person checks it in review. */
export function guessCategory(text: string): Category {
  return CATEGORY_WORDS.find(([, words]) => words.test(text))?.[0] ?? "tools";
}

const KIND_WORDS: Record<CatalogEntry["kind"], string> = {
  wgt: "a Tizen web app",
  tpk: "a native Tizen app",
  "tizenbrew-app": "a TizenBrew app module",
  "tizenbrew-mods": "a TizenBrew module that changes a website",
  "tizenbrew-service": "a TizenBrew service module"
};

/** A description that states only facts the tools checked; a person adds what the app does. */
export function factsDescription(entry: CatalogEntry): string {
  const from =
    entry.source.type === "npm"
      ? `the npm package ${entry.source.package}`
      : `the GitHub repository ${entry.source.repo}`;
  const version = entry.source.type === "npm" ? entry.source.version : entry.source.tag;
  return (
    `${entry.name} is ${KIND_WORDS[entry.kind]} by ${entry.author.name}. ` +
    `TizenShelf lists version ${version} from ${from}` +
    (entry.released ? `, released on ${entry.released}.` : ".") +
    (entry.license ? ` Its licence is ${entry.license}.` : "")
  );
}

function listedSources(entriesDir: string): { ids: Set<string>; upstreams: Set<string> } {
  const ids = new Set<string>();
  const upstreams = new Set<string>();
  for (const name of readdirSync(entriesDir)) {
    if (!name.endsWith(".json")) continue;
    const entry = JSON.parse(readFileSync(join(entriesDir, name), "utf8")) as CatalogEntry;
    ids.add(entry.id);
    upstreams.add(
      (entry.source.type === "npm" ? entry.source.package : entry.source.repo).toLowerCase()
    );
  }
  return { ids, upstreams };
}

/** The verdict that needs no download: listed, in a pull request, refused, or ruled out by its facts. */
function knownVerdict(
  item: Found,
  id: string,
  pulls: CatalogPull[],
  listed: Set<string>,
  refused: Map<string, string>
): [Verdict, string] | undefined {
  const key = item.upstream.toLowerCase();
  if (listed.has(key)) return ["listed", "The catalog lists it"];
  // A pull request names its upstream when its entry could be read; else only its id.
  const pull = pulls.find((p) => (p.upstream ? p.upstream.toLowerCase() === key : p.id === id));
  if (pull?.open) return ["open", `Pull request #${String(pull.number)}`];
  if (pull) return ["no", `Closed without merge in #${String(pull.number)}`];
  const why = refused.get(key);
  if (why !== undefined) return ["no", why];
  return item.no ? ["no", item.no] : undefined;
}

const RECENT_MS = 180 * 86_400_000;

/**
 * The order apps are checked in: more stars first (each doubling counts one), a release in the
 * last 180 days counts two more; then by name.
 */
function byPromise(now: Date): (a: Found, b: Found) => number {
  const score = (item: Found) =>
    Math.log2(1 + (item.stars ?? 0)) +
    (item.releasedAt && now.getTime() - Date.parse(item.releasedAt) < RECENT_MS ? 2 : 0);
  return (a, b) =>
    score(b) - score(a) || (a.upstream.toLowerCase() < b.upstream.toLowerCase() ? -1 : 1);
}

/** The roster's inputs besides the network. */
export interface RosterInput {
  entriesDir: string;
  pulls: CatalogPull[];
  /** Upstream (owner/repo or npm package) to the reason a person refused it for good. */
  refused: Record<string, string>;
  previous?: Roster;
  now: Date;
  /** At most this many proposals in one run; the rest wait for the next run. */
  maxProposals: number;
}

/** Runs every search and gives every app it finds a verdict; proposals carry their entry. */
export async function buildRoster(
  input: RosterInput,
  deps: RosterDeps
): Promise<{ roster: Roster; proposals: Proposal[] }> {
  const githubRepos = await searchGithub(deps);
  const found = [
    ...(await githubFacts([...githubRepos].sort(), input.now, deps)),
    ...(await searchNpm(input.now, deps))
  ];
  const listed = listedSources(input.entriesDir);
  const refused = new Map(
    Object.entries(input.refused).map(([key, why]) => [key.toLowerCase(), why])
  );
  const before = new Map(
    (input.previous?.rows ?? []).map((row) => [row.upstream.toLowerCase(), row])
  );
  const rows: RosterRow[] = [];
  const proposals: Proposal[] = [];
  let readFirstCount = 0;
  const taken = new Set([...listed.ids, ...input.pulls.map((pull) => pull.id)]);
  const seen = new Set<string>();
  let checks = 0;
  // Each run checks a few apps: the likeliest useful ones first, not the first by name.
  for (const item of [...found].sort(byPromise(input.now))) {
    const key = item.upstream.toLowerCase();
    if (!item.candidate || seen.has(key)) continue;
    seen.add(key);
    let id = idFor(item.name) ?? idFor(item.upstream) ?? "";
    const row = (verdict: Verdict, reason: string): void => {
      rows.push({
        id,
        upstream: item.upstream,
        ...(item.version ? { version: item.version } : {}),
        verdict,
        reason: reason.slice(0, 300)
      });
    };
    const known = knownVerdict(item, id, input.pulls, listed.upstreams, refused);
    if (known) {
      row(...known);
      continue;
    }
    if (!id || taken.has(id)) id = idFor(item.upstream.replace("/", "-")) ?? "";
    if (!id || taken.has(id)) {
      row("no", "No free catalog id can be made from its name");
      continue;
    }
    const old = before.get(key);
    // A "no" for a static scan finding is from before such apps were proposed: check it again.
    if (
      old?.verdict === "no" &&
      old.version === item.version &&
      !old.reason.startsWith("The static scan found")
    ) {
      rows.push(old);
      continue;
    }
    // Bounds the job: each check downloads a package. The rest keeps its turn for the next run.
    if (
      proposals.length - readFirstCount >= input.maxProposals ||
      checks >= input.maxProposals * 10
    ) {
      row("later", `Waits for the next run: at most ${String(input.maxProposals)} a run`);
      continue;
    }
    checks += 1;
    try {
      const proposal = await propose(item, id, input.now, deps);
      if (typeof proposal === "string") {
        row("no", proposal);
        continue;
      }
      const heavy = readFirst(proposal.facts.scanRules);
      if (heavy.length > 0) {
        if (readFirstCount >= MAX_READ_FIRST) {
          row(
            "later",
            `Waits for the next run: at most ${String(MAX_READ_FIRST)} a run whose code a person reads first`
          );
          continue;
        }
        readFirstCount += 1;
      }
      taken.add(id);
      proposals.push(proposal);
      row(
        "propose",
        heavy.length > 0
          ? `The static scan found ${heavy.join(", ")}: proposed for a person to read the code`
          : "Passes the rules and the static scan"
      );
    } catch (error) {
      row("no", `Could not be checked: ${oneLine((error as Error).message, 200)}`);
    }
  }
  rows.sort((a, b) => (a.upstream.toLowerCase() < b.upstream.toLowerCase() ? -1 : 1));
  return {
    roster: {
      version: 1,
      generatedAt: input.now.toISOString(),
      searched: {
        github: GITHUB_QUERIES.length,
        lists: COMMUNITY_LISTS.length,
        npm: NPM_QUERIES.length,
        hits: found.length
      },
      rows
    },
    proposals
  };
}

/** The entry for one candidate, or the reason it is not proposed. */
async function propose(
  item: Found,
  id: string,
  now: Date,
  deps: RosterDeps
): Promise<Proposal | string> {
  const source: CatalogEntry["source"] =
    item.kind === "npm"
      ? { type: "npm", package: item.upstream, version: "0", maintainers: [] }
      : // The tag and file name are placeholders: `latest` finds the newest .wgt.
        {
          type: "github-release",
          repo: item.upstream,
          ownerId: item.ownerId ?? 1,
          tag: "v0",
          asset: "app.wgt"
        };
  const latest = await deps.resolver.latest({ source } as CatalogEntry);
  const data = await deps.getBytes(latest.artifactUrl, MAX_PACKAGE_BYTES);
  const sha256 = createHash("sha256").update(data).digest("hex");
  if (latest.sha256 !== undefined && latest.sha256 !== sha256)
    return "The download does not match the digest GitHub lists";
  if (latest.integrity !== undefined && !integrityMatches(data, latest.integrity))
    return "The download does not match npm's integrity string";
  const files = await deps.unpack(data);
  let draft: CatalogEntry;
  try {
    draft = draftEntry(files, id);
  } catch (error) {
    return `The catalog cannot take the package: ${oneLine((error as Error).message, 200)}`;
  }
  const scan = scanPackage(files);
  const rules = [...new Set(scan.findings.map((finding) => finding.rule))].sort();
  const owner =
    latest.source.type === "npm"
      ? latest.source.maintainers.at(0)
      : latest.source.repo.split("/")[0];
  const summary = oneLine(item.description, 160);
  let entry = validateEntry({
    ...draft,
    ...(summary ? { summary } : {}),
    category: guessCategory(`${item.name} ${item.description}`),
    source: latest.source,
    artifact: { url: latest.artifactUrl, sha256, size: data.length },
    author: {
      name: owner ?? item.upstream,
      ...(latest.source.type === "npm" ? {} : { github: owner }),
      confirmed: false
    },
    badge: "community",
    ...(item.license ? { license: item.license } : {}),
    ...(latest.released ? { released: latest.released } : {}),
    ...(item.kind === "github"
      ? {
          links: {
            source: `https://github.com/${item.upstream}`,
            ...(item.homepage ? { homepage: item.homepage } : {})
          }
        }
      : {})
  });
  const shown =
    item.kind === "github"
      ? await pictures(item.upstream, latest, files, deps)
      : { icon: undefined, iconFrom: "none" as const, screenshots: [] };
  entry = validateEntry({
    ...entry,
    description: factsDescription(entry),
    ...(shown.icon ? { icon: shown.icon } : {}),
    ...(shown.screenshots.length ? { screenshots: shown.screenshots } : {})
  });
  return {
    entry,
    facts: {
      upstream: item.upstream,
      ...(item.stars !== undefined ? { stars: item.stars } : {}),
      ...(latest.released
        ? {
            releaseAgeDays: Math.max(
              0,
              Math.floor((now.getTime() - Date.parse(latest.released)) / 86_400_000)
            )
          }
        : {}),
      scanRules: rules,
      icon: shown.iconFrom,
      summaryFromProject: summary !== ""
    }
  };
}

const ORIGIN_WORDS = { project: "the project's", tizenshelf: "made by TizenShelf in the emulator" };

/**
 * The pull request's text: what a person checks before approving, short enough for one phone
 * screen. Every value comes from the checked entry; outside text goes through `oneLine`.
 * An entry that the search did not find has no facts: the text then says only what the entry says.
 */
export function proposalBody(entry: CatalogEntry, facts: Partial<ProposalFacts>): string {
  const code = (value: string) => "`" + value.replace(/`/g, "'") + "`";
  // Plain text in the body: no markup, and no @name that would notify someone.
  const plain = (value: string, max: number) => oneLine(value, max).replace(/@/g, "@ ");
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;
  const scanned = Array.isArray(facts.scanRules);
  const searched = typeof facts.summaryFromProject === "boolean";
  const rules = (Array.isArray(facts.scanRules) ? facts.scanRules : []).filter(
    (rule) => typeof rule === "string" && /^[a-z0-9-]{1,40}$/.test(rule)
  );
  const icons: Record<string, string | undefined> = {
    package: "from the package",
    repository: "from the repository"
  };
  const icon =
    icons[String(facts.icon)] ?? (entry.icon ? "pinned in the entry" : "none of 512 px or more");
  const age = number(facts.releaseAgeDays);
  const stars = number(facts.stars);
  const version = entry.source.type === "npm" ? entry.source.version : entry.source.tag;
  const where =
    entry.source.type === "npm"
      ? `npm ${code(entry.source.package)}`
      : `GitHub ${code(entry.source.repo)}`;
  const short = (items: string[]) =>
    items.length
      ? items.map((item) => code(item.replace(/^https?:\/\/[^/]+\/privilege\//, ""))).join(" ")
      : "none";
  const shots = entry.screenshots ?? [];
  const heavy = readFirst(rules);
  const lines = [
    `**${plain(entry.name, 80)}** ${code(entry.id)}: ${plain(entry.summary, 200)}`,
    "",
    ...(heavy.length
      ? [
          `**Read the code first.** The static scan found ${short(heavy)}; the full scan comment shows where.`,
          ""
        ]
      : []),
    "| | |",
    "|---|---|",
    `| Source | ${where}, ${code(version)}${entry.released ? ` of ${entry.released}` : ""}${age ? ` (${age} days ago)` : ""} |`,
    `| Author | ${code(oneLine(entry.author.name, 60))}${stars ? `, ${stars} stars` : ""} |`,
    `| Licence | ${entry.license ? code(entry.license) : "none found"} |`,
    `| Category | ${entry.category}${searched ? " (guessed from its words)" : ""} |`,
    `| Package | ${(entry.artifact.size / 1048576).toFixed(1)} MB, minTizen ${entry.minTizen} |`,
    `| Privileges | ${short(entry.privileges)} |`,
    `| Hosts | ${short(entry.hosts)} |`,
    ...(scanned ? [`| Static scan | ${rules.length ? short(rules) : "no findings"} |`] : []),
    `| Icon | ${icon} |`,
    `| Screenshots | ${String(shots.filter((s) => s.by !== "tizenshelf").length)} from the project, ${String(shots.filter((s) => s.by === "tizenshelf").length)} made by TizenShelf |`,
    ""
  ];
  shots.forEach((shot, index) => {
    if (!/^https:\/\/[A-Za-z0-9._~%/-]{1,600}$/.test(shot.url)) return;
    lines.push(`![${String(index + 1)}: ${ORIGIN_WORDS[shot.by ?? "project"]}](${shot.url})`);
  });
  lines.push("");
  if (searched)
    lines.push(
      "Found by the catalog's daily search; nothing merges until the owner approves.",
      facts.summaryFromProject
        ? "The summary is the project's own description: rewrite it if it makes claims."
        : "The summary is the app's name: write one.",
      "The description states only checked facts: add what the app does. The full scan follows as a comment."
    );
  else lines.push("Nothing merges until the owner approves. The full scan is in a comment.");
  return lines.join("\n");
}

/** GitHub's GraphQL API with GITHUB_TOKEN (it takes no anonymous query); resolves to `data`. */
export async function liveGraphql(query: string): Promise<unknown> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GitHub's GraphQL API needs GITHUB_TOKEN");
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "tizenshelf-catalog"
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error(`GraphQL answered ${String(response.status)}`);
  const body = obj(await response.json());
  // A repository that is gone is an error next to the others' data, not a failure of the query.
  if (!("data" in body)) throw new Error("GraphQL sent no data");
  return body.data;
}
