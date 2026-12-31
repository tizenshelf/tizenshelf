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
  tpk,
  validateEntry,
  type CatalogEntry,
  type RevocationList
} from "@tizenshelf/core";
import { httpsFetch, integrityMatches } from "./artifact.js";
import { pictures, type PictureDeps } from "./listing.js";
import type { SourceResolver } from "./resolve.js";
import { factsDescription, openLicense } from "./roster.js";
import { entryPrivileges, scanPackage } from "./scan.js";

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
  const sha256 = createHash("sha256").update(data).digest("hex");
  if (latest.sha256 !== undefined && latest.sha256 !== sha256) {
    throw new Error(`${entry.id}: the download does not match the digest GitHub lists`);
  }
  if (latest.integrity !== undefined && !integrityMatches(data, latest.integrity)) {
    throw new Error(`${entry.id}: the download does not match npm's integrity string`);
  }
  next.artifact = { url: latest.artifactUrl, sha256, size: data.length };
  delete next.released;
  delete next.changes;
  delete next.urgent;
  if (latest.released) next.released = latest.released;
  const changes = latest.notes === undefined ? undefined : plainChanges(latest.notes);
  if (changes) next.changes = changes;
  const bumped = validateEntry(next);
  if (!refresh) return bumped;
  // A widget's privileges are what its own config.xml asks for. The review compares them with the
  // earlier version's package, so a new privilege still needs a person.
  if (bumped.kind === "wgt") {
    const { privileges } = scanPackage(await refresh.unpack(data));
    bumped.privileges = entryPrivileges(bumped.id, privileges);
  }
  if (bumped.kind === "tpk") {
    const facts = await tpk.openTpk(data);
    if (facts.packageId !== bumped.package)
      throw new Error(`${entry.id}: the new version has another package id: ${facts.packageId}`);
    bumped.privileges = facts.privileges;
    bumped.hosts = nativeHosts(facts.privileges);
    // (a person may have asked for a newer TV than the manifest does)
    if (Number(facts.minTizen) > Number(bumped.minTizen)) bumped.minTizen = facts.minTizen;
  }
  return refreshEntry(bumped, refresh, data);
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
