// SPDX-License-Identifier: GPL-3.0-only
// Undo the last update: the kept signed package goes back, re-versioned so the TV sees an upgrade.

import * as fs from "fs";
import { codedError } from "@tizenshelf/core/dist/errors";
import { sha256Hex } from "@tizenshelf/core/dist/hash";
import { widgetVersionFor } from "@tizenshelf/core/dist/package-id";
import type { SigningIdentity } from "@tizenshelf/core/dist/pkcs12";
import { signCheckedWgt } from "@tizenshelf/core/dist/sign";
import { appIdOf, type AppRecord, type AppsStore, type PreviousVersion } from "./apps";
import { outOfDate, type CatalogSync } from "./catalog-sync";
import {
  closed,
  withVersion,
  type Installer,
  type Job,
  type JobResult,
  type StepEvent
} from "./installer";

export interface UndoDeps {
  apps: AppsStore;
  catalog: CatalogSync;
  installer: Installer;
  identity(): SigningIdentity | null;
  isRunning(appId: string): Promise<boolean>;
  endApp: (appId: string) => Promise<boolean>;
  storeInFront: () => boolean;
  now(): Date;
}

export interface Undo {
  /** Throws the reason an undo is not possible (UNDO_EXPIRED, UNDO_REVOKED, HASH_MISMATCH, ...). */
  check(entryId: string): { record: AppRecord; previous: PreviousVersion; kept: Buffer };
  /** What the queue runs for a job of kind "undo". */
  run(job: Job, report: (event: StepEvent) => void): Promise<JobResult>;
}

export function createUndo(deps: UndoDeps): Undo {
  const check = function (entryId: string) {
    const record = deps.apps.get(entryId);
    if (!record) throw codedError("NOT_INSTALLED", "That app is not installed");
    const previous = record.previous;
    if (!previous || Date.parse(previous.expires) <= deps.now().getTime()) {
      throw codedError("UNDO_EXPIRED", "There is no earlier version to go back to");
    }
    let kept: Buffer;
    try {
      kept = fs.readFileSync(deps.installer.keptFile(record.packageId));
    } catch {
      throw codedError("UNDO_EXPIRED", "The earlier version is no longer kept");
    }
    // Revocations must be recent: an old frozen catalog cannot say what was withdrawn since.
    if (!deps.catalog.usable() || !deps.catalog.fresh()) {
      throw outOfDate(
        deps.catalog,
        "Connect the TV to the internet to refresh the catalog, then undo"
      );
    }
    const entry = deps.catalog.knownEntry(entryId);
    if (!entry) throw codedError("UNKNOWN_ENTRY", "The catalog no longer lists that app");
    if (deps.catalog.revoked(entry, previous.version)) {
      throw codedError("UNDO_REVOKED", "The earlier version has been withdrawn");
    }
    if (sha256Hex(kept) !== previous.sha256) {
      throw codedError("HASH_MISMATCH", "The kept package was changed on disk, so it is not used");
    }
    return { record: record, previous: previous, kept: kept };
  };

  const perform = function (job: Job, report: (event: StepEvent) => void): Promise<void> {
    const found = check(job.entryId);
    return closed(deps, appIdOf(found.record), job).then(function () {
      const identity = deps.identity();
      if (!identity)
        throw codedError("NO_IDENTITY", "The TV has no certificate to sign apps with yet");
      const counter = found.record.counter + 1;
      report({ step: "pack" });
      return withVersion(found.kept, widgetVersionFor(counter))
        .then(function (archive) {
          report({ step: "sign" });
          return signCheckedWgt(archive, identity);
        })
        .then(function (signed) {
          return deps.installer.installSigned(
            {
              entryId: job.entryId,
              packageId: found.record.packageId,
              version: found.previous.version,
              counter: counter,
              signed: signed,
              mode: "undo",
              reason: job.reason
            },
            report
          );
        });
    });
  };

  return {
    check: check,
    run: function (job, report) {
      return perform(job, report).then(
        function () {
          return { entryId: job.entryId, kind: job.kind, ok: true };
        },
        function (error: unknown) {
          const coded = error as { code?: unknown; message?: unknown };
          return {
            entryId: job.entryId,
            kind: job.kind,
            ok: false,
            code: typeof coded.code === "string" ? coded.code : "INSTALL_FAILED",
            message: typeof coded.message === "string" ? coded.message : "The undo failed"
          };
        }
      );
    }
  };
}
