// SPDX-License-Identifier: GPL-3.0-only
// The pull request comment: what the scan and the rule found, in a fixed order.

import type { CatalogEntry, Source } from "@tizenshelf/core";
import {
  added,
  effectsFound,
  identityChecks,
  newFindings,
  q,
  removed,
  type ExternalResults,
  type MergeDecision,
  type YaraResult
} from "./merge-rule.js";
import { observedHostsOf, type DynamicResult } from "./dynamic-run.js";
import type { Origin } from "./origin.js";
import type { RebuildResult } from "./rebuild.js";
import type { ResolvedFacts } from "./resolve.js";
import type { Finding, Rule, ScanResult } from "./scan.js";

export interface ReportInput {
  entry: CatalogEntry;
  previous?: CatalogEntry;
  scan: ScanResult;
  previousScan?: ScanResult;
  external: ExternalResults;
  decision: MergeDecision;
  resolved: ResolvedFacts | null;
  origin?: Origin;
  integrity?: "ok" | "mismatch";
  dynamic?: DynamicResult | null;
  yara?: YaraResult | null;
  rebuild?: RebuildResult | null;
}

const MAX_FINDINGS = 50;
// The top of the comment: the app, the decision and this many reasons; the rest is under Details.
const TOP_REASONS = 3;
// Quoted code lines per finding rule; the count says how many there are.
const EXAMPLES_PER_RULE = 3;

function items(values: string[]): string {
  return values.length ? values.map(q).join(", ") : "none";
}

function changes(now: string[], before: string[]): string[] {
  return [`- Added: ${items(added(now, before))}`, `- Removed: ${items(removed(now, before))}`];
}

function checkLines(input: ReportInput): string[] {
  const lines: string[] = [];
  const { yara, dynamic, rebuild } = input;
  if (!yara) lines.push("- YARA: did not run");
  else {
    const fresh = yara.hits.filter((hit) => !yara.previousHits.includes(hit));
    lines.push(
      `- YARA: ${yara.hits.length ? `${String(yara.hits.length)} match(es), ${String(fresh.length)} new` : "clean"}`
    );
  }
  if (input.entry.kind === "tpk") lines.push("- Dynamic run: not possible for a native app");
  else if (!dynamic) lines.push("- Dynamic run: did not happen");
  else {
    lines.push(`- Dynamic run: ${dynamic.clean ? "clean" : "**findings**"}`);
    for (const clock of dynamic.perClock) {
      lines.push(
        `  - +${String(clock.offsetDays)} days: ${String(clock.hosts.length)} host(s) ${items(clock.hosts)}, ${String(clock.cpuMs)} ms CPU`
      );
    }
    // Copied by a person into the entry: what the store shows as the hosts it was seen reaching.
    const observed = observedHostsOf(dynamic, input.entry).map((host) => q(JSON.stringify(host)));
    lines.push(`  - observedHosts: [${observed.join(", ")}]`);
    for (const finding of dynamic.findings.slice(0, MAX_FINDINGS)) {
      lines.push(
        `  - ${q(finding.kind)} at +${String(finding.offsetDays)} days: ${q(finding.detail)}`
      );
    }
  }
  if (rebuild && rebuild.status !== "none") {
    lines.push(`- Rebuild from source: ${rebuild.status}`);
    for (const difference of rebuild.differences.slice(0, MAX_FINDINGS)) {
      lines.push(`  - ${q(difference)}`);
    }
    lines.push(
      `- Author confirmation in the source: ${rebuild.authorConfirmed ? "found" : "missing"}`
    );
  }
  return lines;
}

// Only plain https addresses go into a link or an image: no quote, bracket, space or parenthesis.
const SAFE_URL = /^https:\/\/[A-Za-z0-9._~:/?#@!$&+,;=%-]+$/;

function link(text: string, url: string | undefined): string[] {
  return url && SAFE_URL.test(url) ? [`[${text}](${url})`] : [];
}

function versionOf(source: Source): string {
  return source.type === "npm" ? source.version : source.tag;
}

/** Where to read the new version, and what changed upstream since the earlier one. */
function sourceLinks(entry: CatalogEntry, previous?: CatalogEntry): string[] {
  const now = entry.source;
  if (now.type === "npm") {
    return link("npm", `https://www.npmjs.com/package/${now.package}/v/${now.version}`);
  }
  const at = now.type === "github-tag" ? now.commit : now.tag;
  const out =
    now.type === "github-tag"
      ? link("commit", `https://github.com/${now.repo}/commit/${now.commit}`)
      : link("release", `https://github.com/${now.repo}/releases/tag/${now.tag}`);
  const before = previous?.source;
  if (before && before.type !== "npm" && before.repo === now.repo) {
    const from = before.type === "github-tag" ? before.commit : before.tag;
    if (from !== at)
      out.push(...link("upstream diff", `https://github.com/${now.repo}/compare/${from}...${at}`));
  }
  return out;
}

/** One line per check, short enough to read on a phone before the details below. */
function glance(input: ReportInput): string {
  const { scan, previousScan, previous, external, yara, dynamic, rebuild } = input;
  const count = (now: string[], before: string[]) =>
    `+${String(added(now, before).length)} −${String(removed(now, before).length)}`;
  const fresh = newFindings(scan, previousScan).length;
  const parts = [
    `privileges ${count(scan.privileges, previousScan?.privileges ?? previous?.privileges ?? [])}`,
    `hosts ${count(scan.hosts, previousScan?.hosts ?? previous?.hosts ?? [])}`,
    `findings ${String(scan.findings.length)}${fresh ? ` (**${String(fresh)} new**)` : ""}`,
    `ClamAV ${external.clamav}`,
    `OSV ${external.osv}`,
    `YARA ${!yara ? "did not run" : yara.hits.some((hit) => !yara.previousHits.includes(hit)) ? "**new match**" : "no new match"}`,
    `dynamic ${input.entry.kind === "tpk" ? "not possible" : !dynamic ? "did not run" : dynamic.clean ? "clean" : "**findings**"}`,
    `rebuild ${rebuild && rebuild.status !== "none" ? rebuild.status : "no recipe"}`
  ];
  return parts.join(" · ");
}

/**
 * What a reviewer should ask for but need not wait on: the pictures of the entry's badge (prepared
 * art is expected for a reviewed app, not yet required) and a website GitHub names that the
 * entry's links leave out.
 */
export function entryHints(entry: CatalogEntry, resolved?: ResolvedFacts | null): string[] {
  const shots = (entry.screenshots ?? []).length;
  const hints: string[] = [];
  if (entry.badge === "community") {
    if (!shots) hints.push("A listed app should have at least one screenshot.");
  } else {
    if (!entry.art?.hero) {
      hints.push("A reviewed app should have art.hero: a 1920x1080 JPEG for the home screen.");
    }
    if (shots < 3) {
      hints.push(`A reviewed app should have three screenshots or more; it has ${String(shots)}.`);
    }
  }
  if (resolved?.homepage && !entry.links?.homepage) {
    hints.push(`GitHub names the website ${q(resolved.homepage)}; links.homepage is missing.`);
  }
  return hints;
}

const CODE_WORDS: [Rule, string][] = [
  ["hidden-code", "Hides a .NET or Windows program under another name"],
  ["starts-programs", "Can start other programs"],
  ["loads-code", "Can load code while it runs"],
  ["opens-port", "Can open a port"],
  ["outside-folder", "Names folders outside its own"],
  ["unreadable-code", "Could not be read"]
];
const CODE_EXAMPLES = 6;

/** What the code of a native app can do, in words; for an update only what is new. */
function codeLines({ entry, scan, previousScan }: ReportInput): string[] {
  if (entry.kind !== "tpk") return [];
  const fresh = newFindings(scan, previousScan);
  const lines = CODE_WORDS.flatMap(([rule, words]) => {
    const found = fresh.filter((finding) => finding.rule === rule);
    const names = found.map(({ file, excerpt }) => (rule === "unreadable-code" ? file : excerpt));
    const all = [...new Set(names)];
    if (!all.length) return [];
    const more =
      all.length > CODE_EXAMPLES ? ` and ${String(all.length - CODE_EXAMPLES)} more` : "";
    return [`- ${words}: ${items(all.slice(0, CODE_EXAMPLES))}${more}`];
  });
  const since = previousScan ? "New in its code since the approved version" : "Its code";
  return [
    `${since}, read from its files and not proof that it is safe:`,
    "",
    ...(lines.length ? lines : ["- Nothing of what the scan looks for."]),
    ""
  ];
}

/** The decision and its reasons in a few lines, each reason one sentence. */
function top(input: ReportInput): string[] {
  const { entry, previous, decision, origin } = input;
  const version = previous
    ? `${q(versionOf(previous.source))} → ${q(versionOf(entry.source))}`
    : `new app at ${q(versionOf(entry.source))}`;
  const lines = [`**${q(entry.name)}** ${q(entry.id)} ${version}`, ""];
  if (origin?.status === "workflow") {
    const run = link("the run", origin.run).map((address) => ` (${address})`);
    const made = origin.proof === "attestation" ? "Built" : "Uploaded to the release";
    lines.push(`${made} by ${q(origin.workflow)} at ${q(origin.ref)}${run.join("")}.`, "");
  }
  if (decision.auto) return [...lines, "**Merges on its own.** Every check is clean.", ""];
  const { reasons } = decision;
  const shown = reasons.length > TOP_REASONS ? reasons.slice(0, TOP_REASONS - 1) : reasons;
  lines.push("**Needs a person.**", "", ...shown.map((reason) => `- ${reason}`));
  if (shown.length < reasons.length) {
    lines.push(`- And ${String(reasons.length - shown.length)} more reasons, under Details.`);
  }
  return [...lines, ""];
}

/**
 * The catalog's review comment: on top which app, which version, the decision and why; under
 * Details how it looks, one line of checks, where to read more, and renderReport's text.
 */
export function renderCard(input: ReportInput): string {
  const { entry, previous } = input;
  const lines = [...top(input), ...codeLines(input), "<details><summary>Details</summary>", ""];
  if (entry.icon && SAFE_URL.test(entry.icon.url)) {
    lines.push(`<img src="${entry.icon.url}" width="64" height="64" align="right" alt="">`, "");
  }
  lines.push(`${q(entry.kind)} · ${q(entry.badge)}`, "", glance(input), "");
  const effects = effectsFound(input);
  if (effects.length) {
    const fresh = input.previous ? added(effects, input.previous.effects ?? []) : [];
    lines.push(
      `Effects on the TV: ${items(effects)}${fresh.length ? ` (**new: ${items(fresh)}**)` : ""}`,
      ""
    );
  }
  const links = [
    ...sourceLinks(entry, previous),
    ...link("homepage", entry.links?.homepage),
    ...link("source", entry.links?.source)
  ];
  if (links.length) lines.push(links.join(" · "), "");
  const hints = entryHints(input.entry, input.resolved);
  if (hints.length) lines.push(...hints.map((hint) => `- ${hint}`), "");
  return lines.join("\n") + "\n" + renderReport(input) + "\n</details>\n";
}

/** The findings grouped by rule, new ones first, with a few quoted lines each. */
function findingLines(scan: ScanResult, previousScan?: ScanResult): string[] {
  if (scan.findings.length === 0) return ["None."];
  const fresh = new Set(newFindings(scan, previousScan));
  const byRule = new Map<string, Finding[]>();
  for (const finding of scan.findings) {
    byRule.set(finding.rule, [...(byRule.get(finding.rule) ?? []), finding]);
  }
  const newCount = (findings: Finding[]) => findings.filter((finding) => fresh.has(finding)).length;
  const groups = [...byRule].sort(
    ([a, x], [b, y]) => newCount(y) - newCount(x) || y.length - x.length || (a < b ? -1 : 1)
  );
  const lines: string[] = [];
  for (const [rule, findings] of groups) {
    const count = newCount(findings);
    lines.push(
      `- ${q(rule)}: ${String(findings.length)}${count ? `, **${String(count)} new**` : ""}`
    );
    const ordered = [
      ...findings.filter((finding) => fresh.has(finding)),
      ...findings.filter((finding) => !fresh.has(finding))
    ];
    for (const finding of ordered.slice(0, EXAMPLES_PER_RULE)) {
      const where = finding.line ? `${finding.file}:${String(finding.line)}` : finding.file;
      lines.push(`  - ${fresh.has(finding) ? "**new** " : ""}${q(where)}: ${q(finding.excerpt)}`);
    }
    if (findings.length > EXAMPLES_PER_RULE) {
      lines.push(`  - and ${String(findings.length - EXAMPLES_PER_RULE)} more`);
    }
  }
  return lines;
}

/**
 * Markdown for the comment: decision, privileges, hosts, findings, scanners,
 * identity checks. Every value that came from a package or a pull request is a
 * code span (reasons already are), so it cannot mention anyone, link anywhere
 * or open a block.
 */
export function renderReport(input: ReportInput): string {
  const { entry, previous, scan, previousScan, external, decision } = input;
  const lines: string[] = ["## Decision", ""];
  if (decision.auto) {
    lines.push(
      "**Can merge on its own.** Every check is clean and it is an update from the update bot. " +
        "It merges only while automatic merging is switched on and the head commit is the scanned one."
    );
  } else {
    lines.push("**Needs a person.**", "", ...decision.reasons.map((reason) => `- ${reason}`));
  }
  if (decision.notes.length) {
    lines.push(
      "",
      "Seen, and not a reason to wait:",
      "",
      ...decision.notes.map((note) => `- ${note}`)
    );
  }
  lines.push("", `App: ${q(entry.id)} (${q(entry.badge)})`, "");
  lines.push(
    "## Privileges",
    "",
    ...changes(scan.privileges, previousScan?.privileges ?? previous?.privileges ?? []),
    ""
  );
  lines.push(
    "## Hosts",
    "",
    ...changes(scan.hosts, previousScan?.hosts ?? previous?.hosts ?? []),
    ""
  );
  lines.push("## Findings", "", ...findingLines(scan, previousScan));
  lines.push("", "## Scanners", "", `- ClamAV: ${external.clamav}`, `- OSV: ${external.osv}`);
  lines.push(...checkLines(input), "");
  lines.push("## Identity checks", "");
  if (!input.resolved)
    lines.push("- GitHub or npm could not be asked, so the source facts are unconfirmed.");
  if (!previous) {
    lines.push("No earlier version to compare with.");
  } else {
    for (const check of identityChecks(entry, previous, input.resolved, input.integrity)) {
      lines.push(
        `- ${check.ok ? "ok" : "**changed**"}: ${check.what}: ${q(check.before)}${check.ok ? "" : " to " + q(check.after)}`
      );
    }
  }
  return lines.join("\n") + "\n";
}
