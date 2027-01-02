// SPDX-License-Identifier: GPL-3.0-only
// Apps that are only tried: from a pull request of the catalog, or from a computer. The TV has one
// certificate for every app of the store, so a package replaces any other of the same name and gets
// its data. The name of a tried app is therefore the store's decision, never the entry's:
//
// - It gets the name that the app will have in the store only when nothing else has that name.
// - Else it gets a name of its own (TsTry and five characters).
// - It keeps its name while pull request, author, app and source stay the same.
//
// The name is decided before the download and again right before the install (docs/security-model.md).

import type { CatalogEntry, Source } from "@tizenshelf/core/dist/catalog";
import { fromString } from "@tizenshelf/core/dist/buffers";
import { codedError } from "@tizenshelf/core/dist/errors";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import { packageIdFor, trialPackageIdFor } from "@tizenshelf/core/dist/package-id";
import type { AppRecord, AppsStore } from "./apps";
import { entryVersion, type CatalogSync } from "./catalog-sync";

/** Where a tried app comes from. */
export interface TrialFrom {
  /** The id of its entry, which the catalog would list it by. */
  id: string;
  /** The pull request; none for an app from a computer. */
  pull?: number;
  /** Who opened the pull request; "" for a computer. */
  author: string;
  /** The commit of the pull request that the entry is from. */
  commit?: string;
}

/** What the record of a tried app keeps. */
export interface TrialFacts extends TrialFrom {
  source: Source;
  /** The hash of the package that was installed: another one in the list is a new build. */
  sha256: string;
  /** What became of the pull request, and when (ISO). */
  answer?: { what: "approved" | "closed"; at: string };
  /** The person read the answer and keeps the app. */
  kept?: true;
}

export type TrialEntry = CatalogEntry & { preview: true; pull?: number; trial: TrialFrom };

/** The entry as the store shows and installs it. Its id is in no catalog: they have no "_". */
export function trialEntry(entry: CatalogEntry, from: Omit<TrialFrom, "id">): TrialEntry {
  const shown: TrialEntry = {
    ...entry,
    id: from.pull === undefined ? "try_pc-" + entry.id : "try_" + String(from.pull),
    // nobody approved it, whatever the entry says
    badge: "community",
    preview: true,
    trial: { ...from, id: entry.id }
  };
  if (from.pull !== undefined) shown.pull = from.pull;
  delete shown.staged;
  delete shown.revoked;
  delete shown.urgent;
  // nothing of it starts before the person opens it: the page could not say that it does
  delete shown.background;
  return shown;
}

export function trialFacts(entry: TrialEntry): TrialFacts {
  return { ...entry.trial, source: entry.source, sha256: entry.artifact.sha256 };
}

/** Who makes the app. (A release and a tag of one repository are the same people.) */
function makerOf(source: Source): string {
  return source.type === "npm"
    ? "npm " + source.package
    : String(source.ownerId) + " " + source.repo.toLowerCase();
}

function sameSource(a: Source, b: Source): boolean {
  return makerOf(a) === makerOf(b);
}

/**
 * What nameFor compares between a tried app and an entry, as one hash. It is written into the app,
 * so that a store set up again, which has no records, can tell the same app from a stranger's.
 */
export function trialMark(entry: TrialEntry): string {
  const { id, pull, author } = entry.trial;
  return sha256Hex(fromString(JSON.stringify([pull ?? "", author, id, makerOf(entry.source)])));
}

/** The package ids that a tried app can have: the store's name for it, or one of its own. */
export function trialNames(entry: TrialEntry): string[] {
  return [packageIdFor(entry.trial.id), trialPackageIdFor(entry.id + " " + entry.trial.author)];
}

/** The entry as a tried app's; undefined for one of the catalog. */
export function trialOf(entry: CatalogEntry): TrialEntry | undefined {
  return "trial" in entry ? (entry as TrialEntry) : undefined;
}

/** Why the catalog's app of the same id is not this tried one; undefined when it is, or without one. */
export function apartFrom(
  record: AppRecord,
  listed: CatalogEntry | null
): "maker" | "name" | undefined {
  if (!record.trial || !listed) return undefined;
  if (!sameSource(record.trial.source, listed.source)) return "maker";
  return record.packageId === packageIdFor(listed.id) ? undefined : "name";
}

/** Whether the download is a file of the source that the entry names, and not somebody else's. */
export function fromItsSource(entry: CatalogEntry): boolean {
  const source = entry.source;
  if (source.type === "github-tag") return false;
  const base =
    source.type === "npm"
      ? "https://registry.npmjs.org/" + source.package + "/-/"
      : "https://github.com/" + source.repo + "/releases/download/";
  const url = entry.artifact.url;
  if (!url.toLowerCase().startsWith(base.toLowerCase())) return false;
  const rest = url.slice(base.length).split("/");
  return (
    rest.length === (source.type === "npm" ? 1 : 2) &&
    rest.every(function (part) {
      return /^[\w.~+@()%-]+$/.test(part) && !/^\.+$|%(2e|2f|5c)/i.test(part);
    })
  );
}

export interface TrialsDeps {
  apps: AppsStore;
  catalog: Pick<CatalogSync, "names" | "listed">;
  /** The TV's list of installed apps, as sdbd prints it. */
  installedList: () => Promise<string>;
  policy: () => AppRecord["policy"];
}

export interface Trials {
  /** The package id for `entry`, whose record is `before`; rejects when it must not install. */
  nameFor: (entry: TrialEntry, before: AppRecord | null) => Promise<string>;
  /**
   * Makes each tried app that the catalog now lists, with the same package and the same source, the
   * store's own app; `adopted` hears each one.
   */
  adopt: (busy: (entryId: string) => boolean, adopted: (from: string, to: string) => void) => void;
}

/** Whether sdbd's list of installed apps is one, and names no app of the package. */
export function saysAbsent(list: string, packageId: string): boolean {
  return /apps? count/i.test(list) && !list.includes(packageId);
}

function taken(): Error {
  return codedError("TRIAL_NAME_TAKEN", "Another app on this TV has that name");
}

export function createTrials(d: TrialsDeps): Trials {
  const others = function (entryId: string): AppRecord[] {
    return d.apps.list().filter(function (record) {
      return record.entryId !== entryId;
    });
  };
  const free = function (entryId: string, packageId: string): boolean {
    return (
      !d.catalog.names(packageId) &&
      !others(entryId).some(function (record) {
        return record.packageId === packageId;
      })
    );
  };
  const firstName = function (entry: TrialEntry): Promise<string> {
    const from = entry.trial;
    // Two pull requests for one app: the first one tried has it until it is removed.
    const rival = others(entry.id).some(function (record) {
      return record.trial?.pull !== undefined && record.trial.id === from.id;
    });
    if (from.pull !== undefined && rival) throw taken();
    const [store, own] = trialNames(entry);
    if (!free(entry.id, own)) throw taken();
    if (from.pull === undefined || !fromItsSource(entry) || !free(entry.id, store)) {
      return Promise.resolve(own);
    }
    // The records can miss an app: one that an earlier install of the store left.
    return d.installedList().then(
      function (list) {
        return saysAbsent(list, store) ? store : own;
      },
      function () {
        return own;
      }
    );
  };
  return {
    nameFor: function (entry, before) {
      return Promise.resolve().then(function () {
        if (!before) return firstName(entry);
        const was = before.trial;
        if (
          was?.id !== entry.trial.id ||
          was.author !== entry.trial.author ||
          !sameSource(was.source, entry.source)
        ) {
          throw codedError("TRIAL_OTHER_APP", "The app on this TV is from somebody else");
        }
        // (the entry names the same source, but its author can change the file's address)
        if (before.packageId === packageIdFor(was.id) && !fromItsSource(entry)) {
          throw codedError("TRIAL_OTHER_APP", "The file is not from the app's source");
        }
        if (!free(entry.id, before.packageId)) throw taken();
        return before.packageId;
      });
    },
    adopt: function (busy, adopted) {
      d.apps.list().forEach(function (record) {
        const trial = record.trial;
        if (!trial || record.status !== "installed" || busy(record.entryId)) return;
        const entry = d.catalog.listed(trial.id);
        if (!entry || apartFrom(record, entry) || d.apps.get(entry.id) || busy(entry.id)) {
          return;
        }
        const own: AppRecord = {
          ...record,
          entryId: entry.id,
          // Another package than the approved one: its version is not known, so the update is offered.
          version: entry.artifact.sha256 === trial.sha256 ? entryVersion(entry) : "",
          policy: entry.badge === "community" ? "ask" : d.policy()
        };
        delete own.trial;
        delete own.dev;
        delete own.name;
        d.apps.put(own);
        d.apps.remove(record.entryId);
        adopted(record.entryId, entry.id);
      });
    }
  };
}
