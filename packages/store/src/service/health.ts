// SPDX-License-Identifier: GPL-3.0-only
// The checks behind "everything that can stop an install", the same rows the installer shows.

import { LIST_APPS, listsApps } from "./ready";
import { contains } from "./util";
import { parseDuid } from "@tizenshelf/core/dist/device";
import type { CatalogSync } from "./catalog-sync";
import type { IdentityStatus } from "./identity-store";

export interface HealthRow {
  id:
    | "developer-mode"
    | "install-service"
    | "free-space"
    | "certificate"
    | "catalog"
    | "shared-copy"
    | "tampered"
    | "port"
    | "handoff"
    | "downgrade"
    | "withdrawn"
    | "self-update";
  ok: boolean;
  /** What the page words: its string `health.<code>` with `args` ("date" is a day, YYYY-MM-DD). */
  code: string;
  args?: Record<string, string>;
  fix?: "renew-certificate" | "refresh-catalog" | "update-store";
}

export interface HealthDeps {
  /** Runs one command on the TV's own sdbd (the core's sdbShell). */
  sdbShell(command: string, options: { timeoutMs: number }): Promise<string>;
  /** Whether the TV says it has its own address in Developer mode (tv-rest.ts). */
  hasOwnAddress: () => Promise<boolean>;
  /** Free bytes on the TV's app storage (`tizen.systeminfo`, STORAGE). */
  freeSpace(): Promise<number>;
  identity(): IdentityStatus;
  catalog: Pick<CatalogSync, "current" | "clockWrong">;
  now(): Date;
  /** Rows the service adds from what it saw itself (an app changed outside the store, the port, the handoff). */
  extra?: () => HealthRow[];
}

export const MIN_FREE_BYTES = 100 * 1024 * 1024;
const CERTIFICATE_WARNING_DAYS = 14;
const PROBE_TIMEOUT_MS = 3000;
// A TV that is busy (just started, an install running) gets one more, longer try before the
// check says its install service does not answer: that row makes the page say the TV refuses.
const SLOW_PROBE_TIMEOUT_MS = 15000;

function mb(bytes: number): string {
  return String(Math.floor(bytes / (1024 * 1024)));
}

function day(iso: string): string {
  return iso.slice(0, 10);
}

/** The address is right and the TV still refuses: its sdbd runs with the one it started with. */
const NEEDS_RESTART: HealthRow[] = [
  { id: "developer-mode", ok: true, code: "dev-on" },
  { id: "install-service", ok: false, code: "needs-restart" }
];

/** The rows for a TV that did not let the store in, by the core's error code. */
function refused(code: unknown): HealthRow[] {
  return code === "SDB_UNREACHABLE"
    ? [
        // the page words it as the installer's last step (packages/installer, lock.ts)
        { id: "developer-mode", ok: false, code: "dev-off" },
        { id: "install-service", ok: false, code: "needs-dev" }
      ]
    : [
        { id: "developer-mode", ok: true, code: "dev-on" },
        { id: "install-service", ok: false, code: "no-answer" }
      ];
}

export function checkHealth(deps: HealthDeps): Promise<HealthRow[]> {
  let duid: string | null = null;
  const probe = deps
    .sdbShell("0 getduid", { timeoutMs: PROBE_TIMEOUT_MS })
    .then(undefined, function (error: unknown) {
      if ((error as { code?: unknown }).code !== "SDB_TIMEOUT") throw error;
      return deps.sdbShell("0 getduid", { timeoutMs: SLOW_PROBE_TIMEOUT_MS });
    })
    .then(function (output): HealthRow[] | Promise<HealthRow[]> {
      duid = parseDuid(output);
      if (!duid) {
        return [
          { id: "developer-mode", ok: true, code: "dev-on" },
          { id: "install-service", ok: false, code: "no-id" }
        ];
      }
      return deps.sdbShell(LIST_APPS, { timeoutMs: SLOW_PROBE_TIMEOUT_MS }).then(function (list) {
        if (!listsApps(list)) throw Object.assign(new Error("no list"), { code: "SDB_CLOSED" });
        return [
          { id: "developer-mode", ok: true, code: "dev-on" },
          { id: "install-service", ok: true, code: "service-ok" }
        ];
      });
    })
    .then(undefined, function (error: unknown): HealthRow[] | Promise<HealthRow[]> {
      const code = (error as { code?: unknown }).code;
      // Too slow to answer is not a refusal: a restart would be a guess.
      return code === "SDB_TIMEOUT"
        ? refused(code)
        : deps.hasOwnAddress().then(function (own) {
            return own ? NEEDS_RESTART : refused(code);
          });
    });
  const space = deps.freeSpace().then(
    function (bytes): HealthRow {
      return bytes >= MIN_FREE_BYTES
        ? {
            id: "free-space",
            ok: true,
            code: "space-ok",
            args: { mb: mb(bytes) }
          }
        : {
            id: "free-space",
            ok: false,
            code: "space-low",
            args: { mb: mb(bytes) }
          };
    },
    function (): HealthRow {
      return {
        id: "free-space",
        ok: false,
        code: "space-unknown"
      };
    }
  );
  return Promise.all([probe, space]).then(function (done) {
    const identity = deps.identity();
    const now = deps.now().getTime();
    let certificate: HealthRow;
    if (!identity.present) {
      certificate = {
        id: "certificate",
        ok: false,
        code: "cert-none",
        fix: "renew-certificate"
      };
    } else if (!identity.validUntil || Date.parse(identity.validUntil) <= now) {
      certificate = {
        id: "certificate",
        ok: false,
        code: "cert-expired",
        fix: "renew-certificate"
      };
    } else if (duid !== null && identity.deviceIds.length && !contains(identity.deviceIds, duid)) {
      certificate = {
        id: "certificate",
        ok: false,
        code: "cert-other",
        fix: "renew-certificate"
      };
    } else if (Date.parse(identity.validUntil) - now < CERTIFICATE_WARNING_DAYS * 86400000) {
      certificate = {
        id: "certificate",
        ok: false,
        code: "cert-ends",
        args: { date: day(identity.validUntil) },
        fix: "renew-certificate"
      };
    } else {
      certificate = {
        id: "certificate",
        ok: true,
        code: "cert-valid",
        args: { date: day(identity.validUntil) }
      };
    }
    const view = deps.catalog.current();
    let catalog: HealthRow;
    if ((!view || view.stale) && deps.catalog.clockWrong()) {
      catalog = {
        id: "catalog",
        ok: false,
        code: "clock-wrong",
        fix: "refresh-catalog"
      };
    } else if (!view) {
      catalog = {
        id: "catalog",
        ok: false,
        code: "catalog-none",
        fix: "refresh-catalog"
      };
    } else if (view.stale) {
      catalog = {
        id: "catalog",
        ok: false,
        code: "catalog-stale",
        args: { date: day(view.fetchedAt) },
        fix: "refresh-catalog"
      };
    } else {
      catalog = {
        id: "catalog",
        ok: true,
        code: "catalog-ok",
        args: { date: day(view.fetchedAt) }
      };
    }
    // A copy that TizenBrew Installer and other apps sign with stops no install: it is said, not
    // counted as a problem. The Certificate page can remove it.
    const shared: HealthRow = {
      id: "shared-copy",
      ok: true,
      code: identity.sharedCopyPresent ? "shared" : "shared-none"
    };
    return done[0].concat([done[1], certificate, catalog, shared], deps.extra ? deps.extra() : []);
  });
}
