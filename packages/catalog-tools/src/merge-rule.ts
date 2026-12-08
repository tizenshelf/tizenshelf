// SPDX-License-Identifier: GPL-3.0-only
// The auto-merge rule: when may an update of an approved app merge without a person?

// The rule only says whether a change may merge without a person. The merge
// itself is the trusted report job's, behind a repository switch and a check
// that the head commit is the scanned one.

import {
  canonicalJson,
  isPublicPrivilege,
  VERSION_FACTS,
  VERSION_PINS,
  isRevoked,
  type CatalogEntry,
  type RevocationList
} from "@tizenshelf/core";
import { CLOCK_DAYS, unshownHosts, type DynamicResult } from "./dynamic-run.js";
import type { RebuildResult } from "./rebuild.js";
import type { ResolvedFacts } from "./resolve.js";
import type { Finding, ScanResult } from "./scan.js";

export interface ExternalResults {
  clamav: "clean" | "infected" | "error";
  osv: "clean" | "vulnerable" | "error";
}

/** What YARA said about the new package, and about the approved one it replaces. */
export interface YaraResult {
  /** One line per match: rule name, file, first 16 hex digits of the file's hash. */
  hits: string[];
  previousHits: string[];
}

export interface MergeInput {
  entry: CatalogEntry;
  previous?: CatalogEntry;
  scan: ScanResult;
  previousScan?: ScanResult;
  external: ExternalResults;
  /** Whether a person approved this app: a reviewed or verified badge on the earlier entry. */
  humanApprovedBefore: boolean;
  /** What GitHub and npm say about the entry's source; null when they could not be asked. */
  resolved: ResolvedFacts | null;
  /** For an npm package: whether the downloaded file matches the registry's integrity string. */
  integrity?: "ok" | "mismatch";
  /** Who opened the pull request, and the update bot's login; only the bot's pull requests can merge alone. */
  prAuthor?: string;
  botLogin?: string;
  /** The dynamic run's result; absent when it did not happen. */
  dynamic?: DynamicResult | null;
  /** YARA's matches; absent when YARA did not run. */
  yara?: YaraResult | null;
  /** The rebuild from source; absent or "none" for an entry without a recipe. */
  rebuild?: RebuildResult | null;
  /** The catalog's signed revocations.json; absent when it was not read. A version on it never merges. */
  revocations?: RevocationList | null;
  /** The commit the scan ran on (the pull request's head then); the merge step compares it with the head at merge time. */
  scannedSha?: string;
}

export interface MergeDecision {
  auto: boolean;
  reasons: string[];
}

export function findingKey(finding: Finding): string {
  return `${finding.rule}|${finding.file}|${finding.fileHash}|${finding.excerpt}`;
}

export function added(now: string[], before: string[]): string[] {
  return now.filter((value) => !before.includes(value));
}

export function removed(now: string[], before: string[]): string[] {
  return added(before, now);
}

export function newFindings(scan: ScanResult, previousScan?: ScanResult): Finding[] {
  const known = new Set((previousScan?.findings ?? []).map(findingKey));
  return scan.findings.filter((finding) => !known.has(findingKey(finding)));
}

/** Text from outside, as a Markdown code span on one line: safe in a comment and in a reason. */
export function q(value: string | number): string {
  return (
    "`" +
    String(value)
      .replace(/[`\r\n]+/g, " ")
      .slice(0, 120) +
    "`"
  );
}

export interface IdentityCheck {
  what: string;
  before: string;
  after: string;
  ok: boolean;
}

const sorted = (values: string[]) => [...values].sort().join(", ");

function pinnedVersion(entry: CatalogEntry): string {
  return entry.source.type === "npm" ? entry.source.version : entry.source.tag;
}

/**
 * The facts that say the update comes from the same people as the approved
 * version: the entry against the previous entry, and against what GitHub and
 * npm say right now (`resolved`), so a copied field cannot hide a transfer, a
 * takeover, a moved tag or a replaced file.
 */
export function identityChecks(
  entry: CatalogEntry,
  previous: CatalogEntry,
  resolved: ResolvedFacts | null,
  integrity?: "ok" | "mismatch"
): IdentityCheck[] {
  const a = previous.source;
  const b = entry.source;
  const checks: IdentityCheck[] = [
    { what: "app id", before: previous.id, after: entry.id, ok: previous.id === entry.id },
    { what: "source type", before: a.type, after: b.type, ok: a.type === b.type }
  ];
  const same = a.type === b.type;
  if (a.type === "npm" && b.type === "npm") {
    checks.push(
      { what: "npm package", before: a.package, after: b.package, ok: a.package === b.package },
      {
        what: "npm maintainers in the entry",
        before: sorted(a.maintainers),
        after: sorted(b.maintainers),
        ok: sorted(a.maintainers) === sorted(b.maintainers)
      }
    );
  } else if (a.type !== "npm" && b.type !== "npm" && same) {
    checks.push(
      { what: "repository", before: a.repo, after: b.repo, ok: a.repo === b.repo },
      {
        what: "owner id in the entry",
        before: String(a.ownerId),
        after: String(b.ownerId),
        ok: a.ownerId === b.ownerId
      }
    );
    if (a.type === "github-tag" && b.type === "github-tag" && a.tag === b.tag) {
      checks.push({
        what: "commit of the same tag",
        before: a.commit,
        after: b.commit,
        ok: a.commit === b.commit
      });
    }
  }
  if (resolved) {
    if (b.type === "npm") {
      checks.push(
        {
          what: "npm tarball address on the registry",
          before: entry.artifact.url,
          after: resolved.tarballUrl ?? "none",
          ok: resolved.tarballUrl === entry.artifact.url
        },
        {
          what: "npm maintainers on the registry",
          before: sorted(b.maintainers),
          after: sorted(resolved.maintainers ?? []),
          ok: sorted(resolved.maintainers ?? []) === sorted(b.maintainers)
        },
        {
          what: "npm integrity of the downloaded file",
          before: "ok",
          after: integrity ?? "not checked",
          ok: integrity === "ok"
        }
      );
      if (a.type === "npm") {
        checks.push({
          what: "npm maintainers since the last version",
          before: sorted(a.maintainers),
          after: sorted(resolved.maintainers ?? []),
          ok: sorted(a.maintainers) === sorted(resolved.maintainers ?? [])
        });
      }
    } else {
      checks.push({
        what: "owner id on GitHub",
        before: String(b.ownerId),
        after: String(resolved.ownerId ?? "unknown"),
        ok: resolved.ownerId === b.ownerId
      });
      if (a.type !== "npm") {
        checks.push({
          what: "owner id since the last version",
          before: String(a.ownerId),
          after: String(resolved.ownerId ?? "unknown"),
          ok: resolved.ownerId === a.ownerId
        });
      }
      if (b.type === "github-tag") {
        checks.push({
          what: "commit the tag points at now",
          before: b.commit,
          after: resolved.commit ?? "unknown",
          ok: resolved.commit === b.commit
        });
      } else {
        checks.push(
          {
            what: "release file address on GitHub",
            before: entry.artifact.url,
            after: resolved.assetUrl ?? "none",
            ok: resolved.assetUrl === entry.artifact.url
          },
          {
            what: "release file digest on GitHub",
            before: entry.artifact.sha256,
            after: resolved.assetSha256 ?? "none listed",
            ok: resolved.assetSha256 === entry.artifact.sha256
          }
        );
      }
    }
  }
  return checks;
}

// Every field but the version pins and the version's own facts must be what the approved entry had.
function pinFreeView(entry: CatalogEntry): Record<string, unknown> {
  const source = Object.fromEntries(
    Object.entries(entry.source).filter(([key]) => !VERSION_PINS.includes(key))
  );
  const rest = Object.fromEntries(
    Object.entries(entry).filter(
      ([key]) => !["artifact", "revoked", "source"].includes(key) && !VERSION_FACTS.includes(key)
    )
  );
  return { ...rest, source };
}

function changedFields(entry: CatalogEntry, previous: CatalogEntry): string[] {
  const now = pinFreeView(entry);
  const before = pinFreeView(previous);
  const changed: string[] = [];
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
    if (canonicalJson(now[key] ?? null) !== canonicalJson(before[key] ?? null)) changed.push(key);
  }
  return changed.sort();
}

const list = (values: string[]) => values.map(q).join(", ");

/**
 * Whether an update of a listed app may merge alone, and why not. It may when:
 * a person approved the app, the pull request is the update bot's, GitHub and
 * npm confirm the source facts the entry states, every field but the version
 * pins is unchanged, nothing it asks for or talks to grew and no scan finding
 * is new, no scanner objects, and the entry's revocations only grew. Each
 * failed condition adds one reason, in plain English.
 */
export function decideMerge(input: MergeInput): MergeDecision {
  const { entry, previous, scan, previousScan, external } = input;
  const reasons: string[] = [];
  if (!previous) reasons.push("This is a new app, so a person has to review it first.");
  if (!input.humanApprovedBefore) reasons.push("No person has approved this app before.");
  if (!input.prAuthor || !input.botLogin || input.prAuthor !== input.botLogin) {
    reasons.push("Only the update bot's pull requests can merge on their own.");
  }
  if (!input.scannedSha || !/^[0-9a-f]{40}$/.test(input.scannedSha)) {
    reasons.push("The commit that was scanned is not recorded.");
  }
  if (!input.dynamic) {
    reasons.push("The dynamic run did not happen, so what the package does is unknown.");
  } else if (
    input.dynamic.entryId !== entry.id ||
    input.dynamic.artifactSha256 !== entry.artifact.sha256
  ) {
    reasons.push("The dynamic result is about another entry or file than this one.");
  } else if (
    input.dynamic.perClock.map((clock) => clock.offsetDays).join() !== CLOCK_DAYS.join() ||
    !input.dynamic.perClock.every((clock) => clock.loaded)
  ) {
    reasons.push("The dynamic run did not load the app at every clock setting.");
  } else if (!input.dynamic.clean) {
    const found = input.dynamic.findings.map(
      (item) => `${item.kind} at +${String(item.offsetDays)} days`
    );
    reasons.push(`The dynamic run found: ${list([...new Set(found)])}.`);
  }
  if (input.dynamic) {
    // People are shown the hosts the entry lists as observed: the run may not reach beyond them.
    const unshown = unshownHosts(input.dynamic, entry);
    if (unshown.length)
      reasons.push(`The dynamic run reached hosts observedHosts does not list: ${list(unshown)}.`);
  }
  if (!input.yara) {
    reasons.push("YARA could not scan the package.");
  } else {
    const known = new Set(input.yara.previousHits);
    const fresh = input.yara.hits.filter((hit) => !known.has(hit));
    if (fresh.length) {
      const rules = [...new Set(fresh.map((hit) => hit.split("\t")[0]))];
      reasons.push(`YARA matched ${String(fresh.length)} new file(s): rules ${list(rules)}.`);
    }
  }
  const rebuilt = input.rebuild?.status === "equal";
  if (entry.badge === "verified") {
    if (!rebuilt) reasons.push("The verified badge needs the rebuild from source to match.");
    if (!input.rebuild?.authorConfirmed) {
      reasons.push("The verified badge needs the author's confirmation file in the source.");
    }
  } else if (entry.build && !rebuilt) {
    reasons.push("The rebuild from source does not match the published file.");
  }
  if (!input.resolved) {
    reasons.push(
      "GitHub or npm could not be asked about this source, so its facts are unconfirmed."
    );
  }
  if (entry.urgent) reasons.push("Only a person may call a version urgent.");
  const pinned = pinnedVersion(entry);
  if (!input.revocations) {
    reasons.push("The list of revoked versions was not checked.");
  } else if (isRevoked(entry, pinned, input.revocations)) {
    reasons.push(`It pins ${q(pinned)}, a version revocations.json revokes.`);
  }
  if (entry.revoked?.versions.includes(pinned)) {
    reasons.push(`It pins ${q(pinned)}, a version the entry itself revokes.`);
  }
  if (previous) {
    const fields = changedFields(entry, previous);
    if (fields.length)
      reasons.push(`These entry fields changed (only the version pins may): ${list(fields)}.`);
    const before = previous.revoked?.versions ?? [];
    const now = entry.revoked?.versions ?? [];
    if (before.some((version) => !now.includes(version))) {
      reasons.push("The list of revoked versions lost a version; it may only grow.");
    }
    if (previous.revoked?.versions.includes(pinned)) {
      reasons.push(`It pins ${q(pinned)}, a version that was revoked.`);
    }
    // A partner privilege is never granted, so an update that keeps asking for one needs a person too.
    const partner = scan.privileges.filter((name) => !isPublicPrivilege(name));
    if (partner.length)
      reasons.push(`It asks for privileges above the public level: ${list(partner)}.`);
    const privileges = added(scan.privileges, previousScan?.privileges ?? previous.privileges);
    if (privileges.length) reasons.push(`It asks for new privileges: ${list(privileges)}.`);
    const hosts = added(scan.hosts, previousScan?.hosts ?? previous.hosts);
    if (hosts.length) reasons.push(`It talks to new hosts: ${list(hosts)}.`);
    const findings = newFindings(scan, previousScan);
    if (findings.length) {
      const rules = [...new Set(findings.map((finding) => finding.rule))];
      reasons.push(`The scan found ${String(findings.length)} new finding(s): ${list(rules)}.`);
    }
    const manifest = scan.manifest ?? {};
    const earlier = previousScan?.manifest ?? {};
    const moved = [...new Set([...Object.keys(manifest), ...Object.keys(earlier)])]
      .filter((key) => manifest[key] !== earlier[key])
      .sort();
    if (moved.length) reasons.push(`The module's package.json changed: ${list(moved)}.`);
    for (const check of identityChecks(entry, previous, input.resolved, input.integrity)) {
      if (!check.ok)
        reasons.push(`The ${check.what} is ${q(check.after)}, not ${q(check.before)}.`);
    }
  }
  // A widget's declared privileges are what its own config.xml asks for.
  if (
    entry.kind === "wgt" &&
    scan.privileges.join(",") !== [...entry.privileges].sort().join(",")
  ) {
    reasons.push(
      `The entry's privileges ${list([...entry.privileges].sort())} are not the widget's own ${list(scan.privileges)}.`
    );
  }
  if (external.clamav !== "clean") {
    reasons.push(
      external.clamav === "infected"
        ? "ClamAV reports an infection."
        : "ClamAV could not scan the package."
    );
  }
  if (external.osv !== "clean") {
    reasons.push(
      external.osv === "vulnerable"
        ? "OSV reports a known vulnerability in its dependencies."
        : "OSV could not check the dependencies."
    );
  }
  return { auto: reasons.length === 0, reasons };
}
