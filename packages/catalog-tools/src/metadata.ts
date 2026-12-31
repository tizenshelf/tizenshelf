// SPDX-License-Identifier: GPL-3.0-only
// Builds and writes the signed metadata of the catalog: targets and timestamp, each with a Sigstore bundle.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  type CatalogEntry,
  type CatalogTrust,
  canonicalJson,
  EVERYONE_HOURS,
  installedPart,
  isRevoked,
  PRESENTATION_FIELDS,
  entryPackageId,
  readRevocations,
  refreshCatalog,
  validateEntry,
  verifyBundle
} from "@tizenshelf/core";
import { validateCommunity } from "./discover.js";
import { validateDynamicResult } from "./dynamic-run.js";
import type { Signer } from "./signer.js";
import { holdUnderReview } from "./triage.js";

const DAY = 86_400_000;
/** How long each document stays valid; the timestamp job re-signs both before they lapse. */
export const EXPIRY_MS = {
  targets: 90 * DAY,
  timestamp: DAY
};

export interface Signed {
  signed: Record<string, unknown>;
  /** A Sigstore bundle over the canonical JSON of `signed`. */
  bundle: object;
}

type Role = "targets" | "timestamp";

function expires(now: Date, role: Role): string {
  return new Date(now.getTime() + EXPIRY_MS[role]).toISOString().replace(/\.\d+Z$/, "Z");
}

/**
 * Signs `signed` and checks the bundle as the TV will before returning it, so
 * a signature by the wrong workflow or of the wrong shape never gets published.
 */
export async function signMetadata(
  signed: Record<string, unknown>,
  signer: Signer,
  trust: CatalogTrust
): Promise<Signed> {
  const data = Buffer.from(canonicalJson(signed));
  const bundle = await signer(data);
  verifyBundle(bundle, data, trust.sigstore, trust.signers);
  return { signed, bundle };
}

export interface TargetFile {
  path: string;
  data: Buffer;
}

export function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Signs a target list (path to length and hashes) with a version and a fresh expiry. */
export function buildTargets(
  options: { version: number; now: Date; targets: Record<string, unknown> },
  signer: Signer,
  trust: CatalogTrust
): Promise<Signed> {
  return signMetadata(
    {
      _type: "targets",
      version: options.version,
      expires: expires(options.now, "targets"),
      targets: options.targets
    },
    signer,
    trust
  );
}

export function targetList(files: TargetFile[]): Record<string, unknown> {
  return Object.fromEntries(
    files.map((file) => [
      file.path,
      { length: file.data.length, hashes: { sha256: sha256(file.data) } }
    ])
  );
}

/** Signs a timestamp that pins the targets file by version, length and hash. */
export function buildTimestamp(
  options: { version: number; now: Date; targetsVersion: number; targetsData: Buffer },
  signer: Signer,
  trust: CatalogTrust
): Promise<Signed> {
  return signMetadata(
    {
      _type: "timestamp",
      version: options.version,
      expires: expires(options.now, "timestamp"),
      meta: {
        "targets.json": {
          version: options.targetsVersion,
          length: options.targetsData.length,
          hashes: { sha256: sha256(options.targetsData) }
        }
      }
    },
    signer,
    trust
  );
}

/** The bytes a metadata file is written as. */
export function serialize(metadata: Signed): Buffer {
  return Buffer.from(JSON.stringify(metadata, null, 2) + "\n");
}

function write(dir: string, name: string, data: Buffer): void {
  mkdirSync(join(dir, name, ".."), { recursive: true });
  writeFileSync(join(dir, name), data);
}

function readSigned(dir: string, name: string): Signed {
  return JSON.parse(readFileSync(join(dir, name), "utf8")) as Signed;
}

export interface PublishResult {
  timestamp: number;
  targets: number;
  files: string[];
}

export interface Rollout {
  approvedBy: "human" | "auto";
  mergedAt: string;
  /**
   * While the newest version is an auto-merge that has not reached every TV yet: the newest
   * version before it that has, with its own rollout. Publish lists that one at the top of the
   * entry and the newest as its `staged`, so every store, staging-aware or not, keeps the app.
   */
  settled?: { entry: unknown; rollout: { approvedBy: "human" | "auto"; mergedAt: string } };
}

const REVOCATIONS_TARGET = "revocations.json";

/** What the scan saw for a verified entry: the rebuild and the dynamic run, as the publish job reads them. */
export interface Verification {
  rebuild?: { status?: unknown; authorConfirmed?: unknown };
  dynamic?: unknown;
}

function verifiedBlocker(entry: CatalogEntry, proof: Verification | undefined): string | undefined {
  if (!entry.build) return "it has no build recipe";
  if (!proof) return "no verification result was given for it";
  if (proof.rebuild?.status !== "equal") return "the rebuild did not come out equal";
  if (proof.rebuild.authorConfirmed !== true) return "the source holds no author confirmation";
  try {
    // Checked against this entry and this file; "clean" is recomputed from the findings.
    if (!validateDynamicResult(proof.dynamic, entry).clean) return "the dynamic run was not clean";
  } catch (error) {
    return (error as Error).message;
  }
  return undefined;
}

const versionOf = ({ source }: CatalogEntry): string =>
  source.type === "npm" ? source.version : source.tag;

function readEntryFiles(
  entriesDir: string,
  stamps: Record<string, Rollout> | undefined,
  revocationsPath: string | undefined,
  communityPath?: string,
  verification: Record<string, Verification> = {}
): TargetFile[] {
  const revocations =
    revocationsPath !== undefined && existsSync(revocationsPath)
      ? readFileSync(revocationsPath)
      : undefined;
  const list = revocations ? readRevocations(revocations) : undefined;
  const names = readdirSync(entriesDir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const revoked = [...(list?.revoked ?? [])];
  const packages = new Map<string, string>();
  const files = names.flatMap((name) => {
    const text = readFileSync(join(entriesDir, name));
    const entry = validateEntry(JSON.parse(text.toString("utf8")));
    if (name !== entry.id + ".json") {
      throw new Error(`${name} must be named ${entry.id}.json after its id`);
    }
    // Two entries with one package id would replace each other on the TV.
    const packageId = entryPackageId(entry);
    const holder = packages.get(packageId);
    if (holder) throw new Error(`${name}: ${holder} has the package id ${packageId} already`);
    packages.set(packageId, name);
    // An entry names its own revoked versions too: the signed list carries them, for the TVs that
    // have the version when the entry that names it is no longer listed.
    if (entry.revoked) revoked.push({ id: entry.id, ...entry.revoked });
    const listable = !isRevoked(entry, versionOf(entry), list);
    // The badge is not the entry's word: this job needs the rebuild and the dynamic result itself.
    if (listable && entry.badge === "verified") {
      const blocker = verifiedBlocker(
        entry,
        Object.prototype.hasOwnProperty.call(verification, entry.id)
          ? verification[entry.id]
          : undefined
      );
      if (blocker)
        throw new Error(`${name}: the verified badge needs the checks to pass here: ${blocker}`);
    }
    if (listable && !stamps) return [{ path: name, data: text }];
    // The rollout is the merge's, never the pull request's: publish writes it.
    if (listable && !Object.prototype.hasOwnProperty.call(stamps, entry.id)) {
      throw new Error(`${name}: there is no rollout stamp for ${entry.id}`);
    }
    const { settled, ...rollout } = stamps?.[entry.id] ?? {};
    const stamped = { ...(JSON.parse(text.toString("utf8")) as object), rollout };
    let listed: object | undefined = listable ? stamped : undefined;
    if (settled) {
      const before = validateEntry({ ...(settled.entry as object), rollout: settled.rollout });
      if (before.id !== entry.id) throw new Error(`${name}: its earlier version has another id`);
      // A revoked earlier version is never listed again: the newest stands alone, held back.
      if (!isRevoked(before, versionOf(before), { revoked })) {
        listed = {
          ...(settled.entry as object),
          rollout: settled.rollout,
          ...(listable ? { staged: stamped } : {})
        };
      }
    }
    // One revoked version stops no publish: the revocation itself would then reach no TV.
    if (!listable) {
      console.error(
        `${name}: version ${versionOf(entry)} is revoked; ` +
          (listed ? "the version before it is listed" : "the app is left out")
      );
    }
    return listed
      ? [{ path: name, data: Buffer.from(JSON.stringify(listed, null, 2) + "\n") }]
      : [];
  });
  // The revocation list travels in the same signed catalog, so every TV gets it with the entries.
  if (revoked.length > (list?.revoked.length ?? 0)) {
    const data = Buffer.from(JSON.stringify({ revoked }, null, 2) + "\n");
    files.push({ path: REVOCATIONS_TARGET, data });
  } else if (revocations) files.push({ path: REVOCATIONS_TARGET, data: revocations });
  // The community list is signed as it is, after the same checks discover applied.
  if (communityPath !== undefined) {
    const data = readFileSync(communityPath);
    validateCommunity(JSON.parse(data.toString("utf8")));
    files.push({ path: "community.json", data });
  }
  return files;
}

interface Versions {
  timestamp: number;
  targets: number;
}

const SITE = "site:";

/**
 * The versions the site really holds, found by running the TV's own client
 * over it, so metadata someone with write access to the site planted (or an
 * old targets file dressed in a new timestamp) is never signed over. Expiry
 * is not judged: a site whose timestamp lapsed must still be re-signed. A
 * site without a timestamp is empty.
 */
async function verifiedVersions(siteDir: string, trust: CatalogTrust): Promise<Versions> {
  if (!existsSync(join(siteDir, "timestamp.json"))) return { timestamp: 0, targets: 0 };
  const fetch = (url: string): Promise<Buffer | null> => {
    const file = join(siteDir, url.slice(SITE.length + 1));
    return Promise.resolve(existsSync(file) ? readFileSync(file) : null);
  };
  try {
    const catalog = await refreshCatalog({
      mirrors: [SITE, SITE],
      fetch,
      trust,
      state: { timestampVersion: 0, targetsVersion: 0 },
      now: new Date(),
      ignoreExpiry: true
    });
    return { timestamp: catalog.state.timestampVersion, targets: catalog.state.targetsVersion };
  } catch (error) {
    throw new Error(`The site does not verify: ${(error as Error).message}`);
  }
}

/**
 * Publishes the entries in `entriesDir` into `siteDir`: content-addressed
 * target files, then targets and timestamp, each one version above the last.
 * `revocationsPath` is published as the target revocations.json; `rollout`
 * gives every entry its rollout stamp (see stampRollout). A version on a
 * revocation list cannot be listed.
 */
export async function publish(options: {
  entriesDir: string;
  siteDir: string;
  now: Date;
  signer: Signer;
  trust: CatalogTrust;
  revocationsPath?: string;
  rollout?: Record<string, Rollout>;
  /** The signed community list (see discover). */
  communityPath?: string;
  /** Entries under review: a version change is not published for them. */
  underReview?: string[];
  /** By entry id: the rebuild and dynamic results a verified entry needs. */
  verification?: Record<string, Verification>;
}): Promise<PublishResult> {
  let files = readEntryFiles(
    options.entriesDir,
    options.rollout,
    options.revocationsPath,
    options.communityPath,
    options.verification
  );
  const before = await verifiedVersions(options.siteDir, options.trust);
  if (options.underReview?.length && before.targets > 0) {
    const listed = readSigned(options.siteDir, `${String(before.targets)}.targets.json`).signed
      .targets as Record<string, { hashes: { sha256: string } } | undefined>;
    files = holdUnderReview(
      files,
      options.underReview,
      (path) =>
        listed[path] &&
        readFileSync(join(options.siteDir, `targets/${listed[path].hashes.sha256}.${path}`))
    );
  }
  const written: string[] = [];
  const put = (name: string, data: Buffer) => {
    write(options.siteDir, name, data);
    written.push(name);
  };
  for (const file of files) put(`targets/${sha256(file.data)}.${basename(file.path)}`, file.data);
  const targetsVersion = before.targets + 1;
  const timestampVersion = before.timestamp + 1;
  const targets = serialize(
    await buildTargets(
      { version: targetsVersion, now: options.now, targets: targetList(files) },
      options.signer,
      options.trust
    )
  );
  put(`${String(targetsVersion)}.targets.json`, targets);
  const timestamp = serialize(
    await buildTimestamp(
      { version: timestampVersion, now: options.now, targetsVersion, targetsData: targets },
      options.signer,
      options.trust
    )
  );
  put("timestamp.json", timestamp);
  return { timestamp: timestampVersion, targets: targetsVersion, files: written };
}

export interface ResignResult {
  timestamp: number;
  targets?: number;
}

/**
 * The scheduled signing job: the timestamp every time, and the targets, with
 * the same target list, when they have less than `targetsMarginDays` (default
 * 30) left. A quiet month then never lets the catalog expire.
 */
export async function resign(options: {
  siteDir: string;
  now: Date;
  signer: Signer;
  trust: CatalogTrust;
  targetsMarginDays?: number;
}): Promise<ResignResult> {
  const before = await verifiedVersions(options.siteDir, options.trust);
  if (before.timestamp === 0) throw new Error("There is nothing published to re-sign");
  const targetsName = `${String(before.targets)}.targets.json`;
  const targetsFile = readSigned(options.siteDir, targetsName);
  const left = Date.parse(targetsFile.signed.expires as string) - options.now.getTime();
  const result: ResignResult = { timestamp: before.timestamp + 1 };
  let targetsVersion = before.targets;
  let targetsData: Buffer = readFileSync(join(options.siteDir, targetsName));
  if (left < (options.targetsMarginDays ?? 30) * DAY) {
    targetsVersion = before.targets + 1;
    targetsData = serialize(
      await buildTargets(
        {
          version: targetsVersion,
          now: options.now,
          targets: targetsFile.signed.targets as Record<string, unknown>
        },
        options.signer,
        options.trust
      )
    );
    write(options.siteDir, `${String(targetsVersion)}.targets.json`, targetsData);
    result.targets = targetsVersion;
  }
  write(
    options.siteDir,
    "timestamp.json",
    serialize(
      await buildTimestamp(
        { version: result.timestamp, now: options.now, targetsVersion, targetsData },
        options.signer,
        options.trust
      )
    )
  );
  return result;
}

/** Which commits of the catalog the owner approved, as GitHub records it (the catalog's publish job asks). */
export interface Approvals {
  /** The last commit judged by its author, as all were before approvals were read. */
  since: string;
  /** The commits after it that a pull request brought which the owner merged or approved. */
  commits: string[];
}

/**
 * Where each entry's rollout comes from: the commit that brought its current version, read from git.
 * That is the oldest commit of the newest run of commits that left what the entry installs
 * unchanged (installedPart: everything but presentation and bookkeeping). Its committer time is
 * `mergedAt`. `approvedBy` is "human" when that commit is in `approvals`, else "auto", whoever wrote
 * it. Commits up to `approvals.since`, and all without `approvals`, keep the rule they were published
 * under: "auto" when the author is the update bot, otherwise "human". A later commit that changes
 * only how the app is shown (a picture, the description) approves nothing, so it neither turns an
 * auto-merged version into a human one nor restarts its clock; one that changes what is installed is a new version with its own approval.
 * A pull request cannot choose either: nothing in its own JSON is used, and nothing a commit says
 * about itself (author, committer, message) approves it.
 */
export function stampRollout(options: {
  repoDir: string;
  entriesDir: string;
  bot: string;
  approvals?: Approvals;
  /** When the publish runs (now by default): what has reached every TV by then. */
  now?: Date;
}): Record<string, Rollout> {
  const now = (options.now ?? new Date()).getTime();
  const bot = options.bot.toLowerCase();
  const { approvals } = options;
  // Fails when `since` is not a commit here, rather than judge everything by one rule or the other.
  const judged = new Set(
    approvals
      ? execFileSync("git", ["-C", options.repoDir, "rev-list", `${approvals.since}..HEAD`], {
          encoding: "utf8"
        }).split("\n")
      : []
  );
  const approved = new Set(approvals?.commits);
  const stamps: Record<string, Rollout> = {};
  for (const name of readdirSync(join(options.repoDir, options.entriesDir)).sort()) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    const file = `${options.entriesDir}/${name}`;
    const out = execFileSync(
      "git",
      ["-C", options.repoDir, "log", "--format=%H%x1f%cI%x1f%an%x1f%ae", "--", file],
      { encoding: "utf8" }
    ).trim();
    // Newest first: each commit that touched the entry, what it left the entry installing, and
    // the rollout its own merge would give.
    const commits = (out ? out.split("\n") : []).map((line) => {
      const [hash, committed, author, email] = line.split("\x1f");
      const byBot = author.toLowerCase() === bot || email.toLowerCase().split("@")[0].endsWith(bot);
      const auto = judged.has(hash) ? !approved.has(hash) : byBot;
      const text = execFileSync("git", ["-C", options.repoDir, "show", `${hash}:${file}`], {
        encoding: "utf8"
      });
      let installs: string;
      try {
        installs = canonicalJson(installedPart(JSON.parse(text) as object));
      } catch {
        installs = text; // not an entry at all: a version of its own
      }
      return {
        hash,
        text,
        installs,
        rollout: {
          approvedBy: auto ? ("auto" as const) : ("human" as const),
          mergedAt: new Date(committed).toISOString().replace(/\.\d+Z$/, "Z")
        }
      };
    });
    if (!commits.length) throw new Error(`${name} has no commit to take its rollout from`);
    // Oldest first: a commit that installs what the one before it did keeps that one's rollout.
    for (let i = commits.length - 2; i >= 0; i -= 1) {
      if (commits[i].installs === commits[i + 1].installs)
        commits[i].rollout = commits[i + 1].rollout;
    }
    stamps[id] = { ...commits[0].rollout };
    const out72 = (c: (typeof commits)[number]): boolean =>
      c.rollout.approvedBy === "human" ||
      now - Date.parse(c.rollout.mergedAt) >= EVERYONE_HOURS * 3600 * 1000;
    const settled = commits.findIndex(out72);
    if (settled > 0) {
      // the version everyone has, shown as the entry shows its app today
      const earlier = JSON.parse(commits[settled].text) as Record<string, unknown>;
      const now = JSON.parse(commits[0].text) as Record<string, unknown>;
      const shown = (key: string): boolean => PRESENTATION_FIELDS.includes(key);
      const before = {
        ...Object.fromEntries(Object.entries(earlier).filter(([key]) => !shown(key))),
        ...Object.fromEntries(Object.entries(now).filter(([key]) => shown(key)))
      };
      stamps[id].settled = { entry: before, rollout: commits[settled].rollout };
    }
  }
  return stamps;
}
