// SPDX-License-Identifier: GPL-3.0-only
// The install pipeline: download, verify, pack, sign, install, with the previous package kept for undo.

import * as fs from "fs";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { codedError, type CodedError } from "@tizenshelf/core/dist/errors";
import { sha256Hex, verifySha256 } from "@tizenshelf/core/dist/hash";
import {
  packModule,
  repackWgt,
  runtimeHash,
  type RuntimeFiles
} from "@tizenshelf/core/dist/packer";
import { validUntil } from "./identity-store";
import { counterOf, entryPackageId, widgetVersionFor } from "@tizenshelf/core/dist/package-id";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { uncertain, type PackageResult, type SdbOptions } from "@tizenshelf/core/dist/sdb";
import { signCheckedWgt, signFiles, signWgt } from "@tizenshelf/core/dist/sign";
import { readTarGzChecked } from "@tizenshelf/core/dist/tar";
import { checkTpkEntry, openTpk, signedTpk } from "@tizenshelf/core/dist/tpk";
import { checkArchive, inflateEntry, readZip, writeZip } from "@tizenshelf/core/dist/zip";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";
import { flushStaged, stagedSha256, stageFile, unstage } from "./stage";
import { appIdOf, tvVersionOf, type AppRecord, type AppsStore, type PreviousVersion } from "./apps";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { entryVersion, outOfDate, sameVersion, type CatalogSync } from "./catalog-sync";
import { withPackageKind } from "./community";
import {
  saysAbsent,
  trialFacts,
  trialMark,
  trialOf,
  type TrialEntry,
  type TrialFacts,
  type Trials
} from "./trials";
import {
  currentFile,
  cutRecord,
  dropKept,
  findTampered,
  forget,
  keptFile,
  purgeKept,
  reconcile,
  reconcileOne,
  sleepFor,
  unlinkQuietly,
  type Tampered
} from "./records";

export interface Job {
  kind: "install" | "update" | "undo" | "remove" | "repair";
  entryId: string;
  /** "repack": the installed version packed again with the store's new runtime, never shown. */
  reason: "user" | "quiet-hours" | "first-run" | "repair" | "phone" | "repack";
  /** The person agreed that a copy signed with another key is removed, with its data. */
  replace?: boolean;
}

export interface JobResult {
  entryId: string;
  kind: Job["kind"];
  ok: boolean;
  code?: string;
  message?: string;
}

export type Step = "download" | "verify" | "pack" | "sign" | "remove" | "install";

export interface StepEvent {
  step: Step;
  /** 0 to 100, for the download and install steps. */
  percent?: number;
}

export interface InstallerDeps {
  catalog: CatalogSync;
  apps: AppsStore;
  identity(): SigningIdentity | null;
  runtime(): RuntimeFiles;
  sdb: { packageCommand(command: string, options?: SdbOptions): Promise<PackageResult> };
  isRunning(appId: string): Promise<boolean>;
  /** The TV's own record of an installed app (`tizen.application.getAppInfo`), or null when it is not installed. */
  appInfo(appId: string): Promise<{ version?: string } | null>;
  /** Where the TV's installer can read a package (a folder every app may write to). */
  stageDir: string;
  /** `<private>/packages`, which holds current/ and kept/. */
  packagesDir: string;
  now(): Date;
  /** The rule a new app starts with (default "auto"). */
  defaultPolicy?: () => "auto" | "ask" | "manual";
  /** The app's own icon for its home-screen tile, checked against the entry's pin; null for none. */
  icon?: (entry: CatalogEntry) => Promise<Buffer | null>;
  /** The kept drawing of its letter tile, which that tile shows without an icon; null for none. */
  tile?: (entry: CatalogEntry) => Buffer | null;
  /** Records an app the TV has and the store does not know. */
  find?: (entry: CatalogEntry) => Promise<unknown>;
  /** Whether the TV's copy of an app is signed with another key than the store's own. */
  otherKey?: (appId: string) => boolean;
  /** Decides the package id of a tried app (trials.ts). */
  trialName: Trials["nameFor"];
  /** Ends an app if it runs; `false` when the TV left it running (Tizen 3.0 does). */
  endApp: (appId: string) => Promise<boolean>;
  /** Whether the person looks at the store. */
  storeInFront: () => boolean;
  /** The TV's list of installed apps, as sdbd prints it. */
  installedList?: () => Promise<string>;
  /** The TV said that it does not have this app, whose install begins now. */
  noteAbsent?: (entryId: string) => void;
  /** Whether the TV went off in this app's last install, and had said before it that it had no such app. */
  absentBeforeCut?: (entryId: string) => boolean;
  /** Free bytes on the TV's app storage; a TV that cannot say installs as before. */
  freeSpace?: () => Promise<number>;
  /** Waits (tests make it instant). */
  sleep?: (ms: number) => Promise<void>;
  /** How often and how many times to ask the TV whether an install it took has landed. */
  settleMs?: number;
  settleTries?: number;
}

/** What undo needs to install a package it has already checked. */
export interface SignedInstall {
  entryId: string;
  packageId: string;
  version: string;
  counter: number;
  signed: Buffer;
  mode: "install" | "update" | "undo" | "repair";
  /** The policy a first install gets instead of the default setting. */
  policy?: "auto" | "ask" | "manual";
  /** The runtime packed into `signed` (runtimeHash), when it is known. */
  runtime?: string;
  /** When the TV does not take the package over its copy, that copy is removed, with its data. */
  replace?: boolean;
  /** A development app or a tried one: never updated by the store, removed with the others. */
  dev?: { name: string; trial?: TrialFacts };
  /** The entry of a tried app, for the last check of its name. */
  trial?: TrialEntry;
  /** Who asked for it (closed). */
  reason?: Job["reason"];
  /** Throws CANCELLED when the job was stopped: asked last before the TV changes anything. */
  stopped?: () => void;
}

export interface Installer {
  /** install, update and remove; the queue calls this. `cancel` stops it until the TV has the package. */
  run(job: Job, report: (event: StepEvent) => void, cancel?: Promise<unknown>): Promise<JobResult>;
  /** Installs a signed package and does the bookkeeping of `mode`. */
  installSigned(input: SignedInstall, report: (event: StepEvent) => void): Promise<void>;
  /** Marks installs the TV never finished as installed or gone, by asking the TV. */
  reconcile(): Promise<void>;
  /** Managed apps the TV reports at a lower or unknown version than the store recorded. */
  findTampered(): Promise<Tampered[]>;
  /** Deletes kept packages past their expiry. */
  purgeKept(): void;
  currentFile(packageId: string): string;
  keptFile(packageId: string): string;
}

export const KEEP_DAYS = 7;
const PACKAGE_TIMEOUT_MS = 180000;
const PERCENT = /installing\[(\d+)\]/g;

function failure(job: Job, error: unknown): JobResult {
  const coded = error as Partial<CodedError>;
  return {
    entryId: job.entryId,
    kind: job.kind,
    ok: false,
    code: typeof coded.code === "string" ? coded.code : "INSTALL_FAILED",
    message: typeof coded.message === "string" ? coded.message : "The install failed"
  };
}

/** The files of a widget archive, by name, once the archive is known to be safe. */
export function unzipWidget(data: Buffer): Promise<Map<string, Buffer>> {
  return checkArchive(data).then(function () {
    const files = new Map<string, Buffer>();
    readZip(data).forEach(function (entry) {
      if (!entry.directory) files.set(entry.name, inflateEntry(entry));
    });
    return files;
  });
}

function toArchive(files: Map<string, Buffer>): Buffer {
  const inputs: { name: string; data: Buffer }[] = [];
  files.forEach(function (data, name) {
    inputs.push({ name: name, data: data });
  });
  return writeZip(inputs);
}

/**
 * The widget archive with its config.xml version replaced (the signatures are made again
 * afterwards). A native app keeps its author's version.
 */
export function withVersion(archive: Buffer, version: string): Promise<Buffer> {
  if (signedTpk(archive)) return Promise.resolve(archive);
  return unzipWidget(archive).then(function (files) {
    const config = files.get("config.xml");
    if (!config) throw codedError("HASH_MISMATCH", "The package has no config.xml");
    const text = config.toString("utf8");
    const pattern = /(<widget\b[^>]*\sversion=")[^"]*(")/;
    if (!pattern.test(text)) throw codedError("HASH_MISMATCH", "The package has no widget version");
    files.set(
      "config.xml",
      fromString(
        text.replace(pattern, function (_all, a, b) {
          return String(a) + version + String(b);
        })
      )
    );
    return toArchive(files);
  });
}

/** The application id the packed app will have: a widget keeps its own name after the store's package id. */
function packedAppId(entry: CatalogEntry, packageId: string, files: Map<string, Buffer>): string {
  const config = entry.kind === "wgt" ? files.get("config.xml") : undefined;
  const read = config ? readConfigXml(config.toString("utf8")) : undefined;
  const name = read?.appId ? read.appId.slice(read.packageId.length) : ".App";
  return packageId + name;
}

interface SignedApp {
  packageId: string;
  appId?: string;
  /** The version of a native app. */
  tpk?: string;
}

/** What a signed package's manifest says it is; undefined without one. */
function appIn(signed: Buffer): SignedApp | undefined {
  const native = signedTpk(signed);
  if (native) return { packageId: native.packageId, appId: native.appId, tpk: native.version };
  // the package was read whole when it was signed: it reads again
  const config = readZip(signed).find(function (entry) {
    return entry.name === "config.xml";
  });
  return config ? readConfigXml(inflateEntry(config).toString("utf8")) : undefined;
}

/**
 * Downloads `entry`'s package, telling `report` how far it is in percent of the signed size: from
 * 0, then each time it moved 2 % or more, so a large package does not flood the page. The package
 * is held in memory only: a cancelled download leaves no file.
 */
export function download(
  catalog: Pick<CatalogSync, "artifact">,
  entry: CatalogEntry,
  report: (event: StepEvent) => void,
  cancel?: Promise<unknown>
): Promise<Buffer> {
  let shown = 0;
  report({ step: "download", percent: 0 });
  return catalog.artifact(
    entry,
    function (received) {
      // A body longer than the signed size fails the size check after; the bar stops at 100.
      const percent = Math.min(
        100,
        Math.floor((received * 100) / Math.max(1, entry.artifact.size))
      );
      if (percent >= shown + 2) {
        shown = percent;
        report({ step: "download", percent: percent });
      }
    },
    cancel
  );
}

type Report = (event: StepEvent) => void;

/** A coded error as a rejected promise (the checks below throw them). */
function rejected(error: unknown): Promise<never> {
  const coded = error as Error;
  return Promise.reject(coded);
}

function signingIdentity(d: InstallerDeps): SigningIdentity {
  const identity = d.identity();
  if (!identity) throw codedError("NO_IDENTITY", "The TV has no certificate to sign apps with yet");
  return identity;
}

/** Whether the certificate that the store signs with has run out. */
function certificateEnded(d: InstallerDeps): boolean {
  const identity = d.identity();
  const end = identity && validUntil(identity);
  return !!end && end.getTime() <= d.now().getTime();
}

/** After a timeout or a cut connection the TV may still be installing: ask until it lands or the time is up. */
function waitUntilLanded(
  d: InstallerDeps,
  appId: string,
  version: string,
  tries: number
): Promise<boolean> {
  if (tries <= 0) return Promise.resolve(false);
  const askAgain = function (): Promise<boolean> {
    return (d.sleep ?? sleepFor)(d.settleMs ?? 5000).then(function () {
      return waitUntilLanded(d, appId, version, tries - 1);
    });
  };
  return d.appInfo(appId).then(function (info) {
    return info?.version === version ? true : askAgain();
  }, askAgain);
}

function firstPolicy(d: InstallerDeps, input: SignedInstall): "auto" | "ask" | "manual" {
  return input.policy ?? (d.defaultPolicy ? d.defaultPolicy() : "auto");
}

/** The record while an install runs: the version before it, and the one being installed as `next`. */
function installingRecord(d: InstallerDeps, input: SignedInstall, before: AppRecord | null) {
  const record: AppRecord = {
    entryId: input.entryId,
    packageId: input.packageId,
    version: before ? before.version : "",
    counter: before ? before.counter : 0,
    status: "installing",
    policy: before ? before.policy : firstPolicy(d, input),
    installedAt: before ? before.installedAt : d.now().toISOString(),
    next: { version: input.version, counter: input.counter }
  };
  const app = appIn(input.signed);
  const appId = app?.appId ?? before?.appId;
  if (appId !== undefined) record.appId = appId;
  if (record.next && input.dev?.trial) record.next.low = true;
  if (record.next && app?.tpk !== undefined) record.next.tpk = app.tpk;
  markDev(record, before?.dev ? { name: before.name ?? "", trial: before.trial } : input.dev);
  if (before) keepFacts(record, before);
  return record;
}

/** What stays true of the installed app while another version of it is on its way. */
function keepFacts(record: AppRecord, before: AppRecord): void {
  if (before.low) record.low = true;
  if (before.tpk !== undefined) record.tpk = before.tpk;
  if (before.sha256 !== undefined) record.sha256 = before.sha256;
  if (before.previous) record.previous = before.previous;
  if (before.otherKey) record.otherKey = true;
  if (before.cut) record.cut = before.cut;
  if (before.broken) record.broken = true;
  if (before.upkeep) record.upkeep = before.upkeep;
}

function markDev(record: AppRecord, dev: SignedInstall["dev"]): void {
  if (!dev) return;
  record.dev = true;
  record.name = dev.name;
  record.policy = "manual";
  if (dev.trial) record.trial = dev.trial;
}

/** Fails when another app that the store installed has the package's name. */
function checkHolder(d: InstallerDeps, entryId: string, packageId: string): void {
  const holder = d.apps.list().find(function (record) {
    return record.packageId === packageId && record.entryId !== entryId;
  });
  if (!holder) return;
  throw holder.trial
    ? codedError("TRIAL_HOLDS_NAME", "An app that you try has that name: remove it first")
    : codedError("PACKAGE_NAME_TAKEN", "Another app has that name");
}

/**
 * The last look before the TV gets the package. The TV replaces any app that has the package's
 * name, so the name is read from the signed package itself, and a tried app's is decided again.
 */
function checkName(d: InstallerDeps, input: SignedInstall, before: AppRecord | null) {
  if (appIn(input.signed)?.packageId !== input.packageId) {
    throw codedError("PACKAGE_NAME_TAKEN", "The package has another name than the store gave it");
  }
  checkHolder(d, input.entryId, input.packageId);
  if (!input.trial) return Promise.resolve();
  return d.trialName(input.trial, before).then(function (name) {
    if (name !== input.packageId) {
      throw codedError("TRIAL_NAME_TAKEN", "Another app on this TV has that name");
    }
  });
}

/** Reads the TV installer's percent lines ("installing[42]") as they come. */
function installProgress(report: Report): (text: string) => void {
  let seen = "";
  return function (text) {
    seen += text;
    const found = seen.match(PERCENT);
    if (!found) return;
    const last = /\[(\d+)\]/.exec(found[found.length - 1]);
    if (last) report({ step: "install", percent: Math.min(100, Number(last[1])) });
    seen = seen.slice(seen.lastIndexOf("installing["));
  };
}

// Of a package signed with another key Tizen 4.0 says "install failed[118012]", as of any
// certificate, and Tizen 3.0 "install failed[118]", as of any fault. There the TV's copy decides.
const UNCLEAR_REFUSAL = /install failed\s*\[\s*118(?:012)?\s*\]/i;

/** Resolves once the TV's answer says the package is installed; rejects with its reason. */
function confirmInstall(
  d: InstallerDeps,
  result: PackageResult,
  started: AppRecord
): Promise<void> {
  if (result.ok) return Promise.resolve();
  if (!uncertain(result)) {
    return rejected(
      codedError(result.code ?? "INSTALL_FAILED", result.line || "The TV refused the install")
    );
  }
  const next = started.next;
  // (a native app that comes with the version of the one before it never shows that it is in)
  const tells = next !== undefined && (next.tpk === undefined || next.tpk !== started.tpk);
  // The TV took the package and went quiet: it may still be installing. Keep the record
  // and the staged file, and wait for the version to show up before anything else runs.
  const landed = tells
    ? waitUntilLanded(d, appIdOf(started), tvVersionOf(next), d.settleTries ?? 120)
    : Promise.resolve(false);
  return landed.then(function (done) {
    // Its own code, not the connection's: SDB_CLOSED alone means the TV refused the
    // store's connection (the Host PC IP), and this TV took the package.
    if (!done) {
      throw codedError(
        "INSTALL_UNCONFIRMED",
        "The TV took the package but did not confirm the install"
      );
    }
  });
}

/** A check that throws CANCELLED once `cancel` has resolved. */
function stopper(cancel: Promise<unknown>): () => void {
  let stopped = false;
  void cancel.then(function () {
    stopped = true;
  });
  return function () {
    if (stopped) throw codedError("CANCELLED", "The job was stopped");
  };
}

/** Whether the TV says that nothing of the package is installed; false when it does not say. */
function notOnTv(d: InstallerDeps, appId: string, packageId: string): Promise<boolean> {
  if (!d.installedList) return Promise.resolve(false);
  return Promise.all([d.appInfo(appId), d.installedList()]).then(
    function (answers) {
      return answers[0] === null && saysAbsent(answers[1], packageId);
    },
    function () {
      return false;
    }
  );
}

function installSigned(d: InstallerDeps, input: SignedInstall, report: Report): Promise<void> {
  const before = d.apps.get(input.entryId);
  let started = installingRecord(d, input, before);
  d.apps.put(started);
  const digest = sha256Hex(input.signed);
  let staged: string | null = null;
  let onlyLeftovers = false;
  const unstageAny = function (): void {
    if (staged !== null) unstage(staged);
  };
  const put = function (): Promise<void> {
    report({ step: "install", percent: 0 });
    return d.sdb
      .packageCommand("0 vd_appinstall " + input.packageId + " " + String(staged), {
        timeoutMs: PACKAGE_TIMEOUT_MS,
        onOutput: installProgress(report)
      })
      .then(function (result) {
        return confirmInstall(d, result, started);
      });
  };
  const fail = function (error: unknown): Promise<never> {
    unstageAny();
    // Whatever the TV says, its own record decides what is installed now.
    const rethrow = function (): never {
      const record = d.apps.get(input.entryId);
      if (
        record &&
        !record.cut &&
        (error as Partial<CodedError>).code === "INSTALL_REFUSED_AUTHOR"
      ) {
        d.apps.put({ ...record, otherKey: true });
      }
      throw error;
    };
    return reconcileOne(d, started).then(rethrow, rethrow);
  };
  return Promise.resolve()
    .then(function () {
      // The staging folder is writable by other apps: random name, exclusive create, and one
      // more check of the content right before the install.
      staged = stageFile(d.stageDir, input.signed, started.next?.tpk === undefined ? "wgt" : "tpk");
      if (stagedSha256(staged) !== digest) {
        throw codedError("HASH_MISMATCH", "The staged package was changed on disk");
      }
      return checkName(d, input, before);
    })
    .then(function () {
      return flushStaged(String(staged));
    })
    .then(function () {
      // The TV may list the new version before its files are on the disk. When the power goes then,
      // the next start puts this package in again, without the network.
      const { signed, runtime } = input;
      started = {
        ...started,
        staged: { file: String(staged), size: signed.length, sha256: digest, runtime: runtime }
      };
      d.apps.put(started);
    })
    .then(function () {
      // The TV closes an app that it installs over, and this one may have been opened meanwhile.
      return before
        ? closed(d, appIdOf(before), { reason: input.reason, dev: before.dev })
        : undefined;
    })
    .then(function () {
      // (without a counter: the TV removed the app for the person's yes)
      if (before?.counter) return undefined;
      return notOnTv(d, appIdOf(started), input.packageId).then(function (absent) {
        onlyLeftovers = absent && d.absentBeforeCut?.(input.entryId) === true;
        if (absent) d.noteAbsent?.(input.entryId);
      });
    })
    .then(function () {
      input.stopped?.();
      return put();
    })
    .then(undefined, function (error: unknown) {
      // The person agreed to lose the old copy. It goes only when the TV will not take the new one
      // over it for its key, and not for a certificate that the TV would refuse next.
      const { code, message } = error as Partial<CodedError>;
      const refused =
        code === "INSTALL_REFUSED_AUTHOR" ||
        (before !== null && UNCLEAR_REFUSAL.test(message ?? "") && signedByOther(d, before));
      if (input.replace !== true || !refused) throw error;
      if (certificateEnded(d)) {
        throw codedError("INSTALL_REFUSED_CERT", "The store's certificate has run out");
      }
      report({ step: "remove" });
      return uninstall(d, started)
        .then(function () {
          // Until the new one is in, the app is not on the TV: told at the next start too.
          const gone: AppRecord = { ...cutRecord(started), cut: "update" };
          d.apps.put({ ...(started.dev ? started : gone), counter: 0 });
          d.noteAbsent?.(input.entryId);
        })
        .then(put);
    })
    .then(function () {
      // The TV keeps the empty files of an install that was cut off, also under the next one. Only
      // an uninstall deletes them, and it needs an installed app. It deletes the app's data too:
      // never where the app may have been on the TV before.
      if (!onlyLeftovers) return undefined;
      return uninstall(d, started).then(put);
    })
    .then(function () {
      unstageAny();
      report({ step: "install", percent: 100 });
      commit(d, input, digest, before);
    }, fail);
}

/** Writes a file; false when it cannot (a full disk), leaving nothing behind. */
function writeQuietly(file: string, data: Buffer): boolean {
  try {
    fs.writeFileSync(file, data);
    return true;
  } catch {
    unlinkQuietly(file);
    return false;
  }
}

/** The version an install can be undone to, moving the current package to kept/ for an update. */
function previousAfter(
  d: InstallerDeps,
  input: SignedInstall,
  before: AppRecord | null
): PreviousVersion | undefined {
  const current = currentFile(d, input.packageId);
  const kept = keptFile(d, input.packageId);
  const previousSha = before ? before.sha256 : undefined;
  // (nothing of a tried app can be undone to: the catalog cannot say whether that version is good)
  if (
    input.mode === "update" &&
    !input.dev &&
    before &&
    previousSha !== undefined &&
    fs.existsSync(current)
  ) {
    unlinkQuietly(kept);
    fs.renameSync(current, kept);
    return {
      version: before.version,
      counter: before.counter,
      sha256: previousSha,
      expires: new Date(d.now().getTime() + KEEP_DAYS * 86400000).toISOString()
    };
  }
  // The same version again: what can be undone to stays.
  if (input.mode === "repair" && before?.previous) return before.previous;
  // A first install, a reinstall and an undo leave nothing to undo to.
  unlinkQuietly(kept);
  return undefined;
}

/** Moves the files and the record to what a finished install means. */
function commit(
  d: InstallerDeps,
  input: SignedInstall,
  digest: string,
  before: AppRecord | null
): void {
  makeFolders(d.packagesDir + "/current");
  makeFolders(d.packagesDir + "/kept");
  const record: AppRecord = {
    entryId: input.entryId,
    packageId: input.packageId,
    version: input.version,
    counter: input.counter,
    status: "installed",
    policy: before ? before.policy : firstPolicy(d, input),
    installedAt: d.now().toISOString(),
    sha256: digest
  };
  const app = appIn(input.signed);
  const appId = app?.appId ?? before?.appId;
  if (appId !== undefined) record.appId = appId;
  if (app?.tpk !== undefined) record.tpk = app.tpk;
  markDev(record, input.dev);
  if (input.dev?.trial) record.low = true;
  if (input.runtime !== undefined) record.runtime = input.runtime;
  if (before?.upkeep) record.upkeep = before.upkeep;
  // An undone version is not offered again (and not re-applied in quiet hours) until another comes.
  if (input.mode === "undo" && before) record.skip = before.version;
  const current = currentFile(d, input.packageId);
  // The TV has the new version already: a copy that cannot be saved (a full disk) costs the
  // repair of this version, never the install. It is written before anything is moved.
  const fresh = current + ".new";
  const saved = writeQuietly(fresh, input.signed);
  const previous = previousAfter(d, input, before);
  if (previous) record.previous = previous;
  if (saved) {
    fs.renameSync(fresh, current);
  } else {
    unlinkQuietly(current);
    delete record.sha256;
  }
  d.apps.put(record);
}

/**
 * The install counter of a first install. Without a record the TV may still have the app, from
 * before the store was reinstalled: the package must count on from that one. A TV that cannot be
 * asked decides by itself.
 */
function firstCounter(
  d: InstallerDeps,
  appId: string,
  trial: boolean,
  native = false
): Promise<number> {
  return d
    .appInfo(appId)
    .then(undefined, function () {
      return null;
    })
    .then(function (info) {
      if (!info) return 1;
      // (a native app has its author's version: the TV compares the certificates)
      if (native) return appClosed(d, appId, 1);
      const there = counterOf(info.version ?? "", trial);
      if (there === null) {
        throw codedError("INSTALL_REFUSED_AUTHOR", "The TV has this app from somewhere else");
      }
      return appClosed(d, appId, there + 1);
    });
}

function appClosed(d: InstallerDeps, appId: string, counter: number): Promise<number> {
  return d.isRunning(appId).then(function (open) {
    if (open) throw codedError("BUSY_APP_RUNNING", "Close the app first");
    return counter;
  });
}

/** Tizen reports 0 free bytes for anything below about this, and still installs a small app there. */
const LEAST_REPORTED = 100 * 1024 * 1024;

/**
 * Fails before the download when the TV has too little room for the package, its staged copy
 * and the kept one, also without the copies kept for an undo, which go first. A TV that cannot
 * say goes on: staging still fails on a full disk, with the same sentence.
 */
function roomFor(d: InstallerDeps, size: number): Promise<void> {
  if (!d.freeSpace) return Promise.resolve();
  return d
    .freeSpace()
    .then(undefined, function () {
      return Infinity;
    })
    .then(function (reported) {
      const free = reported === 0 ? LEAST_REPORTED : reported;
      if (free >= 3 * size) return undefined;
      if (dropKept(d, 3 * size - free)) return roomFor(d, size);
      throw codedError("INSTALL_STAGING_FAILED", "The TV has too little free space");
    });
}

/** The module or widget packed for the TV under the store's package id, with its icon. */
function pack(
  d: InstallerDeps,
  entry: CatalogEntry,
  packageId: string,
  files: Map<string, Buffer>,
  counter: number
): Promise<{ packed: Map<string, Buffer>; runtime: string }> {
  const icon = entry.kind === "wgt" || !d.icon ? Promise.resolve(null) : d.icon(entry);
  return icon.then(function (image) {
    const runtime = d.runtime();
    const trial = trialOf(entry);
    const kind = withPackageKind(entry, files);
    const input = {
      entry: trial ? { ...kind, id: trial.trial.id } : kind,
      packageId: packageId,
      trial: trial && trialMark(trial),
      files: files,
      counter: counter,
      runtime: runtime,
      icon: image ?? undefined,
      tile: (!image && d.tile?.(entry)) || undefined
    };
    const packed = entry.kind === "wgt" ? repackWgt(input) : packModule(input);
    return { packed: packed, runtime: runtimeHash(runtime) };
  });
}

interface Built {
  signed: Buffer;
  counter: number;
  runtime?: string;
}

/** Signs a native app as its author made it, once it is what the signed entry says. */
function buildNative(
  d: InstallerDeps,
  entry: CatalogEntry,
  data: Buffer,
  before: AppRecord | null,
  identity: SigningIdentity,
  report: Report
): Promise<Built> {
  return openTpk(data).then(function (facts) {
    checkTpkEntry(entry, facts);
    const counted = before?.counter
      ? Promise.resolve(before.counter + 1)
      : firstCounter(d, facts.appId, false, true);
    return counted.then(function (counter) {
      report({ step: "sign" });
      return { signed: signWgt(data, identity), counter: counter };
    });
  });
}

/** Download, verify, pack and sign: the package to install, and its install counter. */
function build(
  d: InstallerDeps,
  entry: CatalogEntry,
  packageId: string,
  before: AppRecord | null,
  identity: SigningIdentity,
  report: Report,
  cancel?: Promise<unknown>
): Promise<Built> {
  return download(d.catalog, entry, report, cancel).then(function (data): Promise<Built> {
    report({ step: "verify" });
    verifySha256(data, entry.artifact.sha256);
    if (entry.kind === "tpk") return buildNative(d, entry, data, before, identity, report);
    report({ step: "pack" });
    const unpacked = entry.kind === "wgt" ? unzipWidget(data) : readTarGzChecked(data);
    return unpacked.then(function (files) {
      const counted = before?.counter
        ? Promise.resolve(before.counter + 1)
        : firstCounter(d, packedAppId(entry, packageId, files), trialOf(entry) !== undefined);
      return counted.then(function (counter) {
        return pack(d, entry, packageId, files, counter).then(function (result) {
          report({ step: "sign" });
          // The packed files are the store's own, in memory: signed as they are, not zipped,
          // checked and unzipped again first.
          return {
            signed: signFiles(result.packed, identity),
            counter: counter,
            runtime: result.runtime
          };
        });
      });
    });
  });
}

/**
 * Resolves once the app may be replaced or removed. An app that the person left in the background
 * is ended for what they ask of the store in front of them, and so is a development app; any other
 * is theirs to close. One that Tizen 3.0 left running is ended by the TV's own installer.
 */
export function closed(
  d: Pick<InstallerDeps, "endApp" | "isRunning" | "storeInFront">,
  appId: string,
  by: { reason?: Job["reason"]; dev?: boolean }
): Promise<unknown> {
  if (by.dev || (by.reason === "user" && d.storeInFront())) return d.endApp(appId);
  return d.isRunning(appId).then(function (runs) {
    if (runs) throw codedError("BUSY_APP_RUNNING", "The app is open");
  });
}

/** The entry to install and the record it replaces; throws why it cannot be installed. */
function checkInstall(
  d: InstallerDeps,
  job: Job
): { entry: CatalogEntry; before: AppRecord | null } {
  // Community rows are installable only for a first install: they are never updated by the store.
  const entry = d.catalog.installable(job.entryId, job.kind === "install");
  if (!entry) throw codedError("UNKNOWN_ENTRY", "The catalog has no such app");
  if (!d.catalog.usable()) {
    throw outOfDate(d.catalog, "The catalog is out of date: connect the TV to the internet first");
  }
  const before = d.apps.get(job.entryId);
  if (job.kind === "update" && !before) {
    throw codedError("NOT_INSTALLED", "That app is not installed");
  }
  if (job.kind === "install" && before && !before.cut) {
    throw codedError("JOB_RUNNING", "That app is already installed");
  }
  // The version that is on the TV may be packed again: it is there already.
  const needs = d.catalog.refuses(entry);
  if (needs && !(before && sameVersion(entryVersion(entry), before.version))) {
    throw needs.tizen === null
      ? codedError("NO_FILE_FOR_TV", "The app has no file for this TV's Tizen version")
      : codedError("NEEDS_TIZEN", "The app needs a TV with Tizen " + needs.tizen + " or newer");
  }
  if (!trialOf(entry)) checkHolder(d, entry.id, entryPackageId(entry));
  // A native app that comes under another name would stand beside the old one, which nobody removes.
  const native = entry.kind === "tpk" || before?.tpk !== undefined;
  if (native && before?.counter && before.packageId !== entryPackageId(entry)) {
    throw codedError("PACKAGE_NAME_TAKEN", "The app has another name now: remove it first");
  }
  // A repack packs the version installed: the author's newer one waits for the person's rule. (Of an
  // app found on the TV nobody knows the version: repackDue asked for its rule.)
  const packed = before?.version ?? "";
  if (job.reason === "repack" && packed !== "" && !sameVersion(entryVersion(entry), packed)) {
    throw codedError("REPACK_STALE", "The catalog offers another version now");
  }
  return { entry: entry, before: before };
}

/** Whether the TV would refuse an update for its key: asked of the TV, and kept in the record. */
function signedByOther(d: InstallerDeps, record: AppRecord): boolean {
  if (record.otherKey) return true;
  if (!d.otherKey?.(appIdOf(record))) return false;
  d.apps.put({ ...record, otherKey: true });
  return true;
}

function install(
  d: InstallerDeps,
  job: Job,
  report: Report,
  cancel?: Promise<unknown>
): Promise<void> {
  let checked: { entry: CatalogEntry; before: AppRecord | null };
  try {
    checked = checkInstall(d, job);
  } catch (error) {
    return rejected(error);
  }
  const entry = checked.entry;
  const looked = checked.before || !d.find ? Promise.resolve() : d.find(entry); // one an earlier store installed
  return looked.then(function () {
    const before = d.apps.get(entry.id);
    const running = before
      ? closed(d, appIdOf(before), { reason: job.reason, dev: before.dev })
      : Promise.resolve();
    const trial = trialOf(entry);
    const named = running.then(function () {
      return trial ? d.trialName(trial, before) : entryPackageId(entry);
    });
    return named.then(function (packageId) {
      const other = before !== null && signedByOther(d, before);
      if (other && job.replace !== true) {
        throw codedError("INSTALL_REFUSED_AUTHOR", "The TV's copy is signed with another key");
      }
      // Asked before the download: a missing certificate costs no download.
      const identity = signingIdentity(d);
      return roomFor(d, entry.artifact.size)
        .then(function () {
          return build(d, entry, packageId, before, identity, report, cancel);
        })
        .then(function (built) {
          return installSigned(
            d,
            {
              entryId: entry.id,
              packageId: packageId,
              version: entryVersion(entry),
              counter: built.counter,
              signed: built.signed,
              // a repack is the same version again: what can be undone to stays
              mode:
                job.reason === "repack" ? "repair" : job.kind === "update" ? "update" : "install",
              // Nobody reviewed a community app: its updates are only ever offered, never applied quietly.
              policy: entry.badge === "community" ? "ask" : undefined,
              replace: other,
              runtime: built.runtime,
              dev: trial && { name: entry.name, trial: trialFacts(trial) },
              trial: trial,
              reason: job.reason,
              stopped: cancel && stopper(cancel)
            },
            report
          );
        });
    });
  });
}

const NATIVE_REMOVAL_TIMEOUT_MS = 30000;
const NATIVE_REMOVAL_LOOKS = 6;

function uninstall(d: InstallerDeps, record: AppRecord): Promise<void> {
  const native = (record.next ?? record).tpk !== undefined;
  const command = native ? "0 appuninstall " : "0 vd_appuninstall ";
  return d.sdb
    .packageCommand(command + record.packageId, {
      timeoutMs: native ? NATIVE_REMOVAL_TIMEOUT_MS : PACKAGE_TIMEOUT_MS
    })
    .then(function (result) {
      if (result.ok) return undefined;
      // Tizen 10 now and then removes a native app and says nothing.
      if (native && uncertain(result)) return waitUntilGone(d, record, NATIVE_REMOVAL_LOOKS);
      throw codedError(result.code ?? "UNINSTALL_FAILED", result.line || "The TV refused");
    });
}

function waitUntilGone(d: InstallerDeps, record: AppRecord, looks: number): Promise<void> {
  return d.appInfo(appIdOf(record)).then(function (info) {
    if (info === null) return undefined;
    if (looks <= 1) throw codedError("UNINSTALL_FAILED", "The TV still has the app");
    return (d.sleep ?? sleepFor)(d.settleMs ?? 5000).then(function () {
      return waitUntilGone(d, record, looks - 1);
    });
  });
}

function remove(d: InstallerDeps, job: Job): Promise<void> {
  const before = d.apps.get(job.entryId);
  if (!before) return rejected(codedError("NOT_INSTALLED", "That app is not installed"));
  return closed(d, appIdOf(before), { reason: job.reason, dev: before.dev })
    .then(function () {
      return d.appInfo(appIdOf(before));
    })
    .then(function (info) {
      // Already uninstalled from the TV's own menu: nothing to uninstall, only the record to drop.
      return info === null ? undefined : uninstall(d, before);
    })
    .then(function () {
      forget(d, before);
    });
}

/** The signed package the store kept of the installed version, checked against the record. */
function readKeptCopy(d: InstallerDeps, record: AppRecord, sha: string): Buffer {
  let kept: Buffer;
  try {
    kept = fs.readFileSync(currentFile(d, record.packageId));
  } catch {
    throw codedError("HASH_MISMATCH", "The store's copy of the package is missing");
  }
  if (sha256Hex(kept) !== sha) {
    throw codedError("HASH_MISMATCH", "The store's copy of the package was changed on disk");
  }
  // A copy the catalog has since withdrawn is flagged, not put back, also when its app is gone from it.
  if (d.catalog.withdrawn(record.entryId, record.version) !== null) {
    throw codedError("UNDO_REVOKED", "That version has been withdrawn: update the app instead");
  }
  return kept;
}

/** Installs the recorded version again from the signed package the store kept, for the next counter. */
function repair(d: InstallerDeps, job: Job, report: Report): Promise<void> {
  const record = d.apps.get(job.entryId);
  const sha = record?.sha256;
  if (record?.status !== "installed" || sha === undefined) {
    return rejected(codedError("NOT_INSTALLED", "There is nothing recorded to reinstall"));
  }
  return d.isRunning(appIdOf(record)).then(function (busy) {
    if (busy) throw codedError("BUSY_APP_RUNNING", "Close the app first");
    const identity = signingIdentity(d);
    const kept = readKeptCopy(d, record, sha);
    const counter = record.counter + 1;
    report({ step: "sign" });
    return withVersion(kept, widgetVersionFor(counter, record.trial !== undefined))
      .then(function (archive) {
        return signCheckedWgt(archive, identity);
      })
      .then(function (signed) {
        const again: SignedInstall = {
          entryId: record.entryId,
          packageId: record.packageId,
          version: record.version,
          counter: counter,
          signed: signed,
          mode: "repair",
          // the kept package again: the runtime it was packed with
          runtime: record.runtime,
          dev: record.dev ? { name: record.name ?? "", trial: record.trial } : undefined
        };
        return installSigned(d, again, report);
      });
  });
}

const RUNS: Record<
  Job["kind"],
  (d: InstallerDeps, job: Job, report: Report, cancel?: Promise<unknown>) => Promise<void>
> = {
  install: install,
  update: install,
  remove: remove,
  repair: repair,
  undo: function () {
    return rejected(codedError("UNSUPPORTED", "Undo runs through its own module"));
  }
};

export function createInstaller(deps: InstallerDeps): Installer {
  return {
    run: function (job, report, cancel) {
      return RUNS[job.kind](deps, job, report, cancel).then(
        function () {
          return { entryId: job.entryId, kind: job.kind, ok: true };
        },
        function (error: unknown) {
          return failure(job, error);
        }
      );
    },
    installSigned: function (input, report) {
      return installSigned(deps, input, report);
    },
    reconcile: function () {
      return reconcile(deps);
    },
    findTampered: function () {
      return findTampered(deps);
    },
    purgeKept: function () {
      purgeKept(deps);
    },
    currentFile: function (packageId) {
      return currentFile(deps, packageId);
    },
    keptFile: function (packageId) {
      return keptFile(deps, packageId);
    }
  };
}
