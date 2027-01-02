// SPDX-License-Identifier: GPL-3.0-only
// The facts an entry's source has on GitHub and npm, read by the tools themselves, never from the pull request.

import { execFileSync } from "node:child_process";
import type { CatalogEntry } from "@tizenshelf/core";
import { few, q } from "./merge-rule.js";

/** What GitHub and npm say about an entry's source; only the fields its source type has are set. */
export interface ResolvedFacts {
  /** GitHub: the repository owner's numeric id. */
  ownerId?: number;
  /** GitHub release: the asset's download address, its digest (when GitHub lists one) and size. */
  assetUrl?: string;
  assetSha256?: string;
  assetSize?: number;
  /** GitHub tag: the commit the tag points at now. */
  commit?: string;
  /** npm: the tarball address, its integrity string and the registry's maintainers. */
  tarballUrl?: string;
  integrity?: string;
  maintainers?: string[];
  /** GitHub: the website the repository names, when it names one. */
  homepage?: string;
}

/** The newest upstream version of an entry's source, as GitHub or npm describe it. */
export interface LatestRelease {
  source: CatalogEntry["source"];
  artifactUrl: string;
  /** The digest GitHub lists for a release file, or npm's integrity string, when there is one. */
  sha256?: string;
  integrity?: string;
  /** GitHub release: the day it was published (YYYY-MM-DD) and its notes. */
  released?: string;
  notes?: string;
}

export interface SourceResolver {
  /** Resolves the facts of `entry.source`; rejects when GitHub or npm cannot say. */
  resolve(entry: CatalogEntry): Promise<ResolvedFacts>;
  /**
   * The newest version upstream (the update bot's input). A release must have the entry's file,
   * under its name with the new version in it: another file can be another edition of the app.
   * "any widget" takes the first .wgt, for a project that is not listed and has no name to expect.
   */
  latest(entry: CatalogEntry, file?: "any widget"): Promise<LatestRelease>;
}

export type JsonGet = (url: string) => Promise<unknown>;
export type LsRemote = (repo: string, tag: string) => string | undefined;

const API_TIMEOUT_MS = 15000;
const MAX_JSON_BYTES = 4 * 1024 * 1024;

/** A read-only JSON GET with a timeout and a size limit; GITHUB_TOKEN, when set, only raises the rate limit. */
export const httpJson: JsonGet = async (url) => {
  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": "tizenshelf-catalog"
  };
  if (process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/")) {
    headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_JSON_BYTES) throw new Error(`${url} sent too much`);
  return JSON.parse(body.toString("utf8")) as unknown;
};

/** `git ls-remote` for a tag: the peeled commit when the tag is annotated. */
export const gitLsRemote: LsRemote = (repo, tag) => {
  const output = execFileSync(
    "git",
    [
      "ls-remote",
      "--",
      `https://github.com/${repo}.git`,
      `refs/tags/${tag}`,
      `refs/tags/${tag}^{}`
    ],
    { encoding: "utf8", timeout: API_TIMEOUT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }
  );
  const lines = output.trim().split("\n").filter(Boolean);
  const peeled = lines.find((line) => line.endsWith("^{}"));
  const direct = lines.find((line) => line.endsWith(`refs/tags/${tag}`));
  return (peeled ?? direct)?.split("\t")[0];
};

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what} is not what was expected`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw new Error(`${what} is missing`);
  return value;
}

async function repoFacts(
  get: JsonGet,
  repo: string
): Promise<{ ownerId: number; homepage?: string }> {
  const repository = record(await get(`https://api.github.com/repos/${repo}`), "the repository");
  const owner = record(repository.owner, "the owner");
  if (typeof owner.id !== "number") throw new Error("the owner id is missing");
  const homepage = repository.homepage;
  return { ownerId: owner.id, ...(typeof homepage === "string" && homepage ? { homepage } : {}) };
}

/** The live resolver: api.github.com, `git ls-remote` and registry.npmjs.org, all read-only. */
export function liveResolver(deps?: { get?: JsonGet; lsRemote?: LsRemote }): SourceResolver {
  const get = deps?.get ?? httpJson;
  const lsRemote = deps?.lsRemote ?? gitLsRemote;
  return {
    resolve: async (entry) => {
      const source = entry.source;
      if (source.type === "npm") {
        const name = source.package.replace(/\//g, "%2f");
        const version = record(
          await get(`https://registry.npmjs.org/${name}/${encodeURIComponent(source.version)}`),
          "the npm version"
        );
        const dist = record(version.dist, "dist");
        const maintainers = Array.isArray(version.maintainers)
          ? (version.maintainers as unknown[])
          : [];
        return {
          tarballUrl: text(dist.tarball, "dist.tarball"),
          integrity: text(dist.integrity, "dist.integrity"),
          maintainers: maintainers.map((item) =>
            text(record(item, "a maintainer").name, "a maintainer name")
          )
        };
      }
      const repo = await repoFacts(get, source.repo);
      if (source.type === "github-tag") {
        return { ...repo, commit: lsRemote(source.repo, source.tag) };
      }
      const release = record(
        await get(
          `https://api.github.com/repos/${source.repo}/releases/tags/${encodeURIComponent(source.tag)}`
        ),
        "the release"
      );
      const assets = Array.isArray(release.assets) ? (release.assets as unknown[]) : [];
      const asset = assets
        .map((item) => record(item, "an asset"))
        .find((item) => item.name === source.asset);
      if (!asset) throw new Error(`the release ${source.tag} has no file ${source.asset}`);
      const digest =
        typeof asset.digest === "string" ? /^sha256:([0-9a-f]{64})$/.exec(asset.digest) : null;
      return {
        ...repo,
        assetUrl: text(asset.browser_download_url, "browser_download_url"),
        ...(digest ? { assetSha256: digest[1] } : {}),
        ...(typeof asset.size === "number" ? { assetSize: asset.size } : {})
      };
    },
    latest: async (entry, file) => {
      const source = entry.source;
      if (source.type === "npm") {
        const name = source.package.replace(/\//g, "%2f");
        const version = record(
          await get(`https://registry.npmjs.org/${name}/latest`),
          "the latest npm version"
        );
        const dist = record(version.dist, "dist");
        const maintainers = Array.isArray(version.maintainers)
          ? (version.maintainers as unknown[])
          : [];
        return {
          source: {
            type: "npm",
            package: source.package,
            version: text(version.version, "version"),
            maintainers: maintainers.map((item) =>
              text(record(item, "a maintainer").name, "a maintainer name")
            )
          },
          artifactUrl: text(dist.tarball, "dist.tarball"),
          integrity: text(dist.integrity, "dist.integrity")
        };
      }
      const { ownerId } = await repoFacts(get, source.repo);
      if (source.type === "github-tag") {
        const tags = await get(`https://api.github.com/repos/${source.repo}/tags?per_page=1`);
        const first = record(
          Array.isArray(tags) ? (tags as unknown[])[0] : undefined,
          "the newest tag"
        );
        const tag = text(first.name, "the tag name");
        const commit = text(record(first.commit, "the tag commit").sha, "the tag commit");
        return {
          source: { type: "github-tag", repo: source.repo, ownerId, tag, commit },
          artifactUrl: `https://github.com/${source.repo}/archive/refs/tags/${tag}.tar.gz`
        };
      }
      const release = record(
        await get(`https://api.github.com/repos/${source.repo}/releases/latest`),
        "the latest release"
      );
      const tag = text(release.tag_name, "the release tag");
      const assets = (Array.isArray(release.assets) ? (release.assets as unknown[]) : []).map(
        (item) => record(item, "an asset")
      );
      // The file keeps its name from release to release except for the version in it.
      const bare = (value: string) => value.replace(/^v/, "");
      const expected = source.asset.split(bare(source.tag)).join(bare(tag));
      const asset = assets.find((item) =>
        file === "any widget" ? String(item.name).endsWith(".wgt") : item.name === expected
      );
      if (!asset) {
        const missing = file === "any widget" ? ".wgt file" : `file ${q(expected)}`;
        const names = few(assets.map((item) => String(item.name))) || "none";
        throw new Error(`the latest release ${q(tag)} has no ${missing}. Its files: ${names}.`);
      }
      const digest =
        typeof asset.digest === "string" ? /^sha256:([0-9a-f]{64})$/.exec(asset.digest) : null;
      return {
        source: {
          type: "github-release",
          repo: source.repo,
          ownerId,
          tag,
          asset: text(asset.name, "the asset name")
        },
        artifactUrl: text(asset.browser_download_url, "browser_download_url"),
        ...(digest ? { sha256: digest[1] } : {}),
        ...(typeof release.published_at === "string"
          ? { released: release.published_at.slice(0, 10) }
          : {}),
        ...(typeof release.body === "string" ? { notes: release.body } : {})
      };
    }
  };
}
