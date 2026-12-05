// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf check: the catalog's own checks, run on a package before it is proposed.

import { readFileSync } from "node:fs";
import { validateEntry, type CatalogEntry } from "@tizenshelf/core";
import {
  decideMerge,
  entryHints,
  liveResolver,
  renderReport,
  scanPackage,
  type MergeDecision,
  type ScanResult,
  type SourceResolver
} from "@tizenshelf/catalog-tools";
import { draftEntry } from "../draft.js";
import { parseArgs, target } from "../flags.js";
import { loadPackage, type LoadDeps } from "../load.js";

export interface Deps extends LoadDeps {
  resolver?: SourceResolver;
}

export interface CheckResult {
  entry: CatalogEntry;
  scan: ScanResult;
  decision: MergeDecision;
  report: string;
  /** What a reviewer should ask for, from the entry and its source; empty for a drafted entry. */
  hints: string[];
  /** No scan finding. */
  clean: boolean;
}

/** Scans `files` and applies the merge rule against `previous`, as the catalog's bot does. */
export async function runCheck(options: {
  files: Map<string, Buffer>;
  entry?: CatalogEntry;
  previous?: CatalogEntry;
  resolver?: SourceResolver;
}): Promise<CheckResult> {
  const { files, previous } = options;
  const entry = options.entry ?? draftEntry(files);
  const scan = scanPackage(files);
  // Only a real entry has source facts worth asking GitHub or npm about.
  let resolved = null;
  if (options.entry && options.resolver) {
    try {
      resolved = await options.resolver.resolve(entry);
    } catch (error) {
      console.error(`could not resolve the source: ${(error as Error).message}`);
    }
  }
  // ClamAV and OSV run in the catalog's CI only.
  const external = { clamav: "error", osv: "error" } as const;
  const decision = decideMerge({
    entry,
    previous,
    scan,
    external,
    resolved,
    humanApprovedBefore: previous?.badge === "reviewed" || previous?.badge === "verified"
  });
  const report = renderReport({ entry, previous, scan, external, decision, resolved });
  const hints = options.entry ? entryHints(entry, resolved) : [];
  return { entry, scan, decision, report, hints, clean: scan.findings.length === 0 };
}

function readEntry(path: string): CatalogEntry {
  return validateEntry(JSON.parse(readFileSync(path, "utf8")));
}

const NOTE =
  "ClamAV and OSV run only in the catalog's checks, so they show as error here; " +
  "the dynamic run is not part of this command yet.";

export async function checkCommand(
  args: string[],
  out: (line: string) => void,
  deps: Deps
): Promise<number> {
  const parsed = parseArgs(args);
  const files = await loadPackage(target(parsed, "check"), deps);
  const entryPath = parsed.flags.get("entry");
  const previousPath = parsed.flags.get("previous");
  const result = await runCheck({
    files,
    entry: entryPath ? readEntry(entryPath) : undefined,
    previous: previousPath ? readEntry(previousPath) : undefined,
    resolver: entryPath ? (deps.resolver ?? liveResolver()) : undefined
  });
  if (parsed.flags.has("json")) {
    out(
      JSON.stringify({
        clean: result.clean,
        findings: result.scan.findings,
        privileges: result.scan.privileges,
        hosts: result.scan.hosts,
        decision: result.decision,
        hints: result.hints,
        report: result.report
      })
    );
  } else {
    out([result.report, ...result.hints, NOTE].join("\n"));
  }
  return result.clean ? 0 : 1;
}
