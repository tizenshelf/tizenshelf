// SPDX-License-Identifier: GPL-3.0-only
// The update bot's work: find the newest upstream version of an entry and write the entry for it,
// and the fields the tools make for any entry at the version it lists.

// The bot never copies a field from anywhere but GitHub or npm: the source
// facts, the address, and the size and hash it measures itself on the file it
// downloaded (and checks against the digest or integrity upstream lists).

import { createHash } from "node:crypto";
import {
  isRevoked,
  MAX_CHANGES,
  nativeHosts,
  tizenBelow,
  tpk,
  validateEntry,
  withFile,
  type CatalogEntry,
  type RevocationList,
  type TvFile
} from "@tizenshelf/core";
import { httpsFetch, integrityMatches } from "./artifact.js";
import { pictures, type PictureDeps } from "./listing.js";
import type { SourceResolver } from "./resolve.js";
import { factsDescription, openLicense } from "./roster.js";
import { entryPrivileges, scanPackage, type Effect } from "./scan.js";

const MAX_ARTIFACT_BYTES = 200 * 1024 * 1024;

export type Download = (url: string, maxBytes: number) => Promise<Buffer>;
export type RefreshDeps = PictureDeps & {
  unpack: (data: Buffer) => Promise<Map<string, Buffer>>;
};

function version(entry: CatalogEntry): string {
  return entry.source.type === "npm" ? entry.source.version : entry.source.tag;
}

// Notes with a "## Highlights" section (the store's own releases): its list is what is new for a
// person; the rest is the download table and the full log.
function highlightsOf(notes: string): string | undefined {
  const lines = notes.split("\n").map((line) => line.trimEnd());
  const start = lines.indexOf("## Highlights");
  if (start === -1) return undefined;
  const end = lines.findIndex((line, index) => index > start && /^[#<]/.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

/** Release notes as plain text of at most MAX_CHANGES characters, or undefined when empty. */
export function plainChanges(notes: string): string | undefined {
  // Notes are another project's text: bounded before any pattern runs, comments cut by position,
  // and no angle bracket survives, so nothing in the result can be read as markup.
  const bounded = notes.slice(0, 20000);
  let text = highlightsOf(bounded) ?? bounded;
  for (let open = text.indexOf("<!--"); open !== -1; open = text.indexOf("<!--")) {
    const close = text.indexOf("-->", open + 4);
    text = text.slice(0, open) + (close === -1 ? "" : text.slice(close + 3));
  }
  // Tags go until none is left: cutting one can join the halves of another.
  for (let before = ""; before !== text;) {
    before = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  const plain = text
    .replace(/[<>]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*#+[ \t]*/gm, "")
    .replace(/^[ \t]*[-*+][ \t]+/gm, "- ")
    .replace(/[*_`]{1,3}([^*_`\n]+)[*_`]{1,3}/g, "$1")
    .replace(/\r/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!plain) return undefined;
  if (plain.length <= MAX_CHANGES) return plain;
  const cut = plain.slice(0, MAX_CHANGES - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"))).trimEnd() + "…";
}

/**
 * The entry for the newest upstream version, or null when it is already listed.
 * Everything but the version pins is copied from `entry`, `rollout` included
 * (publish stamps it later), except `released`, `changes` and `urgent`, which describe the old
 * version: the first two come from the new release when GitHub gives them, and are left out otherwise.
 * With `refresh`, the new version also gets the fields the tools make (refreshEntry) and, for a
 * widget or a native app, the privileges and the Tizen version its manifest asks for. Throws when
 * the download does not match the digest or integrity upstream lists.
 */
export async function bumpEntry(
  entry: CatalogEntry,
  resolver: SourceResolver,
  download: Download = (url, max) => httpsFetch(url, max),
  revocations?: RevocationList,
  refresh?: RefreshDeps
): Promise<CatalogEntry | null> {
  const latest = await resolver.latest(entry);
  const next: CatalogEntry = { ...entry, source: latest.source };
  if (version(next) === version(entry)) return null;
  // A revoked version is never proposed: publish would leave it out.
  if (isRevoked(next, version(next), revocations)) return null;
  // An upstream can mark an old release as its latest: no app goes back without a person.
  if (latest.released && entry.released && latest.released < entry.released) {
    throw new Error(
      `${entry.id}: ${version(next)} of ${latest.released} is older than the listed ` +
        `${version(entry)} of ${entry.released}`
    );
  }
  const data = await download(latest.artifactUrl, MAX_ARTIFACT_BYTES);
  next.artifact = pinned(entry.id, latest, data);
  if (latest.integrity !== undefined && !integrityMatches(data, latest.integrity)) {
    throw new Error(`${entry.id}: the download does not match npm's integrity string`);
  }
  delete next.released;
  delete next.changes;
  delete next.urgent;
  if (latest.released) next.released = latest.released;
  const changes = latest.notes === undefined ? undefined : plainChanges(latest.notes);
  if (changes) next.changes = changes;
  if (entry.files) next.files = await newFiles(entry, latest, resolver, download);
  const bumped = validateEntry(next);
  if (!refresh) return bumped;
  // A widget's privileges are what its own config.xml asks for. The review compares them with the
  // earlier version's package, so a new privilege still needs a person.
  if (bumped.kind === "wgt") {
    const { privileges } = scanPackage(await refresh.unpack(data));
    bumped.privileges = entryPrivileges(bumped.id, privileges);
  }
  if (bumped.kind === "tpk") {
    const { privileges, minTizen } = await nativeFacts(bumped, data);
    Object.assign(bumped, { privileges, minTizen });
    bumped.hosts = nativeHosts(privileges);
  }
  return refreshEntry(bumped, refresh, data);
}

type Latest = Awaited<ReturnType<SourceResolver["latest"]>>;

function pinned(id: string, latest: Latest, data: Buffer): CatalogEntry["artifact"] {
  const sha256 = createHash("sha256").update(data).digest("hex");
  if (latest.sha256 !== undefined && latest.sha256 !== sha256) {
    throw new Error(`${id}: the download does not match the digest GitHub lists`);
  }
  return { url: latest.artifactUrl, sha256, size: data.length };
}

/** What the manifest of a new version says that the entry must say too. */
async function nativeFacts(entry: CatalogEntry, data: Buffer) {
  const facts = await tpk.openTpk(data);
  if (facts.packageId !== entry.package)
    throw new Error(`${entry.id}: the new version has another package id: ${facts.packageId}`);
  return {
    privileges: facts.privileges,
    // (a person may have asked for a newer TV than the manifest does)
    minTizen: tizenBelow(entry.minTizen, facts.minTizen) ? facts.minTizen : entry.minTizen,
    machineCode: facts.machineCode.length > 0
  };
}

/** The further files of a native app in its new version, each beside the same TVs as before. */
async function newFiles(
  entry: CatalogEntry,
  latest: Latest,
  resolver: SourceResolver,
  download: Download
): Promise<TvFile[]> {
  const taken = new Set([latest.artifactUrl]);
  const files: TvFile[] = [];
  for (const old of entry.files ?? []) {
    const one = withFile(entry, old);
    const found = await resolver.latest(one);
    const { source } = found;
    // The resolver falls back to any .tpk of the release: one for other TVs must not pass for this.
    if (source.type !== "github-release" || taken.has(found.artifactUrl))
      throw new Error(`${entry.id}: the new release has no file for Tizen ${old.minTizen}`);
    taken.add(found.artifactUrl);
    const data = await download(found.artifactUrl, MAX_ARTIFACT_BYTES);
    const { privileges, minTizen, machineCode } = await nativeFacts(one, data);
    const effects: Effect[] = (old.effects ?? []).filter((effect) => effect !== "machine-code");
    if (machineCode) effects.push("machine-code");
    files.push({
      asset: source.asset,
      artifact: pinned(entry.id, found, data),
      minTizen,
      ...(old.maxTizen ? { maxTizen: old.maxTizen } : {}),
      privileges,
      ...(effects.length ? { effects: effects.sort() } : {})
    });
  }
  return files;
}

/** The notes of the release an entry lists, when GitHub has a release for its tag. */
async function releaseNotes(
  source: CatalogEntry["source"],
  get: PictureDeps["get"]
): Promise<string | undefined> {
  if (source.type !== "github-release") return undefined;
  try {
    const release = (await get(
      `https://api.github.com/repos/${source.repo}/releases/tags/${encodeURIComponent(source.tag)}`
    )) as { body?: unknown } | null;
    return typeof release?.body === "string" ? release.body : undefined;
  } catch {
    // No release to read: the changes and the pictures of its notes are left out.
    return undefined;
  }
}

/**
 * The entry with the fields the tools make, for the version it lists: the effects the scan finds
 * in the package, and whatever it lacks of the icon, the project's screenshots (up to 3), the
 * release's changes, the licence and the description. What a person wrote stays, and nothing that
 * is installed changes: the pins, hosts and privileges are kept. `data` is the package when the
 * caller has it already.
 */
export async function refreshEntry(
  entry: CatalogEntry,
  deps: RefreshDeps,
  data?: Buffer
): Promise<CatalogEntry> {
  data ??= await deps.getBytes(entry.artifact.url, entry.artifact.size + 1);
  if (createHash("sha256").update(data).digest("hex") !== entry.artifact.sha256)
    throw new Error(`${entry.id}: the package does not match its pin`);
  const files = await deps.unpack(data);
  // The scan cannot see the home network the dynamic run reached, nor most of what a native app
  // does: those stay when listed.
  const effects = [
    ...new Set([
      ...scanPackage(files).effects,
      ...(entry.effects ?? []).filter(
        (effect) => effect === "home-network" || (entry.kind === "tpk" && effect !== "machine-code")
      )
    ])
  ].sort();
  let next: CatalogEntry = { ...entry, effects };
  if (!effects.length) delete next.effects;
  if (entry.source.type !== "npm") {
    const repo = entry.source.repo;
    const notes = await releaseNotes(entry.source, deps.get);
    const changes = entry.changes ?? (notes === undefined ? undefined : plainChanges(notes));
    const shots = entry.screenshots ?? [];
    const latest = { source: entry.source, artifactUrl: entry.artifact.url, notes };
    const shown =
      entry.icon && shots.length >= 3
        ? { icon: undefined, screenshots: [] }
        : await pictures(repo, latest, files, deps);
    const seen = new Set(shots.map((shot) => shot.sha256));
    const added = shown.screenshots.filter((shot) => !seen.has(shot.sha256));
    let license = entry.license;
    if (!license) {
      const about = (await deps.get(`https://api.github.com/repos/${repo}`)) as {
        license?: { spdx_id?: unknown } | null;
      } | null;
      const spdx = about?.license?.spdx_id;
      license = openLicense(typeof spdx === "string" ? spdx : undefined);
    }
    next = {
      ...next,
      ...(entry.icon || !shown.icon ? {} : { icon: shown.icon }),
      ...(shots.length < 3 && added.length
        ? { screenshots: [...shots, ...added].slice(0, 3) }
        : {}),
      ...(changes ? { changes } : {}),
      ...(license ? { license } : {})
    };
  }
  next = validateEntry(next);
  return next.description ? next : validateEntry({ ...next, description: factsDescription(next) });
}
