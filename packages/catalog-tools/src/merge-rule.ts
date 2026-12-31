// SPDX-License-Identifier: GPL-3.0-only
// The auto-merge rule: when may an update of an approved app merge without a person?

// The rule only says whether a change may merge without a person. The merge
// itself is the trusted report job's, behind a repository switch and a check
// that the head commit is the scanned one.

import {
  canonicalJson,
  isNativePrivilege,
  isPublicPrivilege,
  VERSION_FACTS,
  VERSION_PINS,
  isRevoked,
  type CatalogEntry,
  type RevocationList
} from "@tizenshelf/core";
import { CLOCK_DAYS, homeNetworkOf, unshownHosts, type DynamicResult } from "./dynamic-run.js";
import { domainOf, isReservedName } from "./hosts.js";
import type { Origin } from "./origin.js";
import type { RebuildResult } from "./rebuild.js";
import type { ResolvedFacts } from "./resolve.js";
import type { FileFacts } from "./tv-files.js";
import { entryPrivileges, type Effect, type Finding, type ScanResult } from "./scan.js";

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
  /** What GitHub and npm say about the entry's source; null when they could not be asked. */
  resolved: ResolvedFacts | null;
  /** The workflow a native app comes from; without it nobody checked. */
  origin?: Origin;
  /** The same for the further files of a native app. */
  fileFacts?: FileFacts[];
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
  /** The hosts the owner accepted for every app (readAcceptedHosts); none when absent. */
  acceptedHosts?: string[];
  /** The commit the scan ran on (the pull request's head then); the merge step compares it with the head at merge time. */
  scannedSha?: string;
  /** The store's own release, signed by its release workflow (isSignedStoreRelease). */
  storeRelease?: boolean;
}

export interface MergeDecision {
  auto: boolean;
  reasons: string[];
  /** What changed but does not stop a merge, for the card. */
  notes: string[];
}

// A binary file has no code to quote, so its content is the finding: a changed or added one is new.
const BINARY_RULES: Finding["rule"][] = [
  "native-binary",
  "binary-data",
  "hidden-code",
  "unreadable-code"
];

// A minifier renames short names (`Bp`, `qf`) in every build. Where a rule's meaning is the
// literal it quotes (an address, a script tag, a socket, a server), such names in the code are
// noise and compare as one. Strings and addresses compare exactly. The rules about running code
// (eval and its kin) compare the exact quote: there the name is the data.
const LITERAL_RULES: Finding["rule"][] = [
  "loopback",
  "remote-script",
  "websocket",
  "server",
  "obfuscation"
];
const SHORT_NAME = /(?<![\w$])[A-Za-z_$][\w$]{0,2}(?![\w$])/g;
// Text that is never collapsed: a string (one that the excerpt cuts off runs to its end) and an
// address outside a string (an unquoted src). A template's ${...} is code again.
// A dotted run that is not a call (`ab.io`, `t.hostname`) may be a domain in a string that the
// excerpt cut open, so it stays too; `op.set(` is a call and its names collapse.
// The excerpt has no lexer context, so where a string starts is a guess; anything that
// could be an address is kept, at the cost of a few renamed names that wait.
const TEXT =
  /"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?|(?:[a-z][\w+.-]*:)?\/\/[^\s"'`<>()]*|(?<![\w$])[\w$-]+(?:\.[\w$-]+)+(?![\w$.(-])/gi;
const collapseNames = (code: string) => code.replace(SHORT_NAME, "_");
function collapseCode(excerpt: string): string {
  let out = "";
  let last = 0;
  for (const match of excerpt.matchAll(TEXT)) {
    out += collapseNames(excerpt.slice(last, match.index));
    out += match[0].startsWith("`")
      ? match[0].replace(/\$\{([^${}`]*)\}/g, (_, code: string) => `\${${collapseNames(code)}}`)
      : match[0];
    last = match.index + match[0].length;
  }
  return out + collapseNames(excerpt.slice(last));
}

/**
 * A finding is the code it quotes, wherever it is: the same quote in a renamed or rebuilt file
 * (a bundle's hashed chunk names change with every release) is the finding the approved version
 * already had. New code that a rule matches quotes new code, so it is new.
 */
export function findingKey(finding: Finding): string {
  if (BINARY_RULES.includes(finding.rule)) return `${finding.rule}|${finding.fileHash}`;
  const quote = LITERAL_RULES.includes(finding.rule)
    ? collapseCode(finding.excerpt)
    : finding.excerpt;
  return `${finding.rule}|${quote}`;
}

export function added(now: string[], before: string[]): string[] {
  return now.filter((value) => !before.includes(value));
}

export function removed(now: string[], before: string[]): string[] {
  return added(before, now);
}

/** Each earlier finding excuses one finding with its key: a quote copied to a second place is new. */
export function newFindings(scan: ScanResult, previousScan?: ScanResult): Finding[] {
  const known = new Map<string, number>();
  for (const finding of previousScan?.findings ?? []) {
    const key = findingKey(finding);
    known.set(key, (known.get(key) ?? 0) + 1);
  }
  return scan.findings.filter((finding) => {
    const key = findingKey(finding);
    const left = known.get(key) ?? 0;
    known.set(key, left - 1);
    return left <= 0;
  });
}

/** Text from outside, as a Markdown code span on one line: safe in a comment and in a reason. */
export function q(value: string | number): string {
  return (
    "`" +
    String(value)
      // Direction marks and the like: what is read must be what is there.
      .replace(/\p{Cf}+/gu, "")
      .replace(/[`\p{Cc}]+/gu, " ")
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

type NpmSource = Extract<CatalogEntry["source"], { type: "npm" }>;
type RepoSource = Exclude<CatalogEntry["source"], NpmSource>;

/** The entry's own facts against the approved entry, for two npm sources. */
function npmEntryChecks(a: NpmSource, b: NpmSource): IdentityCheck[] {
  return [
    { what: "npm package", before: a.package, after: b.package, ok: a.package === b.package },
    {
      what: "npm maintainers in the entry",
      before: sorted(a.maintainers),
      after: sorted(b.maintainers),
      ok: sorted(a.maintainers) === sorted(b.maintainers)
    }
  ];
}

/** The entry's own facts against the approved entry, for two GitHub sources of one type. */
function repoEntryChecks(a: RepoSource, b: RepoSource): IdentityCheck[] {
  const checks: IdentityCheck[] = [
    { what: "repository", before: a.repo, after: b.repo, ok: a.repo === b.repo },
    {
      what: "owner id in the entry",
      before: String(a.ownerId),
      after: String(b.ownerId),
      ok: a.ownerId === b.ownerId
    }
  ];
  if (a.type === "github-tag" && b.type === "github-tag" && a.tag === b.tag) {
    checks.push({
      what: "commit of the same tag",
      before: a.commit,
      after: b.commit,
      ok: a.commit === b.commit
    });
  }
  return checks;
}

/** What npm says now against the entry, and against the approved entry when it was npm too. */
function npmRegistryChecks(
  entry: CatalogEntry,
  a: CatalogEntry["source"],
  b: NpmSource,
  resolved: ResolvedFacts,
  integrity?: "ok" | "mismatch"
): IdentityCheck[] {
  const registry = sorted(resolved.maintainers ?? []);
  const checks: IdentityCheck[] = [
    {
      what: "npm tarball address on the registry",
      before: entry.artifact.url,
      after: resolved.tarballUrl ?? "none",
      ok: resolved.tarballUrl === entry.artifact.url
    },
    {
      what: "npm maintainers on the registry",
      before: sorted(b.maintainers),
      after: registry,
      ok: registry === sorted(b.maintainers)
    },
    {
      what: "npm integrity of the downloaded file",
      before: "ok",
      after: integrity ?? "not checked",
      ok: integrity === "ok"
    }
  ];
  if (a.type === "npm") {
    checks.push({
      what: "npm maintainers since the last version",
      before: sorted(a.maintainers),
      after: registry,
      ok: sorted(a.maintainers) === registry
    });
  }
  return checks;
}

/** What GitHub says now against the entry, and against the approved entry when it was GitHub too. */
function githubChecks(
  entry: CatalogEntry,
  a: CatalogEntry["source"],
  b: RepoSource,
  resolved: ResolvedFacts
): IdentityCheck[] {
  const owner = String(resolved.ownerId ?? "unknown");
  const checks: IdentityCheck[] = [
    {
      what: "owner id on GitHub",
      before: String(b.ownerId),
      after: owner,
      ok: resolved.ownerId === b.ownerId
    }
  ];
  if (a.type !== "npm") {
    checks.push({
      what: "owner id since the last version",
      before: String(a.ownerId),
      after: owner,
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
    return checks;
  }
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
  return checks;
}

/** The entry's source facts against the approved entry's: same package or repository and owner. */
function entryChecks(entry: CatalogEntry, previous: CatalogEntry): IdentityCheck[] {
  const a = previous.source;
  const b = entry.source;
  const checks: IdentityCheck[] = [
    { what: "app id", before: previous.id, after: entry.id, ok: previous.id === entry.id },
    { what: "source type", before: a.type, after: b.type, ok: a.type === b.type }
  ];
  if (a.type === "npm" && b.type === "npm") return checks.concat(npmEntryChecks(a, b));
  if (a.type !== "npm" && b.type !== "npm" && a.type === b.type) {
    return checks.concat(repoEntryChecks(a, b));
  }
  return checks;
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
  const checks = entryChecks(entry, previous);
  if (!resolved) return checks;
  const b = entry.source;
  if (b.type === "npm") {
    return checks.concat(npmRegistryChecks(entry, previous.source, b, resolved, integrity));
  }
  return checks.concat(githubChecks(entry, previous.source, b, resolved));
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
// A privilege by its last part (`filesystem.read`), as a person reads it; the report lists the full names.
const privilegeList = (values: string[]) =>
  list(values.map((name) => name.slice(name.lastIndexOf("/") + 1)));

/** A merge rule: the reasons the input may not merge alone, none when it passes. */
type Rule = (input: MergeInput) => string[];

/** A rule that only applies to an update of an app already in the catalog. */
function onUpdate(rule: (input: MergeInput, previous: CatalogEntry) => string[]): Rule {
  return (input) => (input.previous ? rule(input, input.previous) : []);
}

const reasonIf = (failed: boolean, reason: string): string[] => (failed ? [reason] : []);

function newApp(input: MergeInput): string[] {
  return reasonIf(!input.previous, "This is a new app, so a person has to review it first.");
}

function notTheBot(input: MergeInput): string[] {
  const bot = !!input.prAuthor && !!input.botLogin && input.prAuthor === input.botLogin;
  return reasonIf(!bot, "Only the update bot's pull requests can merge on their own.");
}

function unknownScannedCommit(input: MergeInput): string[] {
  const recorded = !!input.scannedSha && /^[0-9a-f]{40}$/.test(input.scannedSha);
  return reasonIf(!recorded, "The commit that was scanned is not recorded.");
}

const manifestPrivileges = ({ kind }: CatalogEntry) => kind === "wgt" || kind === "tpk";

function builtFromSource({ entry, origin }: MergeInput): string[] {
  if (entry.kind !== "tpk" || entry.source.type === "npm") return [];
  if (!origin) return ["Nobody checked which workflow this native app comes from."];
  if (origin.status === "unknown")
    return [`Not provably built from its source: ${q(origin.why)}. It cannot be listed.`];
  const { repo } = entry.source;
  return reasonIf(
    origin.repository.toLowerCase() !== repo.toLowerCase(),
    `It comes from a workflow of ${q(origin.repository)}, not of ${q(repo)}.`
  );
}

function nativeApp({ entry }: MergeInput): string[] {
  return reasonIf(
    entry.kind === "tpk",
    "It is a native app: it was not run here, and a person decides on every version."
  );
}

function dynamicRun({ dynamic, entry }: MergeInput): string[] {
  if (entry.kind === "tpk") return [];
  if (!dynamic) return ["The dynamic run did not happen, so what the package does is unknown."];
  if (dynamic.entryId !== entry.id || dynamic.artifactSha256 !== entry.artifact.sha256) {
    return ["The dynamic result is about another entry or file than this one."];
  }
  const everyClock =
    dynamic.perClock.map((clock) => clock.offsetDays).join() === CLOCK_DAYS.join() &&
    dynamic.perClock.every((clock) => clock.loaded);
  if (!everyClock) return ["The dynamic run did not load the app at every clock setting."];
  if (dynamic.clean) return [];
  const found = dynamic.findings.map((item) => `${item.kind} at +${String(item.offsetDays)} days`);
  return [`The dynamic run found: ${list([...new Set(found)])}.`];
}

/** Hosts of a domain the list already has: the same owner's (domainOf). */
function sameOwner(hosts: string[], known: string[]): string[] {
  const domains = new Set(known.filter((host) => host !== "*").map(domainOf));
  return hosts.filter((host) => domains.has(domainOf(host)));
}

// People are shown the hosts the entry lists as observed: the run may reach only their domains.
function unlistedHosts({ dynamic, entry }: MergeInput): string[] {
  const unshown = dynamic ? unshownHosts(dynamic, entry) : [];
  const other = added(unshown, sameOwner(unshown, entry.observedHosts ?? []));
  return reasonIf(
    other.length > 0,
    `The dynamic run reached hosts whose domains observedHosts does not list: ${list(other)}.`
  );
}

// The home network (a NAS, a router, a PC) is a reach of its own. An app that needs a server or a
// PC of the person's own says so on its page (requires); an update that starts reaching the home
// network without that waits for a person. A new app always waits; its card shows the reach.
const HOME_REQUIREMENTS = ["own-server", "gaming-pc"];
function homeReached({ scan, dynamic }: MergeInput): string[] {
  const reached = [...new Set([...scan.homeNetwork, ...(dynamic ? homeNetworkOf(dynamic) : [])])];
  return reached
    .slice(0, 5)
    .concat(reached.length > 5 ? [`${String(reached.length - 5)} more`] : []);
}
const saysHomeNetwork = (entry: CatalogEntry) =>
  (entry.requires ?? []).some((need) => HOME_REQUIREMENTS.includes(need));

/** The effects this version has: the scan's, and the home network when the dynamic run reached it. */
export function effectsFound({ scan, dynamic }: Pick<MergeInput, "scan" | "dynamic">): Effect[] {
  const found = new Set(scan.effects);
  // The TV's wildcard address names no device.
  if (dynamic && homeNetworkOf(dynamic).some((host) => host !== "0.0.0.0"))
    found.add("home-network");
  return [...found].sort();
}

// The store shows `effects` to people, so the entry says exactly what the scan found.
function effectsAsFound(input: MergeInput): string[] {
  const listed = [...(input.entry.effects ?? [])].sort();
  // A scan sees little of what a native app does: a person may list more than it found.
  const more = input.entry.kind === "tpk" ? listed : [];
  const found = [...new Set([...effectsFound(input), ...more])]
    .filter((effect) => effect !== "machine-code" || input.scan.effects.includes(effect))
    .sort();
  return reasonIf(
    found.join() !== listed.join(),
    `The entry's effects (${list(listed) || "none"}) are not what the scan found: set "effects" to ${JSON.stringify(found)}.`
  );
}

// A new effect is a new thing the app does to the TV: the owner sees it before it reaches anyone.
function newEffects(input: MergeInput, previous: CatalogEntry): string[] {
  const fresh = added(effectsFound(input), previous.effects ?? []);
  return reasonIf(fresh.length > 0, `It has new effects on the TV: ${list(fresh)}.`);
}

function startsHomeNetwork(input: MergeInput, previous: CatalogEntry): string[] {
  const reached = homeReached(input);
  const before = (input.previousScan?.homeNetwork ?? []).length > 0 || saysHomeNetwork(previous);
  return reasonIf(
    reached.length > 0 && !before && !saysHomeNetwork(input.entry),
    `It starts reaching the home network (${list(reached)}), and its page does not say it needs a server or a PC there (requires).`
  );
}

// A YARA hit is a rule on a file's content (rule, file, hash): the same rule on the same bytes under
// a new name is the hit the approved version had.
const yaraKey = (hit: string) => {
  const [rule, , hash] = hit.split("\t");
  return `${rule}\t${hash}`;
};
function yaraMatches({ yara }: MergeInput): string[] {
  if (!yara) return ["YARA could not scan the package."];
  const known = new Set(yara.previousHits.map(yaraKey));
  const fresh = yara.hits.filter((hit) => !known.has(yaraKey(hit)));
  const rules = [...new Set(fresh.map((hit) => hit.split("\t")[0]))];
  return reasonIf(
    fresh.length > 0,
    `YARA matched ${String(fresh.length)} new file(s): rules ${list(rules)}.`
  );
}

function rebuildFromSource({ entry, rebuild }: MergeInput): string[] {
  const rebuilt = rebuild?.status === "equal";
  if (entry.badge === "verified") {
    return [
      ...reasonIf(!rebuilt, "The verified badge needs the rebuild from source to match."),
      ...reasonIf(
        !rebuild?.authorConfirmed,
        "The verified badge needs the author's confirmation file in the source."
      )
    ];
  }
  return reasonIf(
    !!entry.build && !rebuilt,
    "The rebuild from source does not match the published file."
  );
}

function unresolvedSource(input: MergeInput): string[] {
  return reasonIf(
    !input.resolved,
    "GitHub or npm could not be asked about this source, so its facts are unconfirmed."
  );
}

function otherFiles({ fileFacts = [] }: MergeInput): string[] {
  return fileFacts.flatMap(({ entry, resolved }) =>
    reasonIf(
      resolved?.assetUrl !== entry.artifact.url || resolved.assetSha256 !== entry.artifact.sha256,
      `GitHub does not confirm the address and the digest of the file for Tizen ${entry.minTizen}.`
    )
  );
}

function urgent({ entry }: MergeInput): string[] {
  return reasonIf(!!entry.urgent, "Only a person may call a version urgent.");
}

function revokedByList({ entry, revocations }: MergeInput): string[] {
  if (!revocations) return ["The list of revoked versions was not checked."];
  const pinned = pinnedVersion(entry);
  return reasonIf(
    isRevoked(entry, pinned, revocations),
    `It pins ${q(pinned)}, a version revocations.json revokes.`
  );
}

function revokedByEntry({ entry }: MergeInput): string[] {
  const pinned = pinnedVersion(entry);
  return reasonIf(
    !!entry.revoked?.versions.includes(pinned),
    `It pins ${q(pinned)}, a version the entry itself revokes.`
  );
}

// An app's privileges are its manifest's (declaredPrivileges), and newPrivileges judges what grew:
// an entry that lists exactly the app's own has not changed a field a person set.
function changedEntryFields({ entry, scan }: MergeInput, previous: CatalogEntry): string[] {
  const own =
    manifestPrivileges(entry) &&
    [...entry.privileges].sort().join() === entryPrivileges(entry.id, scan.privileges).join();
  const fields = changedFields(entry, previous).filter((field) => !(own && field === "privileges"));
  return reasonIf(
    fields.length > 0,
    `These entry fields changed (only the version pins may): ${list(fields)}.`
  );
}

function revocationsShrank({ entry }: MergeInput, previous: CatalogEntry): string[] {
  const now = entry.revoked?.versions ?? [];
  const lost = (previous.revoked?.versions ?? []).some((version) => !now.includes(version));
  return reasonIf(lost, "The list of revoked versions lost a version; it may only grow.");
}

function pinsRevokedBefore({ entry }: MergeInput, previous: CatalogEntry): string[] {
  const pinned = pinnedVersion(entry);
  return reasonIf(
    !!previous.revoked?.versions.includes(pinned),
    `It pins ${q(pinned)}, a version that was revoked.`
  );
}

// A partner privilege is never granted, so an update that keeps asking for one needs a person too.
// The store's own one is a note (notesOf), and once a reason of newPrivileges.
function partnerPrivileges({ entry, scan }: MergeInput): string[] {
  const given = entry.kind === "tpk" ? isNativePrivilege : isPublicPrivilege;
  const partner = entryPrivileges(entry.id, scan.privileges).filter((name) => !given(name));
  return reasonIf(
    partner.length > 0,
    `It asks for privileges above the public level: ${privilegeList(partner)}.`
  );
}

function newPrivileges({ scan, previousScan }: MergeInput, previous: CatalogEntry): string[] {
  const privileges = added(scan.privileges, previousScan?.privileges ?? previous.privileges);
  return reasonIf(
    privileges.length > 0,
    `It asks for ${String(privileges.length)} new privilege(s): ${privilegeList(privileges)}.`
  );
}

// The hosts the approved version named, declared and was seen to reach.
function knownHosts({ previousScan }: MergeInput, previous: CatalogEntry): string[] {
  return [...(previousScan?.hosts ?? []), ...previous.hosts, ...(previous.observedHosts ?? [])];
}

/** The hosts the approved version did not have, by who is behind them. */
function sortHosts(input: MergeInput, previous: CatalogEntry) {
  const known = knownHosts(input, previous);
  const fresh = added(input.scan.hosts, known);
  const same = sameOwner(fresh, known);
  const other = added(fresh, same);
  const reserved = other.filter(isReservedName);
  const accepted = other.filter((host) => input.acceptedHosts?.includes(host));
  return { same, reserved, accepted, unknown: added(other, [...reserved, ...accepted]) };
}

// A new host of a domain the app already used belongs to the same owner, a name that cannot exist
// to nobody, and an accepted host to someone the owner knows: notes. A new domain is someone new
// the app talks to.
function newHosts(input: MergeInput, previous: CatalogEntry): string[] {
  const { unknown } = sortHosts(input, previous);
  return reasonIf(unknown.length > 0, `It talks to new domains: ${list(unknown)}.`);
}

// A rule that fired in the approved version was seen by a person there: a rebuilt bundle quotes
// its code anew every release, so a new finding of that rule is a note. A rule that never fired
// in the app is something it did not do before, and waits.
function newFindingsBy(input: MergeInput, ruleFiredBefore: boolean): string[] {
  const before = new Set((input.previousScan?.findings ?? []).map((finding) => finding.rule));
  const findings = newFindings(input.scan, input.previousScan).filter(
    (finding) => before.has(finding.rule) === ruleFiredBefore
  );
  const rules = [...new Set(findings.map((finding) => finding.rule))];
  const which = ruleFiredBefore
    ? "rules the approved version had too"
    : "rules the approved version did not have";
  return reasonIf(
    findings.length > 0,
    `The scan found ${String(findings.length)} new finding(s): ${list(rules)}, of ${which}.`
  );
}

const newScanFindings = (input: MergeInput) => newFindingsBy(input, false);

function changedManifest({ scan, previousScan }: MergeInput): string[] {
  const manifest = scan.manifest ?? {};
  const earlier = previousScan?.manifest ?? {};
  const moved = [...new Set([...Object.keys(manifest), ...Object.keys(earlier)])]
    .filter((key) => manifest[key] !== earlier[key])
    .sort();
  return reasonIf(moved.length > 0, `The module's package.json changed: ${list(moved)}.`);
}

function otherPeople(input: MergeInput, previous: CatalogEntry): string[] {
  return identityChecks(input.entry, previous, input.resolved, input.integrity)
    .filter((check) => !check.ok)
    .map((check) => `The ${check.what} is ${q(check.after)}, not ${q(check.before)}.`);
}

// The declared privileges of a widget and of a native app are what its own manifest asks for.
function declaredPrivileges({ entry, scan }: MergeInput): string[] {
  const declared = [...entry.privileges].sort();
  const asked = entryPrivileges(entry.id, scan.privileges);
  return reasonIf(
    manifestPrivileges(entry) && asked.join(",") !== declared.join(","),
    `The entry's privileges are not what the ${entry.kind === "wgt" ? "widget" : "app"} asks for (missing: ${privilegeList(removed(declared, asked)) || "none"}; extra: ${privilegeList(added(declared, asked)) || "none"}).`
  );
}

function clamav({ external }: MergeInput): string[] {
  if (external.clamav === "clean") return [];
  return [
    external.clamav === "infected"
      ? "ClamAV reports an infection."
      : "ClamAV could not scan the package; its log is in the scan run's scan-out artifact."
  ];
}

function osv({ external }: MergeInput): string[] {
  if (external.osv === "clean") return [];
  return [
    external.osv === "vulnerable"
      ? "OSV reports a known vulnerability in its dependencies."
      : "OSV could not check the dependencies."
  ];
}

const newHostsRule = onUpdate(newHosts);
const newFindingsRule = onUpdate(newScanFindings);

// The store talks to sdbd and the TV's shared folder by design, and YARA has rules for both. For
// its own release, signed by its release workflow, what the scan says of its code is shown and
// does not wait; new privileges and every check of its source still do.
const STORE_NOTES: Rule[] = [yaraMatches, newHostsRule, newFindingsRule];

/** The rules in the order their reasons are listed. */
const RULES: Rule[] = [
  builtFromSource,
  newApp,
  notTheBot,
  unknownScannedCommit,
  nativeApp,
  dynamicRun,
  unlistedHosts,
  yaraMatches,
  rebuildFromSource,
  unresolvedSource,
  otherFiles,
  urgent,
  revokedByList,
  revokedByEntry,
  onUpdate(changedEntryFields),
  onUpdate(revocationsShrank),
  onUpdate(pinsRevokedBefore),
  onUpdate(partnerPrivileges),
  onUpdate(newPrivileges),
  newHostsRule,
  onUpdate(startsHomeNetwork),
  effectsAsFound,
  onUpdate(newEffects),
  newFindingsRule,
  onUpdate(changedManifest),
  onUpdate(otherPeople),
  declaredPrivileges,
  clamav,
  osv
];

/**
 * Whether an update of a listed app may merge alone, and why not. It may when:
 * the app is listed (the owner approved it when it was added, whatever its
 * badge), the pull request is the update bot's, GitHub and
 * npm confirm the source facts the entry states, every field but the version
 * pins is unchanged, nothing it asks for or talks to grew, no scan finding is
 * of a rule the approved version did not have, no scanner objects, and the
 * entry's revocations only grew. Each
 * failed condition adds one reason, in plain English.
 */
export function decideMerge(input: MergeInput): MergeDecision {
  const noted = input.storeRelease ? STORE_NOTES : [];
  const reasons = RULES.filter((rule) => !noted.includes(rule)).flatMap((rule) => rule(input));
  const notes = [...notesOf(input), ...noted.flatMap((rule) => rule(input))];
  return { auto: reasons.length === 0, reasons, notes };
}

/** New hosts that do not stop a merge: nobody new is behind them, or only a link names them. */
function notesOf(input: MergeInput): string[] {
  const { scan, previousScan, previous, dynamic, entry } = input;
  const notes: string[] = [];
  const granted = removed(entryPrivileges(entry.id, scan.privileges), scan.privileges);
  if (granted.length) {
    notes.push(
      `It has the partner-level privilege ${privilegeList(granted)}, which only the store may have: with it, the store asks the TV which certificate signed an app.`
    );
  }
  if (previous) {
    const known = knownHosts(input, previous);
    const { same, reserved, accepted } = sortHosts(input, previous);
    if (same.length) notes.push(`New hosts of domains it already used: ${list(same)}.`);
    if (reserved.length) notes.push(`Names that do not exist: ${list(reserved)}.`);
    if (accepted.length) notes.push(`Hosts accepted for every app: ${list(accepted)}.`);
    const links = added(scan.linkHosts, [...known, ...(previousScan?.linkHosts ?? [])]);
    if (links.length) notes.push(`New hosts named only in links or documents: ${list(links)}.`);
    notes.push(...newFindingsBy(input, true));
  }
  if (!previous && homeReached(input).length) {
    notes.push(`It reaches the home network: ${list(homeReached(input))}.`);
  }
  const unshown = dynamic ? unshownHosts(dynamic, entry) : [];
  const seen = sameOwner(unshown, entry.observedHosts ?? []);
  if (seen.length)
    notes.push(`The dynamic run reached new hosts of listed domains: ${list(seen)}.`);
  return notes;
}
