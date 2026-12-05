// SPDX-License-Identifier: GPL-3.0-only
// The checks behind "everything that can stop an install", the same rows the installer shows.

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
  /** The row in English, for the log and older pages. */
  detail: string;
  /** What the page words: its string `health.<code>` with `args` ("date" is a day, YYYY-MM-DD). */
  code: string;
  args?: Record<string, string>;
  fix?: "renew-certificate" | "refresh-catalog" | "remove-shared-copy" | "update-store";
}

export interface HealthDeps {
  /** Runs one command on the TV's own sdbd (the core's sdbShell). */
  sdbShell(command: string, options: { timeoutMs: number }): Promise<string>;
  /** Free bytes on the TV's app storage (`tizen.systeminfo`, STORAGE). */
  freeSpace(): Promise<number>;
  identity(): IdentityStatus;
  catalog: Pick<CatalogSync, "current">;
  now(): Date;
  /** Rows the service adds from what it saw itself (an app changed outside the store, the port, the handoff). */
  extra?: () => HealthRow[];
}

export const MIN_FREE_BYTES = 100 * 1024 * 1024;
export const CERTIFICATE_WARNING_DAYS = 14;
const PROBE_TIMEOUT_MS = 3000;
// A TV that is busy (just started, an install running) gets one more, longer try before the
// check says its install service does not answer: that row makes the page say the TV refuses.
const SLOW_PROBE_TIMEOUT_MS = 15000;

function megabytes(bytes: number): string {
  return String(Math.floor(bytes / (1024 * 1024))) + " MB";
}

function mb(bytes: number): string {
  return String(Math.floor(bytes / (1024 * 1024)));
}

function day(iso: string): string {
  return iso.slice(0, 10);
}

export function checkHealth(deps: HealthDeps): Promise<HealthRow[]> {
  let duid: string | null = null;
  const probe = deps
    .sdbShell("0 getduid", { timeoutMs: PROBE_TIMEOUT_MS })
    .then(undefined, function (error: unknown) {
      if ((error as { code?: unknown }).code !== "SDB_TIMEOUT") throw error;
      return deps.sdbShell("0 getduid", { timeoutMs: SLOW_PROBE_TIMEOUT_MS });
    })
    .then(
      function (output): HealthRow[] {
        duid = parseDuid(output);
        return [
          { id: "developer-mode", ok: true, detail: "Developer mode is on", code: "dev-on" },
          duid
            ? {
                id: "install-service",
                ok: true,
                detail: "The TV's install service answers",
                code: "service-ok"
              }
            : {
                id: "install-service",
                ok: false,
                detail: "The TV answered, but not with its id; restart the TV and try again",
                code: "no-id"
              }
        ];
      },
      function (error: unknown): HealthRow[] {
        const code = (error as { code?: unknown }).code;
        if (code === "SDB_UNREACHABLE") {
          return [
            {
              id: "developer-mode",
              ok: false,
              // The installer's last step, in its words (packages/installer, lock.ts and the phone's screen).
              detail:
                "Point Developer mode back at the TV: leave it on and enter 127.0.0.1 as the Host PC IP. Restart the TV: hold the power button on the remote until the TV turns off and on again, about 5 seconds.",
              code: "dev-off"
            },
            {
              id: "install-service",
              ok: false,
              detail: "Needs Developer mode first",
              code: "needs-dev"
            }
          ];
        }
        return [
          { id: "developer-mode", ok: true, detail: "Developer mode is on", code: "dev-on" },
          {
            id: "install-service",
            ok: false,
            detail:
              "The TV's install service did not answer. If the Host PC IP in Developer mode is not 127.0.0.1, enter 127.0.0.1. Restart the TV: hold the power button on the remote until the TV turns off and on again, about 5 seconds.",
            code: "no-answer"
          }
        ];
      }
    );
  const space = deps.freeSpace().then(
    function (bytes): HealthRow {
      return bytes >= MIN_FREE_BYTES
        ? {
            id: "free-space",
            ok: true,
            detail: megabytes(bytes) + " free",
            code: "space-ok",
            args: { mb: mb(bytes) }
          }
        : {
            id: "free-space",
            ok: false,
            detail: "Only " + megabytes(bytes) + " free; remove an app to make room",
            code: "space-low",
            args: { mb: mb(bytes) }
          };
    },
    function (): HealthRow {
      return {
        id: "free-space",
        ok: false,
        detail: "The TV did not say how much space is left",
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
        detail: "No certificate yet",
        code: "cert-none",
        fix: "renew-certificate"
      };
    } else if (identity.locked) {
      certificate = {
        id: "certificate",
        ok: false,
        detail: "The certificate is locked: enter the PIN",
        code: "cert-locked"
      };
    } else if (!identity.validUntil || Date.parse(identity.validUntil) <= now) {
      certificate = {
        id: "certificate",
        ok: false,
        detail: "The certificate has expired",
        code: "cert-expired",
        fix: "renew-certificate"
      };
    } else if (duid !== null && identity.deviceIds.length && !contains(identity.deviceIds, duid)) {
      certificate = {
        id: "certificate",
        ok: false,
        detail: "The certificate is for another TV",
        code: "cert-other",
        fix: "renew-certificate"
      };
    } else if (Date.parse(identity.validUntil) - now < CERTIFICATE_WARNING_DAYS * 86400000) {
      certificate = {
        id: "certificate",
        ok: false,
        detail: "The certificate ends on " + day(identity.validUntil),
        code: "cert-ends",
        args: { date: day(identity.validUntil) },
        fix: "renew-certificate"
      };
    } else {
      certificate = {
        id: "certificate",
        ok: true,
        detail: "Valid until " + day(identity.validUntil),
        code: "cert-valid",
        args: { date: day(identity.validUntil) }
      };
    }
    const view = deps.catalog.current();
    let catalog: HealthRow;
    if (!view) {
      catalog = {
        id: "catalog",
        ok: false,
        detail: "The catalog has not been loaded yet",
        code: "catalog-none",
        fix: "refresh-catalog"
      };
    } else if (view.stale) {
      catalog = {
        id: "catalog",
        ok: false,
        detail: "The catalog could not be refreshed; showing the copy from " + day(view.fetchedAt),
        code: "catalog-stale",
        args: { date: day(view.fetchedAt) },
        fix: "refresh-catalog"
      };
    } else {
      catalog = {
        id: "catalog",
        ok: true,
        detail: "Updated " + day(view.fetchedAt),
        code: "catalog-ok",
        args: { date: day(view.fetchedAt) }
      };
    }
    // Any app can read the shared copy and sign with it, so it is a warning. It can only be removed
    // once the store has its own; TizenBrew Installer and apps that update themselves stop working then.
    let shared: HealthRow = {
      id: "shared-copy",
      ok: true,
      detail: "No shared copy",
      code: "shared-none"
    };
    if (identity.sharedCopyPresent) {
      shared = {
        id: "shared-copy",
        ok: false,
        detail:
          "Any app on this TV can read this copy of the certificate and use it to replace your apps. Remove it unless you still install with TizenBrew Installer.",
        code: "shared"
      };
      if (identity.present) shared.fix = "remove-shared-copy";
    }
    return done[0].concat([done[1], certificate, catalog, shared], deps.extra ? deps.extra() : []);
  });
}
