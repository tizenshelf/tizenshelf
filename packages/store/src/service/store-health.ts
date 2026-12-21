// SPDX-License-Identifier: GPL-3.0-only
// The health check as the store shows it: the TV's own rows (health.ts) and what the service saw
// itself: withdrawn versions, apps changed outside the store (put back a few times), the
// certificate handoff, a downgrade of the store and a failed self-update.

import type { StoreEvent } from "./api";
import type { AppRecord, AppsStore } from "./apps";
import type { CatalogSync } from "./catalog-sync";
import { checkHealth, type HealthDeps, type HealthRow } from "./health";
import type { Installer, Job } from "./installer";
import type { Tampered } from "./records";
import type { Queue } from "./queue";
import type { StatusMirror } from "./test-status";

const MAX_REPAIRS = 3;

export interface StoreHealthDeps {
  tv: Omit<HealthDeps, "extra" | "catalog">;
  catalog: CatalogSync;
  apps: AppsStore;
  installer: Pick<Installer, "findTampered">;
  queue: Pick<Queue, "active">;
  begin: (job: Job) => void;
  emit: (event: StoreEvent) => void;
  log: (event: string, detail?: unknown) => void;
  mirror: StatusMirror;
}

export interface HealthSummary {
  ok: boolean;
  problems: number;
  /** The TV takes the store's own connection (both rows that probe it are fine). */
  tv: boolean;
  /** It refuses only because it has not restarted since it was given its own address. */
  restart: boolean;
}

export interface StoreHealth {
  /** Rows the service keeps until they are answered: handoff, downgrade, self-update. */
  notes: Record<string, HealthRow | undefined>;
  check: () => Promise<HealthRow[]>;
  /** The last check in short, or null before the first. */
  summary: () => HealthSummary | null;
  /** Why the catalog withdrew the version an app runs, or null (never for a development app). */
  withdrawn: (record: AppRecord) => string | null;
  /** Looks for apps changed outside the store and queues their repair. */
  checkTampered: () => Promise<void>;
}

function problemRow(id: "withdrawn" | "tampered", names: string[]): HealthRow {
  return { id: id, ok: false, code: id, args: { apps: names.join(", ") } };
}

function summarize(rows: HealthRow[]): HealthSummary {
  return {
    ok: rows.every(function (row) {
      return row.ok;
    }),
    problems: rows.filter(function (row) {
      return !row.ok;
    }).length,
    tv: !rows.some(function (row) {
      return (row.id === "developer-mode" || row.id === "install-service") && !row.ok;
    }),
    restart: rows.some(function (row) {
      return row.code === "needs-restart";
    })
  };
}

export function createStoreHealth(d: StoreHealthDeps): StoreHealth {
  let last: HealthRow[] | null = null;
  const tampered = new Map<string, Tampered>();
  const repairs = new Map<string, number>();
  const notes: Record<string, HealthRow | undefined> = {};

  const withdrawn = function (record: AppRecord): string | null {
    return record.dev === true || record.status !== "installed"
      ? null
      : d.catalog.withdrawn(record.entryId, record.version);
  };
  /** An app as a person knows it: its catalog name, else the id. */
  const nameOf = function (entryId: string): string {
    const entry = d.catalog.knownEntry(entryId);
    return entry ? entry.name : entryId;
  };
  const ownRows = function (): HealthRow[] {
    const rows: HealthRow[] = [];
    const withdrawnApps: string[] = [];
    d.apps.list().forEach(function (record) {
      if (withdrawn(record) !== null)
        withdrawnApps.push(nameOf(record.entryId) + " " + record.version);
    });
    if (withdrawnApps.length) rows.push(problemRow("withdrawn", withdrawnApps));
    if (tampered.size) {
      const changed: string[] = [];
      tampered.forEach(function (_item, entryId) {
        changed.push(nameOf(entryId));
      });
      rows.push(problemRow("tampered", changed));
    }
    (["handoff", "downgrade", "self-update"] as const).forEach(function (id) {
      const note = notes[id];
      if (note) rows.push(note);
    });
    return rows;
  };
  const found = function (list: Tampered[]): void {
    tampered.clear();
    list.forEach(function (item) {
      tampered.set(item.entryId, item);
      const attempts = repairs.get(item.entryId) ?? 0;
      d.log("tampered", { entry: item.entryId, found: item.found, expected: item.expected });
      d.mirror("tampered", { entry: item.entryId });
      // Put the recorded version back, a few times at most: a TV that refuses stays flagged.
      if (attempts < MAX_REPAIRS && !d.queue.active(item.entryId)) {
        repairs.set(item.entryId, attempts + 1);
        d.begin({ kind: "repair", entryId: item.entryId, reason: "repair" });
      }
    });
    if (!list.length) repairs.clear();
  };

  return {
    notes: notes,
    check: function () {
      return checkHealth({ ...d.tv, catalog: d.catalog, extra: ownRows }).then(function (rows) {
        last = rows;
        return rows;
      });
    },
    summary: function () {
      return last ? summarize(last) : null;
    },
    withdrawn: withdrawn,
    checkTampered: function () {
      const had = d.apps.list().length;
      return d.installer.findTampered().then(
        function (list) {
          found(list);
          // an app removed outside the store: the page reads the state again
          if (d.apps.list().length < had) d.emit({ type: "catalog", data: null });
        },
        function (error: unknown) {
          d.log("tamper-check-failed", String(error));
        }
      );
    }
  };
}
