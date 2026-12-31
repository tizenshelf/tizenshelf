// SPDX-License-Identifier: GPL-3.0-only
// Keeps the store's records true to the TV: installs that may or may not have landed, apps changed
// or removed outside the store, and the packages it keeps of each app (current/ and kept/).

import * as fs from "fs";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import { appIdOf, tvVersionOf, type AppRecord, type AppsStore } from "./apps";
import { sameVersion } from "./catalog-sync";
import { readUntrusted, writeFileAtomic } from "./state";

export interface RecordsDeps {
  apps: AppsStore;
  /** `<private>/packages`, which holds current/ and kept/. */
  packagesDir: string;
  /** The TV's own record of an installed app, or null when it is not installed. */
  appInfo: (appId: string) => Promise<{ version?: string } | null>;
  now: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface Tampered {
  entryId: string;
  expected: string;
  found: string;
  /** Not an older copy: an install over it was cut off (AppRecord.broken). */
  broken?: true;
}

// Short: until then an app that is gone still stands in the list of a store just opened.
const ASK_AGAIN_MS = 2000;

export function sleepFor(ms: number): Promise<void> {
  return new Promise<void>(function (resolve) {
    setTimeout(resolve, ms);
  });
}

export function unlinkQuietly(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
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

export function currentFile(d: RecordsDeps, packageId: string): string {
  return d.packagesDir + "/current/" + packageId + ".wgt";
}

export function keptFile(d: RecordsDeps, packageId: string): string {
  return d.packagesDir + "/kept/" + packageId + ".wgt";
}

/** Drops an app's record and the packages the store keeps of it. */
export function forget(d: RecordsDeps, record: AppRecord): void {
  d.apps.remove(record.entryId);
  unlinkQuietly(currentFile(d, record.packageId));
  unlinkQuietly(keptFile(d, record.packageId));
}

/** The record of an app that an install took from the TV and did not bring back: the person's rule for it stays. */
export function cutRecord(record: AppRecord): AppRecord {
  const own = record.next !== undefined && sameVersion(record.next.version, record.version);
  const cut: AppRecord = { ...record, cut: own ? "repack" : "update" };
  delete cut.sha256;
  delete cut.previous;
  delete cut.otherKey;
  delete cut.staged;
  return cut;
}

/** Keeps the package of an install that was cut off as the installed one; false when it is lost. */
function keepStaged(d: RecordsDeps, record: AppRecord): boolean {
  const staged = record.staged;
  if (!staged) return false;
  const signed = readUntrusted(staged.file, staged.size);
  if (!signed || sha256Hex(signed) !== staged.sha256) return false;
  try {
    writeFileAtomic(currentFile(d, record.packageId), signed);
  } catch {
    return false; // (a full disk)
  }
  unlinkQuietly(staged.file);
  return true;
}

/**
 * Whether the TV's version says that the install landed. It cannot say so of a native app that came
 * with the version of the one before it: that counts as not landed, and the store offers it again.
 */
function hasLanded(record: AppRecord, found: string | undefined): boolean {
  const next = record.next;
  if (!next || found !== tvVersionOf(next)) return false;
  return next.tpk === undefined || record.counter === 0 || next.tpk !== record.tpk;
}

/**
 * The state of one app after an install that may or may not have happened. It looks at the
 * record again when the TV has answered, and leaves it alone when something else changed it
 * meanwhile (a job finished, the app was removed). A TV answer that is an error, not "no such
 * app", changes nothing: the next reconcile asks again. `cut`: no install reported its end.
 */
export function reconcileOne(d: RecordsDeps, snapshot: AppRecord, cut = false): Promise<void> {
  return d.appInfo(appIdOf(snapshot)).then(function (info) {
    const record = d.apps.get(snapshot.entryId);
    const next = record?.next;
    if (record?.status !== "installing" || next?.counter !== snapshot.next?.counter) return;
    const landed = hasLanded(record, info?.version);
    // What the TV has after a first install that did not land is not what the store sent.
    if (!info || (record.counter === 0 && !landed)) {
      unlinkQuietly(currentFile(d, record.packageId));
      unlinkQuietly(keptFile(d, record.packageId));
      if (record.cut) return;
      if (record.counter === 0 || record.dev) d.apps.remove(record.entryId);
      else d.apps.put(cutRecord(record));
      return;
    }
    const settled: AppRecord = { ...record, status: "installed" };
    if (next !== undefined && landed) {
      settled.version = next.version;
      settled.counter = next.counter;
      if (next.low) settled.low = true;
      else delete settled.low;
      if (next.tpk !== undefined) settled.tpk = next.tpk;
      // The install ended without the store seeing it: the files it keeps no longer match.
      delete settled.sha256;
      delete settled.previous;
      delete settled.broken;
      unlinkQuietly(currentFile(d, record.packageId));
      unlinkQuietly(keptFile(d, record.packageId));
      if (cut && record.staged && keepStaged(d, record)) {
        settled.sha256 = record.staged.sha256;
        if (record.staged.runtime !== undefined) settled.runtime = record.staged.runtime;
        settled.broken = true;
      }
    } else if (cut && record.sha256 !== undefined) settled.broken = true;
    delete settled.staged;
    delete settled.next;
    delete settled.cut;
    d.apps.put(settled);
  });
}

export function reconcile(d: RecordsDeps): Promise<void> {
  return d.apps
    .list()
    .filter(function (record) {
      return record.status === "installing";
    })
    .reduce(function (chain, record) {
      return chain.then(function () {
        return reconcileOne(d, record, true);
      });
    }, Promise.resolve());
}

/** The apps that the TV says it does not have; `found` gets those to put back. */
function missing(d: RecordsDeps, records: AppRecord[], found: Tampered[]): Promise<AppRecord[]> {
  const gone: AppRecord[] = [];
  return records
    .reduce(function (chain: Promise<void>, record) {
      return chain
        .then(function () {
          return d.appInfo(appIdOf(record));
        })
        .then(
          function (info) {
            const expected = tvVersionOf(record);
            if (info === null) gone.push(record);
            else if (record.broken || lowerOrUnknown(info.version ?? "", expected)) {
              const version = info.version ?? "";
              const item: Tampered = {
                entryId: record.entryId,
                expected: expected,
                found: version
              };
              if (record.broken) item.broken = true;
              found.push(item);
            }
          },
          function () {
            // The TV did not answer: nothing is claimed about this app.
          }
        );
    }, Promise.resolve())
    .then(function () {
      return gone;
    });
}

/**
 * The apps to put back: the TV's copy is older than the recorded one, or an install over it was cut
 * off. An app that was uninstalled
 * outside the store is forgotten, so that no update brings it back. The TV is asked twice: a wrong
 * answer would take the person's rule for the app and the copies kept for an undo.
 */
export function findTampered(d: RecordsDeps): Promise<Tampered[]> {
  const found: Tampered[] = [];
  const installed = d.apps.list().filter(function (record) {
    // The store's own record has no counter of its own; apps that are being installed are reconcile's.
    return record.status === "installed" && record.counter > 0;
  });
  return missing(d, installed, found)
    .then(function (gone) {
      if (!gone.length) return gone;
      return (d.sleep ?? sleepFor)(ASK_AGAIN_MS).then(function () {
        return missing(d, gone, found);
      });
    })
    .then(function (gone) {
      gone.forEach(function (record) {
        // (a job may have changed it meanwhile)
        if (d.apps.get(record.entryId) === record) forget(d, record);
      });
      return found;
    });
}

/**
 * Deletes the oldest packages kept for an undo until `bytes` more are free; true when they are.
 * None is deleted when all of them together are too small.
 */
export function dropKept(d: RecordsDeps, bytes: number): boolean {
  const sizeOf = function (record: AppRecord): number {
    const file = keptFile(d, record.packageId);
    return fs.existsSync(file) ? fs.statSync(file).size : 0;
  };
  const oldestFirst = d.apps.list().sort(function (a, b) {
    return (a.previous?.expires ?? "") < (b.previous?.expires ?? "") ? -1 : 1;
  });
  const all = oldestFirst.reduce(function (sum, record) {
    return sum + sizeOf(record);
  }, 0);
  if (all < bytes) return false;
  let freed = 0;
  oldestFirst.forEach(function (record) {
    const size = sizeOf(record);
    if (size === 0 || freed >= bytes) return;
    dropPrevious(d, record);
    freed += size - sizeOf(record);
  });
  return freed >= bytes;
}

function dropPrevious(d: RecordsDeps, record: AppRecord): void {
  unlinkQuietly(keptFile(d, record.packageId));
  const rest: AppRecord = { ...record };
  delete rest.previous;
  d.apps.put(rest);
}

export function purgeKept(d: RecordsDeps): void {
  d.apps.list().forEach(function (record) {
    const previous = record.previous;
    if (!previous || Date.parse(previous.expires) > d.now().getTime()) return;
    dropPrevious(d, record);
  });
}
