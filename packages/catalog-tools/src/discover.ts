// SPDX-License-Identifier: GPL-3.0-only
// Community discovery: find apps nobody listed, scan them, and write community.json.

// GitHub topics and npm keywords only propose names. Every fact in the list is
// read again from GitHub or npm, and the scan runs on the downloaded file, so
// nothing a repository says about itself is copied.

import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogEntry } from "@tizenshelf/core";
import { httpsFetch, integrityMatches, unpackArtifact } from "./artifact.js";
import { httpJson, liveResolver, type JsonGet, type SourceResolver } from "./resolve.js";
import { readPackageDir, scanPackage, type ScanResult } from "./scan.js";

type Source = CatalogEntry["source"];

/** What a search proposes: an id of our making and a source to ask GitHub or npm about. */
export interface Candidate {
  id: string;
  name: string;
  summary: string;
  source: Source;
}

/** One row of community.json. Never carries a badge: community apps are not reviewed. */
export interface CommunityEntry {
  id: string;
  name: string;
  summary: string;
  source: Source;
  artifact: { url: string; sha256: string; size: number };
  scan: { privileges: string[]; hosts: string[]; findings: number; rules: string[] };
  scannedAt: string;
}

export interface CommunityList {
  version: 1;
  generatedAt: string;
  entries: CommunityEntry[];
}

export interface Finder {
  search(): Promise<Candidate[]>;
}

export interface DiscoverDeps {
  finder: Finder;
  resolver: SourceResolver;
  download: (url: string, maxBytes: number) => Promise<Buffer>;
  /** Turns a downloaded file into the package's files; the real one unpacks to a temp folder. */
  unpack: (data: Buffer) => Promise<Map<string, Buffer>>;
  log: (line: string) => void;
  /** Ids, GitHub repositories (owner/name) and npm packages the owner took off the list for good. */
  denied?: ReadonlySet<string>;
}

const ID = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const MAX_BYTES = 200 * 1024 * 1024;
const TOPICS = ["tizenbrew-module", "tizen-tv-app"];

const versionOf = (source: Source): string => (source.type === "npm" ? source.version : source.tag);

/** An id from a repository or package name; undefined when it cannot make a valid one. */
export function idFor(name: string): string | undefined {
  const id = name
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 39)
    .replace(/-$/, "");
  return ID.test(id) ? id : undefined;
}

/** Diffing. A candidate that the search no longer returns, or whose upstream answers 404, is dropped. */
export async function discover(
  previous: CommunityList | undefined,
  listedIds: ReadonlySet<string>,
  now: Date,
  deps: DiscoverDeps
): Promise<{ list: CommunityList; added: string[]; changed: string[]; removed: string[] }> {
  const before = new Map((previous?.entries ?? []).map((item) => [item.id, item]));
  const entries: CommunityEntry[] = [];
  const added: string[] = [];
  const changed: string[] = [];
  const seen = new Set<string>();
  for (const candidate of await deps.finder.search()) {
    // Listed by the catalog already: the catalog's entry wins, the community copy goes.
    if (listedIds.has(candidate.id) || seen.has(candidate.id)) continue;
    const upstream =
      candidate.source.type === "npm" ? candidate.source.package : candidate.source.repo;
    if (deps.denied?.has(candidate.id) || deps.denied?.has(upstream)) continue;
    seen.add(candidate.id);
    const old = before.get(candidate.id);
    try {
      // `latest` reads only `source`.
      const latest = await deps.resolver.latest(
        { source: candidate.source } as CatalogEntry,
        "any widget"
      );
      if (old && versionOf(old.source) === versionOf(latest.source)) {
        entries.push(old);
        continue;
      }
      const data = await deps.download(latest.artifactUrl, MAX_BYTES);
      const sha256 = createHash("sha256").update(data).digest("hex");
      if (latest.sha256 !== undefined && latest.sha256 !== sha256) {
        throw new Error("the download does not match the digest GitHub lists");
      }
      if (latest.integrity !== undefined && !integrityMatches(data, latest.integrity)) {
        throw new Error("the download does not match npm's integrity string");
      }
      const scan: ScanResult = scanPackage(await deps.unpack(data));
      entries.push({
        id: candidate.id,
        name: candidate.name,
        summary: candidate.summary,
        source: latest.source,
        artifact: { url: latest.artifactUrl, sha256, size: data.length },
        scan: {
          privileges: scan.privileges,
          hosts: scan.hosts,
          findings: scan.findings.length,
          rules: [...new Set(scan.findings.map((finding) => finding.rule))].sort()
        },
        scannedAt: now.toISOString()
      });
      (old ? changed : added).push(candidate.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Upstream gone: drop it. Any other failure may pass, so the last good row stays.
      if (old && !message.includes("answered 404")) entries.push(old);
      deps.log(`${candidate.id}: ${message}`);
    }
  }
  const removed = [...before.keys()].filter((id) => !entries.some((item) => item.id === id));
  entries.sort((a, b) => (a.id < b.id ? -1 : 1));
  // An unchanged list keeps its date, so the workflow commits and signs only real changes.
  const same = JSON.stringify(entries) === JSON.stringify(previous?.entries);
  const generatedAt = previous && same ? previous.generatedAt : now.toISOString();
  return { list: { version: 1, generatedAt, entries }, added, changed, removed };
}

/** Throws unless `data` is a community list this tool could have written; publish checks before it signs. */
export function validateCommunity(data: unknown): CommunityList {
  const list = data as Partial<CommunityList> | null;
  if (list?.version !== 1 || !Array.isArray(list.entries)) {
    throw new Error("community.json is not a version 1 list");
  }
  for (const item of list.entries as Partial<CommunityEntry>[]) {
    if (
      !ID.test(String(item.id)) ||
      typeof item.name !== "string" ||
      typeof item.summary !== "string" ||
      !String(item.artifact?.url).startsWith("https://") ||
      !/^[0-9a-f]{64}$/.test(String(item.artifact?.sha256)) ||
      !Array.isArray(item.scan?.privileges) ||
      "badge" in item
    ) {
      throw new Error(`community.json: bad entry ${String(item.id)}`);
    }
  }
  return list as CommunityList;
}

type Json = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value.slice(0, 120) : "");

/** The live finder: GitHub repositories by topic, npm packages by keyword. */
export function liveFinder(get: JsonGet = httpJson): Finder {
  return {
    search: async () => {
      const found: Candidate[] = [];
      for (const topic of TOPICS) {
        const result = (await get(
          `https://api.github.com/search/repositories?q=topic:${topic}&per_page=100`
        )) as { items?: Json[] };
        for (const repo of result.items ?? []) {
          const id = idFor(String(repo.full_name));
          const ownerId = (repo.owner as Json | undefined)?.id;
          if (!id || repo.fork || repo.archived || typeof ownerId !== "number") continue;
          found.push({
            id,
            name: String(repo.name),
            summary: text(repo.description),
            // The tag and file name are placeholders: `latest` finds the newest .wgt.
            source: {
              type: "github-release",
              repo: String(repo.full_name),
              ownerId,
              tag: "v0",
              asset: "app.wgt"
            }
          });
        }
      }
      const npm = (await get(
        "https://registry.npmjs.org/-/v1/search?text=keywords:tizenbrew&size=250"
      )) as { objects?: { package: Json }[] };
      for (const { package: pkg } of npm.objects ?? []) {
        const id = idFor(String(pkg.name));
        if (!id) continue;
        found.push({
          id,
          name: String(pkg.name),
          summary: text(pkg.description),
          source: {
            type: "npm",
            package: String(pkg.name),
            version: String(pkg.version),
            maintainers: []
          }
        });
      }
      return found;
    }
  };
}

export async function unpackToFiles(data: Buffer): Promise<Map<string, Buffer>> {
  const dir = mkdtempSync(join(tmpdir(), "tizenshelf-discover-"));
  try {
    // unpackArtifact has already removed a tarball's first folder (npm's package/).
    await unpackArtifact(data, dir);
    return readPackageDir(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * `discover --entries DIR [--previous FILE] [--deny FILE] --out FILE`: writes the new list and prints
 * what moved. The deny file is a JSON array of ids, GitHub repositories and npm packages.
 */
export async function discoverCommand(
  flags: { entries: string; previous?: string; deny?: string; out: string; now: Date },
  out: (line: string) => void,
  deps: Partial<DiscoverDeps> = {}
): Promise<void> {
  const previous = flags.previous
    ? validateCommunity(JSON.parse(readFileSync(flags.previous, "utf8")))
    : undefined;
  const listed = new Set(
    readdirSync(flags.entries)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
  );
  const result = await discover(previous, listed, flags.now, {
    finder: deps.finder ?? liveFinder(),
    resolver: deps.resolver ?? liveResolver(),
    download: deps.download ?? ((url, max) => httpsFetch(url, max)),
    unpack: deps.unpack ?? unpackToFiles,
    denied: new Set(
      flags.deny ? (JSON.parse(readFileSync(flags.deny, "utf8")) as string[]).map(String) : []
    ),
    log:
      deps.log ??
      ((line) => {
        console.error(line);
      })
  });
  writeFileSync(flags.out, JSON.stringify(result.list, null, 2) + "\n");
  out(
    `community: ${String(result.list.entries.length)} listed, added ${result.added.join(",") || "-"}, ` +
      `changed ${result.changed.join(",") || "-"}, removed ${result.removed.join(",") || "-"}`
  );
}
