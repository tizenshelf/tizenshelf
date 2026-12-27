// SPDX-License-Identifier: GPL-3.0-only
// The store's own record at start, so the store is updated like any other app: the version that
// runs (its config.xml), the result of a self-update, and an older copy put back over a newer one.

import type { AppsStore } from "./apps";
import { entryVersion, sameVersion, type CatalogSync } from "./catalog-sync";
import type { HealthRow } from "./health";
import { PACKAGE_ID } from "./private-data";
import { STORE_ENTRY_ID, type UpdateResult } from "./self-update";
import type { StatusMirror } from "./test-status";

export interface OwnVersionDeps {
  apps: AppsStore;
  catalog: Pick<CatalogSync, "knownEntry">;
  /** The widget version in the store's own config.xml ("" when it cannot be read). */
  widget: string;
  /** The self-update helper's result, or null. */
  outcome: UpdateResult | null;
  now: () => Date;
  log: (event: string, detail?: unknown) => void;
  mirror: StatusMirror;
  /** The health rows the service keeps: "self-update" and "downgrade" are set here. */
  notes: Record<string, HealthRow | undefined>;
}

/** Whether widget version `a` (x.y.z, parts below 1000) is lower than `b`; unreadable is not. */
function olderWidget(a: string, b: string): boolean {
  // Not localeCompare: Node 4 on older TVs has no numeric collation.
  const value = function (version: string): number {
    return version.split(".").reduce(function (total, part) {
      return total * 1000 + Number(part);
    }, 0);
  };
  return value(a) < value(b);
}

function reportSelfUpdate(d: OwnVersionDeps, outcome: UpdateResult): void {
  d.log("self-update-result", { ok: outcome.ok, code: outcome.code });
  d.mirror("self-update", { ok: outcome.ok, code: outcome.code });
  if (outcome.ok) return;
  d.notes["self-update"] = {
    id: "self-update",
    ok: false,
    code: "self-update",
    args: { version: outcome.version, why: outcome.code ?? "INSTALL_FAILED" },
    fix: "update-store"
  };
}

/** The catalog's name for the widget version that runs: the one just installed, else its own. */
function versionName(d: OwnVersionDeps): string {
  const outcome = d.outcome;
  if (outcome?.ok === true && sameVersion(outcome.version, d.widget)) return outcome.entryVersion;
  const entry = d.catalog.knownEntry(STORE_ENTRY_ID);
  if (entry && sameVersion(entryVersion(entry), d.widget)) return entryVersion(entry);
  return d.widget;
}

export function settleOwnVersion(d: OwnVersionDeps): void {
  if (d.outcome) reportSelfUpdate(d, d.outcome);
  const widget = d.widget;
  if (!widget) return;
  let known = d.apps.get(STORE_ENTRY_ID);
  if (known && d.outcome?.code === "UPDATE_ROLLED_BACK") {
    // A version that did not start is not tried again from quiet hours; the person may still ask.
    known = { ...known, rolledBack: d.outcome.entryVersion };
    d.apps.put(known);
  }
  if (!known) {
    // The store is updated by the person asking ("ask"), never from quiet hours over a film.
    d.apps.put({
      entryId: STORE_ENTRY_ID,
      packageId: PACKAGE_ID,
      version: widget,
      widget: widget,
      counter: 0,
      status: "installed",
      policy: "ask",
      installedAt: d.now().toISOString()
    });
    return;
  }
  if (known.widget && olderWidget(widget, known.widget)) {
    // Something put an older, signed copy of the store back over sdbd. The record's version
    // becomes what runs, so the newer one is offered again; its widget stays the high-water
    // mark, so this fires until the update lands, and the health check says so.
    d.log("store-downgraded", { found: widget, expected: known.widget });
    d.apps.put({ ...known, version: widget });
    d.notes.downgrade = {
      id: "downgrade",
      ok: false,
      code: "downgrade",
      args: { found: widget, expected: known.widget },
      fix: "update-store"
    };
    return;
  }
  // An older store that ran in between wrote its own number as the version, and kept the widget.
  // (The name of a release can be no number, "v0.11.0-beta.1": that one stays.)
  if (known.widget !== widget || olderWidget(known.version, widget)) {
    d.apps.put({ ...known, version: versionName(d), widget: widget });
  }
}
