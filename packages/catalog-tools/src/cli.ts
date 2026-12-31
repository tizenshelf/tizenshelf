#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// The tizenshelf-catalog command: publish and re-sign the catalog, and the review tools.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  CATALOG_RECOVERY_SIGNERS,
  CATALOG_SIGNERS,
  packModule,
  readRevocations,
  tpk,
  validateEntry,
  type CatalogEntry,
  type CatalogTrust
} from "@tizenshelf/core";
import {
  checkMedia,
  downloadArtifact,
  httpsFetch,
  integrityMatches,
  unpackArtifact
} from "./artifact.js";
import { publish, resign, stampRollout, type Approvals, type Verification } from "./metadata.js";
import { discoverCommand, unpackToFiles } from "./discover.js";
import { addFrames, captureFrames, WANTED_SCREENSHOTS } from "./frames.js";
import {
  buildRoster,
  liveGraphql,
  proposalBody,
  type CatalogPull,
  type ProposalFacts,
  type Roster,
  type RosterDeps
} from "./roster.js";
import { triageCommand } from "./triage.js";
import { bumpEntry, refreshEntry, type Download, type RefreshDeps } from "./bump.js";
import { dynamicRun, validateDynamicResult, type DynamicResult } from "./dynamic-run.js";
import { readAcceptedHosts } from "./hosts.js";
import { decideMerge, type YaraResult } from "./merge-rule.js";
import { dockerRunner, rebuild, type BuildRunner, type RebuildResult } from "./rebuild.js";
import { renderCard } from "./report.js";
import { watchEntries } from "./watch.js";
import { httpJson, liveResolver, type ResolvedFacts, type SourceResolver } from "./resolve.js";
import { readMachineCode } from "./machine-code.js";
import { readOrigin } from "./origin.js";
import { readPackageDir, scanPackage, withMachineCode, type ScanResult } from "./scan.js";
import { asOne, fileFolder, joinScans, perFile, type FileFacts } from "./tv-files.js";
import { cosignSigner } from "./signer.js";
import { isSignedStoreRelease } from "./store-release.js";

type Flags = Map<string, string[]>;

const USAGE = `Usage: tizenshelf-catalog <command> [options]

  publish      --site DIR --entries DIR --rollout FILE --trust FILE [--revocations FILE]
               [--community FILE] [--under-review FILE]   (signed community list; {"ids":[...]})
               [--verification FILE]   id -> {rebuild, dynamic}: needed for a verified entry
  stamp-rollout --repo DIR --entries NAME --bot LOGIN --out FILE [--approvals FILE]
               takes each entry's rollout from the git history, never from the entry;
               {"since":SHA,"commits":[SHA]}: after that commit, only these were approved
  resign       --site DIR --trust FILE
               re-signs the timestamp, and the targets when they run low

  fetch-artifact --entry ENTRY.json --out DIR [--keep FILE]
               downloads the pinned artifact, checks size and hash, unpacks it; a native app
               (.tpk) must also be one the store installs and say what the entry says; of an
               entry with several files each goes to its own folder, DIR/tizen-X.Y;
               --keep writes the first to FILE and each other one to FILE.tizen-X.Y
  check-media  --entry ENTRY.json
               downloads the icon, screenshots and art, checks size, hash, format and pixel size
  review       --entry ENTRY.json --dir DIR --clamav clean|infected|error --osv clean|vulnerable|error
               --report FILE --decision FILE [--artifact FILE] [--pr-author LOGIN --bot LOGIN]
               [--previous ENTRY.json --previous-dir DIR]
               [--revocations FILE --dynamic FILE --rebuild FILE --yara FILE --yara-previous FILE --scanned-sha SHA]
               [--accepted-hosts FILE]   the hosts the owner accepted for every app
               [--origin FILE]   the workflow a native app comes from, by the catalog's scripts/origin.sh
               asks GitHub and npm about the entry's source, scans, applies the merge
               rule, writes the Markdown report and the decision; the code of a native app is
               read with readelf, strings (binutils) and pwsh (PowerShell):
               {"label":"auto-merge|needs-review","wouldMerge":bool,"scannedSha":SHA}

  dynamic-run  --entry ENTRY.json --dir DIR --out FILE.json|- [--duration-ms N] [--isolate 1] [--offline 1]
               runs the package in the Tizen emulator at +0, +30, +90 and +365 days and writes
               {"entryId","artifactSha256","clean","findings":[...],"perClock":[...]}   (apps are packed
               first, as installed). --isolate 1 runs it inside a new network namespace with a fresh
               HOME (Linux, unshare); the package's code never runs next to anything that decides.

  rebuild      --entry ENTRY.json --artifact FILE --out FILE.json
               rebuilds the entry from its source tag (fetch with the network on, build in a
               container with none) and writes {"status":"equal|different|none|error",...}

  watch        --entries DIR --out FILE.json
               asks GitHub and npm about every entry and writes
               {"changed":[{"id","changes":[...]}],"unreachable":[ids]}; changes nothing else

  bump         --entries DIR [--revocations FILE]
               the update bot: writes the entry of the newest upstream version of each
               listed app (facts from GitHub and npm, size and hash measured on the
               download, and the fields refresh makes) and prints one "bumped ID OLD NEW"
               line per app that moved

  discover     --entries DIR [--previous community.json] [--deny deny.json] --out FILE
               finds community apps (GitHub topics, npm keyword), scans them, writes the list
  roster       --entries DIR --pulls FILE --refused FILE --out DIR [--previous roster.json] [--max N]
               runs every search for new apps and writes DIR/roster.json, a verdict for each app
               found, and DIR/proposals/ID/{entry,facts}.json for at most N (5) to propose;
               --pulls: [{"number","open","id","upstream"?}], --refused: {"owner/repo": "reason"}
  frames       --entry ENTRY.json --dir DIR --out FILE.json|-
               starts the package in the emulator and takes screenshots (run it in a jail)
  add-frames   --entry ENTRY.json --frames FILE.json --out DIR --base-url URL
               adds the usable frames to the entry as screenshots by "tizenshelf" (up to 3 in
               all) and writes them as DIR/ID/N.jpg, to be served at URL/ID/N.jpg
  refresh      --entry ENTRY.json
               writes the fields the tools make, in place: the effects the scan finds, and what
               the entry lacks of the icon, the project's screenshots up to 3, the release's
               changes, description and licence; pins, hosts and privileges stay as they are
  proposal-body --entry ENTRY.json --facts FILE.json
               prints the pull request text for a proposed entry
  triage       --repo OWNER/NAME --entries DIR --out FILE [--trusted LOGIN,LOGIN]
               counts open report issues and writes {"ids":[entries under review]}

publish and resign sign with Sigstore through cosign (--cosign PATH for another program
taking cosign's arguments) and check each signature against --trust, Sigstore's
trusted_root.json, and the catalog's signer workflows before anything is written.
All commands accept --now ISO_DATE.
`;

function parseFlags(args: string[]): Flags {
  const flags: Flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1] as string | undefined;
    if (!name.startsWith("--") || value === undefined) throw new Error("Bad option near " + name);
    flags.set(name.slice(2), [...(flags.get(name.slice(2)) ?? []), value]);
  }
  return flags;
}

function all(flags: Flags, name: string): string[] {
  return flags.get(name) ?? [];
}

function one(flags: Flags, name: string): string {
  const values = all(flags, name);
  if (values.length !== 1) throw new Error(`Give --${name} exactly once`);
  return values[0];
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function readApprovals(file: string): Approvals {
  const value = JSON.parse(readFileSync(file, "utf8")) as Partial<Approvals>;
  const isSha = (x: unknown): boolean => typeof x === "string" && /^[0-9a-f]{40}$/.test(x);
  if (!isSha(value.since) || !Array.isArray(value.commits) || !value.commits.every(isSha))
    throw new Error("The approvals need a since commit and a list of commits, each a full id");
  return value as Approvals;
}

function readTrust(flags: Flags): CatalogTrust {
  return {
    sigstore: JSON.parse(readFileSync(one(flags, "trust"), "utf8")) as object,
    signers: CATALOG_SIGNERS,
    recovery: CATALOG_RECOVERY_SIGNERS
  };
}

function readEntry(path: string): CatalogEntry {
  return validateEntry(JSON.parse(readFileSync(path, "utf8")));
}

function choice<T extends string>(flags: Flags, name: string, allowed: readonly T[]): T {
  const value = one(flags, name);
  const found = allowed.find((item) => item === value);
  if (!found) throw new Error(`--${name} must be one of ${allowed.join(", ")}`);
  return found;
}

export interface Deps {
  /** Where the source facts come from; GitHub and npm unless a test stands in. */
  resolver?: SourceResolver;
  /** Fetches an artifact for the bot; a test stands in for the network. */
  download?: Download;
  /** Stand-ins for the community search, the roster's network and the report list. */
  discover?: Parameters<typeof discoverCommand>[2];
  roster?: Partial<RosterDeps>;
  reports?: Parameters<typeof triageCommand>[2];
  /** Runs a rebuild; Docker and git unless a test stands in. */
  runner?: BuildRunner;
  /** Whether the entry is the store's signed release; GitHub unless a test stands in. */
  storeRelease?: (entry: CatalogEntry) => Promise<boolean>;
}

interface Run {
  /** The command's own arguments, after its name. */
  args: string[];
  out: (line: string) => void;
  deps: Deps;
}

/** A command: its flags in, its exit code out. A thrown error prints its message and exits 1. */
type Command = (flags: Flags, run: Run) => Promise<number>;

const nowOf = (flags: Flags): Date => (flags.has("now") ? new Date(one(flags, "now")) : new Date());

/** The site and the signing setup publish and resign share. */
function signing(flags: Flags) {
  return {
    siteDir: one(flags, "site"),
    trust: readTrust(flags),
    signer: cosignSigner(flags.has("cosign") ? one(flags, "cosign") : undefined)
  };
}

function readJson(flags: Flags, name: string): unknown {
  return JSON.parse(readFileSync(one(flags, name), "utf8"));
}

async function publishCommand(flags: Flags, { out }: Run): Promise<number> {
  const now = nowOf(flags);
  const { siteDir, trust, signer } = signing(flags);
  const result = await publish({
    entriesDir: one(flags, "entries"),
    siteDir,
    now,
    trust,
    signer,
    verification: flags.has("verification")
      ? (readJson(flags, "verification") as Record<string, Verification>)
      : undefined,
    revocationsPath: flags.has("revocations") ? one(flags, "revocations") : undefined,
    communityPath: flags.has("community") ? one(flags, "community") : undefined,
    underReview: flags.has("under-review")
      ? (readJson(flags, "under-review") as { ids: string[] }).ids
      : undefined,
    rollout: readJson(flags, "rollout") as Record<
      string,
      { approvedBy: "human" | "auto"; mergedAt: string }
    >
  });
  out(`published targets ${String(result.targets)}, timestamp ${String(result.timestamp)}`);
  return 0;
}

async function resignCommand(flags: Flags, { out }: Run): Promise<number> {
  const now = nowOf(flags);
  const result = await resign({ ...signing(flags), now });
  out(
    `re-signed timestamp ${String(result.timestamp)}` +
      (result.targets ? `, targets ${String(result.targets)}` : "")
  );
  return 0;
}

function stampCommand(flags: Flags, { out }: Run): Promise<number> {
  const stamps = stampRollout({
    repoDir: one(flags, "repo"),
    entriesDir: one(flags, "entries"),
    bot: one(flags, "bot"),
    approvals: flags.has("approvals") ? readApprovals(one(flags, "approvals")) : undefined
  });
  writeFileSync(one(flags, "out"), JSON.stringify(stamps, null, 2) + "\n");
  out(`stamped ${String(Object.keys(stamps).length)} entries`);
  return Promise.resolve(0);
}

async function fetchArtifactCommand(flags: Flags, { out }: Run): Promise<number> {
  const entry = readEntry(one(flags, "entry"));
  const dir = one(flags, "out");
  for (const [index, file] of perFile(entry).entries()) {
    const data = await downloadArtifact(file);
    if (file.kind === "tpk") tpk.checkTpkEntry(file, await tpk.openTpk(data));
    if (flags.has("keep"))
      writeFileSync(one(flags, "keep") + (index === 0 ? "" : "." + fileFolder(file)), data);
    await unpackArtifact(data, entry.files ? join(dir, fileFolder(file)) : dir);
  }
  out(`unpacked ${entry.id}`);
  return 0;
}

async function checkMediaCommand(flags: Flags, { out }: Run): Promise<number> {
  const entry = readEntry(one(flags, "entry"));
  for (const line of await checkMedia(entry)) out(line);
  return 0;
}

/** dynamic-run again, in a child with no network and an empty home; it leaves one file. */
function runIsolated(args: string[]): number {
  const home = mkdtempSync(join(tmpdir(), "tizenshelf-home-"));
  try {
    const cleaned: string[] = [];
    for (let i = 0; i < args.length; i += 2) {
      if (args[i] !== "--isolate") cleaned.push(args[i], args[i + 1]);
    }
    execFileSync(
      "unshare",
      [
        "--net",
        "--map-root-user",
        "sh",
        "-c",
        'ip link set lo up; exec "$0" "$@"',
        process.execPath,
        __filename,
        "dynamic-run",
        ...cleaned,
        "--offline",
        "1"
      ],
      {
        stdio: "inherit",
        env: {
          PATH: process.env.PATH ?? "",
          HOME: home,
          PLAYWRIGHT_BROWSERS_PATH:
            process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright")
        }
      }
    );
    return 0;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** The package in DIR as a TV installs it: apps are packed first. */
async function widgetFilesOf(entry: CatalogEntry, dir: string): Promise<Map<string, Buffer>> {
  if (entry.kind === "tpk") throw new Error("A native app (.tpk) runs only on a TV, not here");
  const files = readPackageDir(dir);
  return entry.kind === "wgt"
    ? files
    : packModule({
        entry,
        files,
        counter: 1,
        runtime: (await import("@tizenshelf/runtime")).runtimeFiles()
      });
}

async function dynamicRunCommand(flags: Flags, { args, out }: Run): Promise<number> {
  const entry = readEntry(one(flags, "entry"));
  if (flags.has("isolate")) return runIsolated(args);
  const widgetFiles = await widgetFilesOf(entry, one(flags, "dir"));
  const result = await dynamicRun({
    entry,
    widgetFiles,
    durationMs: flags.has("duration-ms") ? Number(one(flags, "duration-ms")) : undefined,
    offline: flags.has("offline")
  });
  const summary = result.clean
    ? "dynamic clean"
    : `dynamic found ${String(result.findings.length)}`;
  if (one(flags, "out") === "-") {
    // The result goes to the caller's pipe, written only now, after the package's processes are gone.
    process.stdout.write(JSON.stringify(result) + "\n");
    console.error(summary);
  } else {
    writeFileSync(one(flags, "out"), JSON.stringify(result) + "\n");
    out(summary);
  }
  return 0;
}

async function rebuildCommand(flags: Flags, { out, deps }: Run): Promise<number> {
  const entry = readEntry(one(flags, "entry"));
  const result = await rebuild(
    entry,
    readFileSync(one(flags, "artifact")),
    deps.runner ?? dockerRunner()
  );
  writeFileSync(one(flags, "out"), JSON.stringify(result) + "\n");
  out(`rebuild ${result.status}`);
  return 0;
}

// A slip here would make the word do nothing, on every TV, on the day it matters.
function checkUrgent(entry: CatalogEntry, flags: Flags): void {
  if (!entry.urgent) return;
  const listed = entry.source.type === "npm" ? entry.source.version : entry.source.tag;
  if (entry.urgent.version !== listed)
    throw new Error(`urgent names ${entry.urgent.version}, but the entry lists ${listed}`);
  if (flags.has("bot") && one(flags, "pr-author") === one(flags, "bot"))
    throw new Error("only a person may call a version urgent");
}

// What GitHub and npm say about the source, not what the pull request says.
async function resolveSource(entry: CatalogEntry, deps: Deps): Promise<ResolvedFacts | null> {
  try {
    return await (deps.resolver ?? liveResolver()).resolve(entry);
  } catch (error) {
    console.error(`could not resolve the source: ${(error as Error).message}`);
    return null;
  }
}

function integrityOf(flags: Flags, resolved: ResolvedFacts | null): "ok" | "mismatch" | undefined {
  if (resolved?.integrity === undefined || !flags.has("artifact")) return undefined;
  return integrityMatches(readFileSync(one(flags, "artifact")), resolved.integrity)
    ? "ok"
    : "mismatch";
}

// The dynamic result comes from a job that ran package code: it is data to validate, not to believe.
function readDynamic(flags: Flags, entry: CatalogEntry): DynamicResult | null {
  if (!flags.has("dynamic")) return null;
  try {
    return validateDynamicResult(JSON.parse(readFileSync(one(flags, "dynamic"), "utf8")), entry);
  } catch (error) {
    console.error(messageOf(error));
    return null;
  }
}

// One match per line (rule, file, file hash, tab separated); no file at all means YARA did not run.
function readYara(flags: Flags): YaraResult | null {
  if (!flags.has("yara")) return null;
  const lines = (name: string) =>
    readFileSync(one(flags, name), "utf8")
      .split("\n")
      .filter((line) => line !== "");
  return {
    hits: lines("yara"),
    previousHits: flags.has("yara-previous") ? lines("yara-previous") : []
  };
}

function scanOf(entry: CatalogEntry, dir: string): ScanResult {
  if (entry.files) {
    return joinScans(
      perFile(entry).map((file) => {
        const folder = fileFolder(file);
        return { folder, scan: scanOf(file, join(dir, folder)) };
      })
    );
  }
  const files = readPackageDir(dir);
  const scan = scanPackage(files);
  return entry.kind === "tpk" ? withMachineCode(scan, readMachineCode(files, dir)) : scan;
}

async function reviewCommand(flags: Flags, { out, deps }: Run): Promise<number> {
  const listed = readEntry(one(flags, "entry"));
  const entry = asOne(listed);
  checkUrgent(entry, flags);
  const previousPath = flags.get("previous")?.[0];
  const before = previousPath ? readEntry(previousPath) : undefined;
  const previous = before && asOne(before);
  const previousDir = flags.get("previous-dir")?.[0];
  const scan = scanOf(listed, one(flags, "dir"));
  const previousScan = previousDir ? scanOf(before ?? listed, previousDir) : undefined;
  const external = {
    clamav: choice(flags, "clamav", ["clean", "infected", "error"]),
    osv: choice(flags, "osv", ["clean", "vulnerable", "error"])
  };
  const resolved = await resolveSource(entry, deps);
  const fileFacts: FileFacts[] = [];
  for (const file of perFile(listed).slice(1)) {
    fileFacts.push({ entry: file, resolved: await resolveSource(file, deps) });
  }
  const integrity = integrityOf(flags, resolved);
  const dynamic = readDynamic(flags, entry);
  const rebuilt = flags.has("rebuild") ? (readJson(flags, "rebuild") as RebuildResult) : null;
  const yara = readYara(flags);
  const origin = flags.has("origin") ? readOrigin(readJson(flags, "origin")) : undefined;
  const scannedSha = flags.get("scanned-sha")?.[0];
  const revocations = flags.has("revocations")
    ? readRevocations(readFileSync(one(flags, "revocations")))
    : null;
  const acceptedHosts = flags.has("accepted-hosts")
    ? readAcceptedHosts(readFileSync(one(flags, "accepted-hosts"), "utf8"))
    : [];
  const storeRelease = await (deps.storeRelease ?? isSignedStoreRelease)(entry);
  const decision = decideMerge({
    entry,
    previous,
    scan,
    previousScan,
    external,
    resolved,
    origin,
    fileFacts,
    integrity,
    // A listed app was approved by a person only when its badge says someone reviewed it.
    prAuthor: flags.get("pr-author")?.[0],
    botLogin: flags.get("bot")?.[0],
    dynamic,
    yara,
    rebuild: rebuilt,
    revocations,
    acceptedHosts,
    scannedSha,
    storeRelease
  });
  const reportInput = {
    entry,
    previous,
    scan,
    previousScan,
    external,
    decision,
    resolved,
    origin,
    integrity,
    dynamic,
    yara,
    rebuild: rebuilt
  };
  writeFileSync(one(flags, "report"), renderCard(reportInput));
  // Whether the change merges is the report job's call (a switch and the head commit); this is the rule's.
  const label = decision.auto ? "auto-merge" : "needs-review";
  writeFileSync(
    one(flags, "decision"),
    JSON.stringify({ label, wouldMerge: decision.auto, scannedSha: scannedSha ?? null }) + "\n"
  );
  out(label);
  return 0;
}

async function watchCommand(flags: Flags, { out, deps }: Run): Promise<number> {
  const dir = one(flags, "entries");
  const entries = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => readEntry(join(dir, name)));
  const report = await watchEntries(entries, deps.resolver ?? liveResolver());
  writeFileSync(one(flags, "out"), JSON.stringify(report, null, 2) + "\n");
  out(`${String(report.changed.length)} changed, ${String(report.unreachable.length)} unreachable`);
  return 0;
}

/** Each entry on its own: one that fails is named and the others still move; any failure exits 1. */
async function bumpCommand(flags: Flags, { out, deps }: Run): Promise<number> {
  const dir = one(flags, "entries");
  const revocations = flags.has("revocations")
    ? readRevocations(readFileSync(one(flags, "revocations")))
    : undefined;
  const resolver = deps.resolver ?? liveResolver();
  let failed = 0;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const entry = readEntry(join(dir, name));
      const next = await bumpEntry(entry, resolver, deps.download, revocations, refreshDeps(deps));
      if (!next) continue;
      writeFileSync(join(dir, name), JSON.stringify(next, null, 2) + "\n");
      const was = entry.source.type === "npm" ? entry.source.version : entry.source.tag;
      const now = next.source.type === "npm" ? next.source.version : next.source.tag;
      out(`bumped ${entry.id} ${was} ${now}`);
    } catch (error) {
      failed += 1;
      console.error(`${name}: ${messageOf(error)}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

async function discoverCommandOf(flags: Flags, { out, deps }: Run): Promise<number> {
  await discoverCommand(
    {
      entries: one(flags, "entries"),
      previous: flags.get("previous")?.[0],
      deny: flags.get("deny")?.[0],
      out: one(flags, "out"),
      now: nowOf(flags)
    },
    out,
    deps.discover
  );
  return 0;
}

async function rosterCommand(flags: Flags, { out, deps }: Run): Promise<number> {
  const dir = one(flags, "out");
  const previous = flags.has("previous") ? (readJson(flags, "previous") as Roster) : undefined;
  const { roster, proposals } = await buildRoster(
    {
      entriesDir: one(flags, "entries"),
      pulls: readJson(flags, "pulls") as CatalogPull[],
      refused: readJson(flags, "refused") as Record<string, string>,
      ...(previous?.version === 1 && Array.isArray(previous.rows) ? { previous } : {}),
      now: nowOf(flags),
      maxProposals: flags.has("max") ? Number(one(flags, "max")) : 5
    },
    {
      get: httpJson,
      graphql: liveGraphql,
      getBytes: httpsFetch,
      resolver: deps.resolver ?? liveResolver(),
      unpack: unpackToFiles,
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      log: (line) => {
        console.error(line);
      },
      ...deps.roster
    }
  );
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "roster.json"), JSON.stringify(roster, null, 2) + "\n");
  for (const { entry, facts } of proposals) {
    mkdirSync(join(dir, "proposals", entry.id), { recursive: true });
    writeFileSync(
      join(dir, "proposals", entry.id, "entry.json"),
      JSON.stringify(entry, null, 2) + "\n"
    );
    writeFileSync(join(dir, "proposals", entry.id, "facts.json"), JSON.stringify(facts) + "\n");
  }
  const count = (verdict: string) => roster.rows.filter((row) => row.verdict === verdict).length;
  out(
    `roster: ${String(roster.searched.hits)} hits, ${String(roster.rows.length)} apps: ` +
      `propose ${String(count("propose"))}, no ${String(count("no"))}, later ${String(count("later"))}, ` +
      `open ${String(count("open"))}, listed ${String(count("listed"))}`
  );
  return 0;
}

async function framesCommand(flags: Flags, { out }: Run): Promise<number> {
  const entry = readEntry(one(flags, "entry"));
  const result = await captureFrames({
    entry,
    widgetFiles: await widgetFilesOf(entry, one(flags, "dir")),
    count: WANTED_SCREENSHOTS + 1
  });
  const text = JSON.stringify(result) + "\n";
  // As dynamic-run: the frames leave through the caller's pipe, after the package's processes are gone.
  const summary = `${String(result.frames.length)} frames of ${entry.id}`;
  if (one(flags, "out") === "-") {
    process.stdout.write(text);
    console.error(summary);
  } else {
    writeFileSync(one(flags, "out"), text);
    out(summary);
  }
  return 0;
}

function addFramesCommand(flags: Flags, { out }: Run): Promise<number> {
  const path = one(flags, "entry");
  const { entry, files } = addFrames(
    readEntry(path),
    readJson(flags, "frames"),
    one(flags, "base-url")
  );
  for (const file of files) {
    mkdirSync(join(one(flags, "out"), entry.id), { recursive: true });
    writeFileSync(join(one(flags, "out"), file.name), file.data);
  }
  writeFileSync(path, JSON.stringify(entry, null, 2) + "\n");
  out(`${String(files.length)} frames added to ${entry.id}`);
  return Promise.resolve(0);
}

function refreshDeps(deps: Deps): RefreshDeps {
  return { get: httpJson, getBytes: httpsFetch, unpack: unpackToFiles, ...deps.roster };
}

async function refreshCommand(flags: Flags, { out, deps }: Run): Promise<number> {
  const path = one(flags, "entry");
  const before = readEntry(path);
  const after = await refreshEntry(before, refreshDeps(deps));
  const changed = JSON.stringify(after) !== JSON.stringify(before);
  if (changed) writeFileSync(path, JSON.stringify(after, null, 2) + "\n");
  out(`${changed ? "refreshed" : "unchanged"} ${before.id}`);
  return 0;
}

function proposalBodyCommand(flags: Flags, { out }: Run): Promise<number> {
  out(proposalBody(readEntry(one(flags, "entry")), readJson(flags, "facts") as ProposalFacts));
  return Promise.resolve(0);
}

async function triageCommandOf(flags: Flags, { out, deps }: Run): Promise<number> {
  await triageCommand(
    {
      repo: one(flags, "repo"),
      entries: one(flags, "entries"),
      out: one(flags, "out"),
      trusted: flags.get("trusted")?.[0] ?? ""
    },
    out,
    deps.reports
  );
  return 0;
}

const COMMANDS = new Map<string, Command>([
  ["publish", publishCommand],
  ["resign", resignCommand],
  ["stamp-rollout", stampCommand],
  ["fetch-artifact", fetchArtifactCommand],
  ["check-media", checkMediaCommand],
  ["review", reviewCommand],
  ["dynamic-run", dynamicRunCommand],
  ["rebuild", rebuildCommand],
  ["watch", watchCommand],
  ["bump", bumpCommand],
  ["discover", discoverCommandOf],
  ["roster", rosterCommand],
  ["frames", framesCommand],
  ["add-frames", addFramesCommand],
  ["refresh", refreshCommand],
  ["proposal-body", proposalBodyCommand],
  ["triage", triageCommandOf]
]);

/** Runs one command and returns its exit code. */
export async function main(
  args: string[],
  out: (line: string) => void = console.log,
  deps: Deps = {}
): Promise<number> {
  const [command, ...rest] = args as [string | undefined, ...string[]];
  if (command === undefined || command === "help") {
    out(USAGE);
    return 0;
  }
  const run = COMMANDS.get(command);
  if (!run) {
    out(USAGE);
    return 2;
  }
  try {
    return await run(parseFlags(rest), { args: rest, out, deps });
  } catch (error) {
    console.error(messageOf(error));
    return 1;
  }
}

if (require.main === module) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
