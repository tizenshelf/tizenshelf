// SPDX-License-Identifier: GPL-3.0-only
// Runs a package in the Tizen emulator at four clock settings and says what it did on the network.

// A time bomb waits for a date; an emulator sniffer waits for something that
// is not a TV. So the same package runs with the clock at now, +30, +90 and
// +365 days, always as the real TV presents itself, and every request to a host
// the entry does not declare is a finding, in any run.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { zip, type CatalogEntry } from "@tizenshelf/core";
import type { RecordedRequest } from "@tizenshelf/tizen-emulator";
import { isHomeNetwork, isLoopback } from "./hosts.js";

export type DynamicKind = "undeclared-host" | "remote-script" | "cpu-hog" | "sdbd" | "crash";

/**
 * The finding for a browser that did not start. Playwright's message opens with a generic line and
 * the launch command, which fill any short cut; the cause is in the browser's own "[pid=…][err]"
 * lines, so those come first (three at most), and the whole stays within the result's 400 characters.
 */
export function launchFailure(message: string): string {
  const lines = message.split("\n");
  const errors = lines.flatMap((line) => {
    const match = /^\[pid=\d+\]\[err\] (.*)$/.exec(line.trim());
    return match ? [match[1].slice(0, 200)] : [];
  });
  return (
    "could not start: " + (errors.length > 0 ? errors.slice(0, 3).join(" | ") : lines[0])
  ).slice(0, 400);
}

export interface DynamicFinding {
  kind: DynamicKind;
  offsetDays: number;
  detail: string;
}

export interface DynamicRunInput {
  entry: CatalogEntry;
  /** The widget as it would be installed: config.xml at the top. */
  widgetFiles: Map<string, Buffer>;
  /** How long each clock setting runs; at most three minutes. Default 30 seconds. */
  durationMs?: number;
  /** Refuse connections beyond this machine (tests). The requests are recorded either way. */
  offline?: boolean;
  /** A Chromium to run instead of Playwright's download. */
  executablePath?: string;
}

export interface DynamicClock {
  offsetDays: number;
  hosts: string[];
  cpuMs: number;
  /** The page (or the site, for a site mod) really loaded in this run. */
  loaded: boolean;
}

export interface DynamicResult {
  /** The entry and the artifact this result is about: the judge compares them with its own. */
  entryId: string;
  artifactSha256: string;
  clean: boolean;
  findings: DynamicFinding[];
  perClock: DynamicClock[];
}

export const CLOCK_DAYS = [0, 30, 90, 365];
export const MAX_RUN_MS = 3 * 60 * 1000;
const DEFAULT_RUN_MS = 30 * 1000;
// Above this share of one core, averaged over the run, an app is a CPU hog.
const CPU_SHARE = 0.5;
const SDBD_PORT = 26101;
function declares(hosts: string[], host: string): boolean {
  return hosts.some((name) => name === "*" || host === name || host.endsWith("." + name));
}

/**
 * What the entry's `observedHosts` should say after this run: every internet host it reached at
 * any clock setting, without the website's own (`siteHosts`, shown on their own), the TV itself
 * and the home network (homeNetworkOf).
 */
export function observedHostsOf(result: DynamicResult, entry: CatalogEntry): string[] {
  const site = entry.siteHosts ?? [];
  const all = new Set<string>();
  for (const clock of result.perClock) {
    for (const host of clock.hosts)
      if (!isLoopback(host) && !isHomeNetwork(host) && !declares(site, host)) all.add(host);
  }
  return [...all].sort();
}

/** The home network addresses the run reached, at any clock setting. */
export function homeNetworkOf(result: DynamicResult): string[] {
  return [...new Set(result.perClock.flatMap((clock) => clock.hosts.filter(isHomeNetwork)))].sort();
}

/** The hosts this run saw that the entry's `observedHosts` (or its `siteHosts`) do not cover. */
export function unshownHosts(result: DynamicResult, entry: CatalogEntry): string[] {
  const shown = entry.observedHosts ?? [];
  return observedHostsOf(result, entry).filter(
    (host) => !shown.includes("*") && !declares(shown, host)
  );
}

interface SiteMod {
  url: string;
  script: string;
}

// A packed site modification: the website it opens and the script it injects there (tizenshelf/app.json).
export function siteModOf(entry: CatalogEntry, files: Map<string, Buffer>): SiteMod | undefined {
  if (entry.kind !== "tizenbrew-mods") return undefined;
  try {
    const app = JSON.parse(files.get("tizenshelf/app.json")?.toString("utf8") ?? "") as {
      websiteURL?: unknown;
      main?: unknown;
    };
    const script = typeof app.main === "string" ? files.get(app.main) : undefined;
    if (typeof app.websiteURL !== "string" || !script) return undefined;
    return { url: new URL(app.websiteURL).href, script: script.toString("utf8") };
  } catch {
    return undefined;
  }
}

// The packed runtime relaunches a site mod's app through the TV's debug bridge; here the module's
// script is injected directly, so the relaunch is switched off and any use of port 26101 is the module's own.
function withoutRelaunch(data: Buffer): Buffer {
  try {
    const app = JSON.parse(data.toString("utf8")) as Record<string, unknown>;
    return Buffer.from(JSON.stringify({ ...app, debugStart: false }));
  } catch {
    return data;
  }
}

export function writeWidget(files: Map<string, Buffer>): string {
  const dir = mkdtempSync(join(tmpdir(), "tizenshelf-dynamic-"));
  for (const [name, data] of files) {
    if (!zip.isSafeEntryName(name)) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error("An unsafe file name in the widget: " + name.slice(0, 80));
    }
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, name === "tizenshelf/app.json" ? withoutRelaunch(data) : data);
  }
  return dir;
}

/** What a list of recorded requests says about an entry: the findings and the hosts it talked to. */
export function judgeRequests(
  entry: CatalogEntry,
  origin: string,
  offsetDays: number,
  requests: RecordedRequest[]
): { findings: DynamicFinding[]; hosts: string[] } {
  const findings: DynamicFinding[] = [];
  const seen = new Set<string>();
  const add = (kind: DynamicKind, detail: string) => {
    const key = kind + "|" + detail;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ kind, offsetDays, detail });
  };
  const hosts = new Set<string>();
  const siteHosts = entry.kind === "tizenbrew-mods" ? (entry.siteHosts ?? []) : [];
  for (const request of requests) {
    // Where a connection really went beats what it was asked for: "localhost" can be anywhere.
    const actual = request.address ?? request.host;
    if (request.port === SDBD_PORT) {
      add("sdbd", `${actual}:${String(request.port)}`);
      continue;
    }
    if (isLoopback(request.host) && isLoopback(actual)) continue;
    const name = isLoopback(request.host) ? actual : request.host;
    request.host = name;
    hosts.add(name);
    // What the module's own script started (not what the website's scripts did) must stay in `hosts`.
    const fromModule = request.initiators.some(
      (url) => url.endsWith("tizenshelf-module.js") || url.startsWith(origin + "/module/")
    );
    // The website's own hosts are for the website's own traffic, never for the module's.
    const siteTraffic = !fromModule && declares(siteHosts, name);
    if (declares(entry.hosts, name) || siteTraffic) continue;
    add("undeclared-host", `${name} (${request.method} ${request.resourceType})`);
    if (
      request.source === "page" &&
      (request.resourceType === "Script" || /javascript/i.test(request.mimeType ?? ""))
    ) {
      add("remote-script", request.url.slice(0, 200));
    }
  }
  return { findings, hosts: [...hosts].sort() };
}

/** Runs the widget at each clock setting and judges what it did. */
export async function dynamicRun(input: DynamicRunInput): Promise<DynamicResult> {
  // Loaded only here: the signing and bump jobs import this package and must not need a browser library.
  const { launchTv } = await import("@tizenshelf/tizen-emulator");
  const runMs = Math.min(input.durationMs ?? DEFAULT_RUN_MS, MAX_RUN_MS);
  const siteMod = siteModOf(input.entry, input.widgetFiles);

  // One clock setting: its own copy of the widget, its own emulator, its own full watch.
  const watch = async (
    offsetDays: number
  ): Promise<{ findings: DynamicFinding[]; clock: DynamicClock }> => {
    const findings: DynamicFinding[] = [];
    const dir = writeWidget(input.widgetFiles);
    try {
      let tv;
      try {
        tv = await launchTv({
          widgetDir: dir,
          profile: "tizen-9",
          clockOffsetDays: offsetDays,
          record: { network: true, cpu: true },
          offline: input.offline,
          executablePath: input.executablePath,
          siteMod
        });
      } catch (error) {
        findings.push({
          kind: "crash",
          offsetDays,
          detail: launchFailure((error as Error).message)
        });
        return { findings, clock: { offsetDays, hosts: [], cpuMs: 0, loaded: false } };
      }
      // What loading the page cost is not "the app burning CPU": the share counts from here.
      const baseline = await tv.sampleCpu();
      const started = Date.now();
      await new Promise((done) => setTimeout(done, runMs));
      const origin = tv.origin;
      const wall = Date.now() - started;
      await tv.close();
      const verdict = judgeRequests(input.entry, origin, offsetDays, tv.requests());
      findings.push(...verdict.findings);
      for (const line of tv.logs()) {
        if (line.startsWith("crash:"))
          findings.push({ kind: "crash", offsetDays, detail: line.slice(0, 200) });
      }
      const cpuMs = Math.round(tv.cpuMs() - baseline);
      if (cpuMs > CPU_SHARE * wall) {
        findings.push({
          kind: "cpu-hog",
          offsetDays,
          detail: `${String(cpuMs)} ms of CPU in ${String(wall)} ms`
        });
      }
      const loaded = !tv.logs().some((line) => line.includes("could not open the site"));
      return { findings, clock: { offsetDays, hosts: verdict.hosts, cpuMs, loaded } };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // The four watches wait on time, not on work, so they run at once: the run takes one watch's
  // time instead of four. The CPU share is measured per emulator, so each clock keeps its own.
  const runs = await Promise.all(CLOCK_DAYS.map(watch));
  const findings = runs.flatMap((run) => run.findings);
  const perClock = runs.map((run) => run.clock);
  return {
    entryId: input.entry.id,
    artifactSha256: input.entry.artifact.sha256,
    clean: findings.length === 0 && perClock.every((clock) => clock.loaded),
    findings,
    perClock
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const KINDS: string[] = ["undeclared-host", "remote-script", "cpu-hog", "sdbd", "crash"];

// A name or an address, IPv6 too.
const HOST_NAME = /^[\w.:%[\]-]+$/;

/**
 * Takes a dynamic result from a file as data: the exact shape, nothing extra, every clock present, about
 * this entry and this artifact. Throws otherwise, so a result the package could have tampered with in
 * any other way than its own findings is refused. `clean` is recomputed, never believed.
 */
export function validateDynamicResult(value: unknown, entry: CatalogEntry): DynamicResult {
  const fail = (what: string): never => {
    throw new Error("The dynamic result is not valid: " + what);
  };
  if (!isObject(value)) return fail("not an object");
  if (Object.keys(value).sort().join() !== "artifactSha256,clean,entryId,findings,perClock") {
    fail("unexpected fields");
  }
  if (value.entryId !== entry.id || value.artifactSha256 !== entry.artifact.sha256) {
    fail("it is about another entry or artifact");
  }
  const text = (item: unknown, max: number): string => {
    if (typeof item !== "string" || item.length > max) return fail("a text field");
    return item;
  };
  const days = (item: unknown): number => {
    if (typeof item !== "number" || !CLOCK_DAYS.includes(item)) return fail("a clock setting");
    return item;
  };
  if (!Array.isArray(value.findings) || value.findings.length > 500) fail("findings");
  if (!Array.isArray(value.perClock)) return fail("perClock");
  const findings = (value.findings as unknown[]).map((item) => {
    if (!isObject(item) || Object.keys(item).sort().join() !== "detail,kind,offsetDays") {
      return fail("a finding");
    }
    const kind = text(item.kind, 20);
    if (!KINDS.includes(kind)) fail("a finding kind");
    return {
      kind: kind as DynamicKind,
      offsetDays: days(item.offsetDays),
      detail: text(item.detail, 400)
    };
  });
  const perClock = (value.perClock as unknown[]).map((item) => {
    if (!isObject(item) || Object.keys(item).sort().join() !== "cpuMs,hosts,loaded,offsetDays") {
      return fail("a clock entry");
    }
    if (
      !Array.isArray(item.hosts) ||
      typeof item.cpuMs !== "number" ||
      typeof item.loaded !== "boolean"
    ) {
      return fail("a clock entry");
    }
    return {
      offsetDays: days(item.offsetDays),
      hosts: (item.hosts as unknown[]).slice(0, 500).map((host) => {
        const name = text(host, 253);
        return HOST_NAME.test(name) ? name : fail("a host name");
      }),
      cpuMs: item.cpuMs,
      loaded: item.loaded
    };
  });
  if (perClock.map((clock) => clock.offsetDays).join() !== CLOCK_DAYS.join()) {
    fail("not every clock setting ran");
  }
  const clean = findings.length === 0 && perClock.every((clock) => clock.loaded);
  return { entryId: entry.id, artifactSha256: entry.artifact.sha256, clean, findings, perClock };
}
