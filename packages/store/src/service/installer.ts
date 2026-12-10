// SPDX-License-Identifier: GPL-3.0-only
// The install pipeline: download, verify, pack, sign, install, with the previous package kept for undo.

import * as fs from "fs";
import type { CatalogEntry } from "@tizenshelf/core/dist/catalog";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { codedError, type CodedError } from "@tizenshelf/core/dist/errors";
import { sha256Hex, verifySha256 } from "@tizenshelf/core/dist/hash";
import { packModule, repackWgt, type RuntimeFiles } from "@tizenshelf/core/dist/packer";
import { counterOf, packageIdFor, widgetVersionFor } from "@tizenshelf/core/dist/package-id";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import type { PackageResult, SdbOptions } from "@tizenshelf/core/dist/sdb";
import { signCheckedWgt, signFiles } from "@tizenshelf/core/dist/sign";
import { readTarGzChecked } from "@tizenshelf/core/dist/tar";
import { checkArchive, inflateEntry, readZip, writeZip } from "@tizenshelf/core/dist/zip";
import { makeFolders } from "@tizenshelf/runtime/build/service/files";
import { stageFile, unstage } from "./stage";
import { appIdOf, type AppRecord, type AppsStore } from "./apps";
import { readConfigXml } from "@tizenshelf/core/dist/config-xml";
import { entryVersion, type CatalogSync } from "./catalog-sync";
import { withPackageKind } from "./community";

export interface Job {
  kind: "install" | "update" | "undo" | "remove" | "repair";
  entryId: string;
  reason: "user" | "quiet-hours" | "first-run" | "repair" | "phone";
}

export interface JobResult {
  entryId: string;
  kind: Job["kind"];
  ok: boolean;
  code?: string;
  message?: string;
}

export type Step = "download" | "verify" | "pack" | "sign" | "install";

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
  /** The app's own icon for its home-screen tile, checked against the entry's pin; null for the mark. */
  icon?: (entry: CatalogEntry) => Promise<Buffer | null>;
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
}

export interface Installer {
  /** install, update and remove; the queue calls this. */
  run(job: Job, report: (event: StepEvent) => void): Promise<JobResult>;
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

export interface Tampered {
  entryId: string;
  expected: string;
  found: string;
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

function unlinkQuietly(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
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

export function toArchive(files: Map<string, Buffer>): Buffer {
  const inputs: { name: string; data: Buffer }[] = [];
  files.forEach(function (data, name) {
    inputs.push({ name: name, data: data });
  });
  return writeZip(inputs);
}

/** The widget archive with its config.xml version replaced (the signatures are made again afterwards). */
export function withVersion(archive: Buffer, version: string): Promise<Buffer> {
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

function parseVersion(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Whether the TV's version is lower than the expected one, or not a version at all. */
function lowerOrUnknown(found: string, expected: string): boolean {
  const have = parseVersion(found);
  const want = parseVersion(expected);
  if (!have || !want) return true;
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== want[i]) return have[i] < want[i];
  }
  return false;
}

/** The application id the packed app will have: a widget keeps its own name after the store's package id. */
function packedAppId(entry: CatalogEntry, files: Map<string, Buffer>): string {
  const config = entry.kind === "wgt" ? files.get("config.xml") : undefined;
  const read = config ? readConfigXml(config.toString("utf8")) : undefined;
  const name = read?.appId ? read.appId.slice(read.packageId.length) : ".App";
  return packageIdFor(entry.id) + name;
}

/** The application id in a signed package's config.xml; undefined without one. */
function appIdIn(signed: Buffer): string | undefined {
  // the package was read whole when it was signed: it reads again
  const config = readZip(signed).find(function (entry) {
    return entry.name === "config.xml";
  });
  return config ? readConfigXml(inflateEntry(config).toString("utf8")).appId : undefined;
}

/**
 * Downloads `entry`'s package, telling `report` how far it is in percent of the signed size: from
 * 0, then each time it moved 2 % or more, so a large package does not flood the page.
 */
export function download(
  catalog: Pick<CatalogSync, "artifact">,
  entry: CatalogEntry,
  report: (event: StepEvent) => void
): Promise<Buffer> {
  let shown = 0;
  report({ step: "download", percent: 0 });
  return catalog.artifact(entry, function (received) {
    // A body longer than the signed size fails the size check after; the bar stops at 100.
    const percent = Math.min(100, Math.floor((received * 100) / Math.max(1, entry.artifact.size)));
    if (percent >= shown + 2) {
      shown = percent;
      report({ step: "download", percent: percent });
    }
  });
}

export function createInstaller(deps: InstallerDeps): Installer {
  const currentFile = function (packageId: string): string {
    return deps.packagesDir + "/current/" + packageId + ".wgt";
  };
  const keptFile = function (packageId: string): string {
    return deps.packagesDir + "/kept/" + packageId + ".wgt";
  };

  /**
   * The state of one app after an install that may or may not have happened. It looks at the
   * record again when the TV has answered, and leaves it alone when something else changed it
   * meanwhile (a job finished, the app was removed). A TV answer that is an error, not "no such
   * app", changes nothing: the next reconcile asks again.
   */
  const reconcileOne = function (snapshot: AppRecord): Promise<void> {
    return deps.appInfo(appIdOf(snapshot)).then(function (info) {
      const record = deps.apps.get(snapshot.entryId);
      const next = record?.next;
      if (record?.status !== "installing" || next?.counter !== snapshot.next?.counter) {
        return;
      }
      const landed = next !== undefined && info?.version === widgetVersionFor(next.counter);
      // What the TV has after a first install that did not land is not what the store sent.
      if (!info || (record.counter === 0 && !landed)) {
        deps.apps.remove(record.entryId);
        unlinkQuietly(currentFile(record.packageId));
        return;
      }
      const settled: AppRecord = { ...record, status: "installed" };
      if (next !== undefined && landed) {
        settled.version = next.version;
        settled.counter = next.counter;
        // The install finished without the store seeing it: the files it keeps no longer match.
        delete settled.sha256;
        delete settled.previous;
        unlinkQuietly(currentFile(record.packageId));
        unlinkQuietly(keptFile(record.packageId));
      }
      delete settled.next;
      deps.apps.put(settled);
    });
  };

  const sleep =
    deps.sleep ??
    function (ms: number): Promise<void> {
      return new Promise<void>(function (resolve) {
        setTimeout(resolve, ms);
      });
    };

  /** After a timeout or a cut connection the TV may still be installing: ask until it lands or the time is up. */
  const landed = function (appId: string, counter: number, tries: number): Promise<boolean> {
    if (tries <= 0) return Promise.resolve(false);
    return deps.appInfo(appId).then(
      function (info) {
        if (info?.version === widgetVersionFor(counter)) return true;
        return sleep(deps.settleMs ?? 5000).then(function () {
          return landed(appId, counter, tries - 1);
        });
      },
      function () {
        return sleep(deps.settleMs ?? 5000).then(function () {
          return landed(appId, counter, tries - 1);
        });
      }
    );
  };

  const firstPolicy = function (input: SignedInstall): "auto" | "ask" | "manual" {
    return input.policy ?? (deps.defaultPolicy ? deps.defaultPolicy() : "auto");
  };

  const installSigned = function (
    input: SignedInstall,
    report: (event: StepEvent) => void
  ): Promise<void> {
    const before = deps.apps.get(input.entryId);
    const started: AppRecord = {
      entryId: input.entryId,
      packageId: input.packageId,
      version: before ? before.version : "",
      counter: before ? before.counter : 0,
      status: "installing",
      policy: before ? before.policy : firstPolicy(input),
      installedAt: before ? before.installedAt : deps.now().toISOString(),
      next: { version: input.version, counter: input.counter }
    };
    const appId = appIdIn(input.signed) ?? before?.appId;
    if (appId !== undefined) started.appId = appId;
    if (before) {
      if (before.sha256 !== undefined) started.sha256 = before.sha256;
      if (before.previous) started.previous = before.previous;
    }
    deps.apps.put(started);
    const digest = sha256Hex(input.signed);
    report({ step: "install", percent: 0 });
    let seen = "";
    let staged: string | null = null;
    // The TV took the package and gave no verdict: a timeout, a dropped link, or an answer it
    // ended before the result line.
    const uncertain = function (result: PackageResult): boolean {
      return (
        result.accepted &&
        (result.code === "SDB_TIMEOUT" || result.code === "SDB_CLOSED" || result.noResult === true)
      );
    };
    const finish = function (error: unknown): Promise<never> {
      if (staged !== null) unstage(staged);
      // Whatever the TV says, its own record decides what is installed now.
      return reconcileOne(started).then(
        function () {
          throw error;
        },
        function () {
          throw error;
        }
      );
    };
    return Promise.resolve()
      .then(function () {
        // The staging folder is writable by other apps: random name, exclusive create, and one
        // more check of the content right before the install.
        staged = stageFile(deps.stageDir, input.signed);
        verifySha256(fs.readFileSync(staged), digest);
        return deps.sdb.packageCommand("0 vd_appinstall " + input.packageId + " " + staged, {
          timeoutMs: PACKAGE_TIMEOUT_MS,
          onOutput: function (text) {
            seen += text;
            const found = seen.match(PERCENT);
            if (found) {
              const last = /\[(\d+)\]/.exec(found[found.length - 1]);
              if (last) report({ step: "install", percent: Math.min(100, Number(last[1])) });
              seen = seen.slice(seen.lastIndexOf("installing["));
            }
          }
        });
      })
      .then(function (result) {
        if (result.ok) return;
        if (!uncertain(result)) {
          throw codedError(
            result.code ?? "INSTALL_FAILED",
            result.line || "The TV refused the install"
          );
        }
        // The TV took the package and went quiet: it may still be installing. Keep the record
        // and the staged file, and wait for the version to show up before anything else runs.
        return landed(appIdOf(started), input.counter, deps.settleTries ?? 120).then(
          function (done) {
            // Its own code, not the connection's: SDB_CLOSED alone means the TV refused the
            // store's connection (the Host PC IP), and this TV took the package.
            if (!done) {
              throw codedError(
                "INSTALL_UNCONFIRMED",
                "The TV took the package but did not confirm the install"
              );
            }
          }
        );
      })
      .then(function () {
        if (staged !== null) unstage(staged);
        report({ step: "install", percent: 100 });
        commit(input, digest, before);
      }, finish);
  };

  /** Moves the files and the record to what a finished install means. */
  const commit = function (input: SignedInstall, digest: string, before: AppRecord | null): void {
    makeFolders(deps.packagesDir + "/current");
    makeFolders(deps.packagesDir + "/kept");
    const record: AppRecord = {
      entryId: input.entryId,
      packageId: input.packageId,
      version: input.version,
      counter: input.counter,
      status: "installed",
      policy: before ? before.policy : firstPolicy(input),
      installedAt: deps.now().toISOString(),
      sha256: digest
    };
    const appId = appIdIn(input.signed) ?? before?.appId;
    if (appId !== undefined) record.appId = appId;
    // An undone version is not offered again (and not re-applied in quiet hours) until another comes.
    if (input.mode === "undo" && before) record.skip = before.version;
    const current = currentFile(input.packageId);
    const kept = keptFile(input.packageId);
    // The TV has the new version already: a copy that cannot be saved (a full disk) costs the
    // repair of this version, never the install. It is written before anything is moved.
    const fresh = current + ".new";
    let saved = true;
    try {
      fs.writeFileSync(fresh, input.signed);
    } catch {
      unlinkQuietly(fresh);
      saved = false;
    }
    const previousSha = before ? before.sha256 : undefined;
    if (input.mode === "update" && before && previousSha !== undefined && fs.existsSync(current)) {
      unlinkQuietly(kept);
      fs.renameSync(current, kept);
      record.previous = {
        version: before.version,
        counter: before.counter,
        sha256: previousSha,
        expires: new Date(deps.now().getTime() + KEEP_DAYS * 86400000).toISOString()
      };
    } else if (input.mode === "repair" && before?.previous) {
      // The same version again: what can be undone to stays.
      record.previous = before.previous;
    } else {
      // A first install, a reinstall and an undo leave nothing to undo to.
      unlinkQuietly(kept);
    }
    if (saved) {
      fs.renameSync(fresh, current);
    } else {
      unlinkQuietly(current);
      delete record.sha256;
    }
    deps.apps.put(record);
  };

  /**
   * The install counter of a first install. Without a record the TV may still have the app, from
   * before the store was reinstalled: the package must count on from that one. A TV that cannot be
   * asked decides by itself.
   */
  const firstCounter = function (appId: string): Promise<number> {
    return deps
      .appInfo(appId)
      .then(undefined, function () {
        return null;
      })
      .then(function (info) {
        if (!info) return 1;
        const there = counterOf(info.version ?? "");
        if (there === null) {
          throw codedError("INSTALL_REFUSED_AUTHOR", "The TV has this app from somewhere else");
        }
        return deps.isRunning(appId).then(function (open) {
          if (open) throw codedError("BUSY_APP_RUNNING", "Close the app first");
          return there + 1;
        });
      });
  };

  /**
   * Fails before the download when the TV has too little room for the package, its staged copy
   * and the kept one. A TV that cannot say (no answer within a few seconds, or 0 for no storage
   * listed) goes on: staging still fails on a full disk, with the same sentence.
   */
  const roomFor = function (size: number): Promise<void> {
    const ask = deps.freeSpace;
    if (!ask) return Promise.resolve();
    return new Promise<void>(function (resolve, reject) {
      const timer = setTimeout(resolve, 3000);
      ask().then(
        function (free) {
          clearTimeout(timer);
          if (free > 0 && free < 3 * size) {
            reject(codedError("INSTALL_STAGING_FAILED", "The TV has too little free space"));
          } else resolve();
        },
        function () {
          clearTimeout(timer);
          resolve();
        }
      );
    });
  };

  const build = function (
    entry: CatalogEntry,
    before: AppRecord | null,
    identity: SigningIdentity,
    report: (event: StepEvent) => void
  ): Promise<{ signed: Buffer; counter: number }> {
    return download(deps.catalog, entry, report).then(function (data) {
      report({ step: "verify" });
      verifySha256(data, entry.artifact.sha256);
      report({ step: "pack" });
      const unpack: Promise<Map<string, Buffer>> =
        entry.kind === "wgt" ? unzipWidget(data) : Promise.resolve(readTarGzChecked(data));
      return unpack.then(function (files) {
        const count = before
          ? Promise.resolve(before.counter + 1)
          : firstCounter(packedAppId(entry, files));
        return count.then(function (counter) {
          const icon =
            entry.kind === "wgt" || !deps.icon ? Promise.resolve(null) : deps.icon(entry);
          return icon
            .then(function (image) {
              const input = {
                entry: withPackageKind(entry, files),
                files: files,
                counter: counter,
                runtime: deps.runtime(),
                icon: image ?? undefined
              };
              return entry.kind === "wgt" ? repackWgt(input) : packModule(input);
            })
            .then(function (packed) {
              report({ step: "sign" });
              // The packed files are the store's own, in memory: signed as they are, not zipped,
              // checked and unzipped again first.
              return signFiles(packed, identity);
            })
            .then(function (signed) {
              return { signed: signed, counter: counter };
            });
        });
      });
    });
  };

  const install = function (job: Job, report: (event: StepEvent) => void): Promise<void> {
    // Community rows are installable only for a first install: they are never updated by the store.
    const entry = deps.catalog.installable(job.entryId, job.kind === "install");
    if (!entry) return Promise.reject(codedError("UNKNOWN_ENTRY", "The catalog has no such app"));
    if (!deps.catalog.usable()) {
      return Promise.reject(
        codedError(
          "CATALOG_EXPIRED",
          "The catalog is out of date: connect the TV to the internet first"
        )
      );
    }
    const before = deps.apps.get(job.entryId);
    if (job.kind === "update" && !before) {
      return Promise.reject(codedError("NOT_INSTALLED", "That app is not installed"));
    }
    if (job.kind === "install" && before) {
      return Promise.reject(codedError("JOB_RUNNING", "That app is already installed"));
    }
    const packageId = packageIdFor(entry.id);
    const running = before ? deps.isRunning(appIdOf(before)) : Promise.resolve(false);
    return running.then(function (busy) {
      if (busy) throw codedError("BUSY_APP_RUNNING", "Close the app first, then update it");
      // Asked before the download: a locked or missing certificate costs no download.
      const identity = deps.identity();
      if (!identity) {
        throw codedError("NO_IDENTITY", "The TV has no certificate to sign apps with yet");
      }
      return roomFor(entry.artifact.size)
        .then(function () {
          return build(entry, before, identity, report);
        })
        .then(function (built) {
          return installSigned(
            {
              entryId: entry.id,
              packageId: packageId,
              version: entryVersion(entry),
              counter: built.counter,
              signed: built.signed,
              mode: job.kind === "update" ? "update" : "install",
              // Nobody reviewed a community app: its updates are only ever offered, never applied quietly.
              policy: entry.badge === "community" ? "ask" : undefined
            },
            report
          );
        });
    });
  };

  const remove = function (job: Job): Promise<void> {
    const before = deps.apps.get(job.entryId);
    if (!before) return Promise.reject(codedError("NOT_INSTALLED", "That app is not installed"));
    return deps.isRunning(appIdOf(before)).then(function (busy) {
      if (busy) throw codedError("BUSY_APP_RUNNING", "Close the app first, then remove it");
      const forget = function (): void {
        deps.apps.remove(job.entryId);
        unlinkQuietly(currentFile(before.packageId));
        unlinkQuietly(keptFile(before.packageId));
      };
      // Already uninstalled from the TV's own menu: nothing to uninstall, only the record to drop.
      return deps.appInfo(appIdOf(before)).then(function (info) {
        if (info === null) {
          forget();
          return undefined;
        }
        return deps.sdb
          .packageCommand("0 vd_appuninstall " + before.packageId, {
            timeoutMs: PACKAGE_TIMEOUT_MS
          })
          .then(function (result) {
            if (!result.ok) {
              throw codedError(result.code ?? "UNINSTALL_FAILED", result.line || "The TV refused");
            }
            forget();
          });
      });
    });
  };

  /** Installs the recorded version again from the signed package the store kept, for the next counter. */
  const repair = function (job: Job, report: (event: StepEvent) => void): Promise<void> {
    const record = deps.apps.get(job.entryId);
    const sha = record?.sha256;
    if (record?.status !== "installed" || sha === undefined) {
      return Promise.reject(codedError("NOT_INSTALLED", "There is nothing recorded to reinstall"));
    }
    return deps.isRunning(appIdOf(record)).then(function (busy) {
      if (busy) throw codedError("BUSY_APP_RUNNING", "Close the app first");
      const identity = deps.identity();
      if (!identity)
        throw codedError("NO_IDENTITY", "The TV has no certificate to sign apps with yet");
      let kept: Buffer;
      try {
        kept = fs.readFileSync(currentFile(record.packageId));
      } catch {
        throw codedError("HASH_MISMATCH", "The store's copy of the package is missing");
      }
      if (sha256Hex(kept) !== sha) {
        throw codedError("HASH_MISMATCH", "The store's copy of the package was changed on disk");
      }
      // A copy the catalog has since withdrawn is flagged, not put back.
      const listed = deps.catalog.knownEntry(record.entryId);
      if (listed && deps.catalog.revoked(listed, record.version)) {
        throw codedError("UNDO_REVOKED", "That version has been withdrawn: update the app instead");
      }
      const counter = record.counter + 1;
      report({ step: "sign" });
      return withVersion(kept, widgetVersionFor(counter))
        .then(function (archive) {
          return signCheckedWgt(archive, identity);
        })
        .then(function (signed) {
          return installSigned(
            {
              entryId: record.entryId,
              packageId: record.packageId,
              version: record.version,
              counter: counter,
              signed: signed,
              mode: "repair"
            },
            report
          );
        });
    });
  };

  return {
    run: function (job, report) {
      const done =
        job.kind === "remove"
          ? remove(job)
          : job.kind === "undo"
            ? Promise.reject(codedError("UNSUPPORTED", "Undo runs through its own module"))
            : job.kind === "repair"
              ? repair(job, report)
              : install(job, report);
      return done.then(
        function () {
          return { entryId: job.entryId, kind: job.kind, ok: true };
        },
        function (error: unknown) {
          return failure(job, error);
        }
      );
    },
    installSigned: installSigned,
    reconcile: function () {
      const pending = deps.apps.list().filter(function (record) {
        return record.status === "installing";
      });
      return pending
        .reduce(function (chain, record) {
          return chain.then(function () {
            return reconcileOne(record);
          });
        }, Promise.resolve())
        .then(function () {
          return undefined;
        });
    },
    findTampered: function () {
      const found: Tampered[] = [];
      const checks = deps.apps.list().filter(function (record) {
        // The store's own record has no counter of its own; apps that are being installed are reconcile's.
        return record.status === "installed" && record.counter > 0;
      });
      return checks
        .reduce(function (chain: Promise<void>, record) {
          return chain.then(function () {
            return deps.appInfo(appIdOf(record)).then(
              function (info) {
                const expected = widgetVersionFor(record.counter);
                if (info === null) {
                  // Uninstalled outside the store: forget it, so no update brings it back.
                  deps.apps.remove(record.entryId);
                  unlinkQuietly(currentFile(record.packageId));
                  unlinkQuietly(keptFile(record.packageId));
                } else if (lowerOrUnknown(info.version ?? "", expected)) {
                  found.push({
                    entryId: record.entryId,
                    expected: expected,
                    found: info.version ?? ""
                  });
                }
              },
              function () {
                // The TV did not answer: nothing is claimed about this app.
              }
            );
          });
        }, Promise.resolve())
        .then(function () {
          return found;
        });
    },
    purgeKept: function () {
      deps.apps.list().forEach(function (record) {
        const previous = record.previous;
        if (previous && Date.parse(previous.expires) <= deps.now().getTime()) {
          unlinkQuietly(keptFile(record.packageId));
          const rest: AppRecord = { ...record };
          delete rest.previous;
          deps.apps.put(rest);
        }
      });
    },
    currentFile: currentFile,
    keptFile: keptFile
  };
}
