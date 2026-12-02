// Actions the Settings panes and first run need that the store service has no route for yet.
// Every member is optional: a pane whose action is missing says "not available in this version"
// instead of failing. When the service grows the route, set the member once at page start
// (`extras.backup = () => ...`); no pane changes. See the Plan 4b settings report for the route list.
// Written for TizenShelf (GPL-3.0).

import type { Api, Policy } from "../api";
import { t } from "../i18n";

/** A module found in TizenBrew's config (read-only on the TV). */
export interface TizenbrewModule {
  id: string;
  name: string;
  /** "npm/<name>" or "gh/<owner>/<repo>" as TizenBrew stores it. */
  source: string;
  kind: "site" | "app" | "service";
  /** True when the catalog has a reviewed entry for it. */
  reviewed: boolean;
  /** Site mods start with DevTools open. */
  devtools: boolean;
  /** TizenBrew starts it with the TV. */
  autolaunch: boolean;
}
export interface TizenbrewFound {
  modules: TizenbrewModule[];
  /** TizenBrew Installer left a certificate config the store can adopt. */
  installerCertificate: boolean;
}

export interface Extras {
  /** Resolves with a line to show: where to download it and the passphrase. */
  backup?: () => Promise<string>;
  lock?: () => Promise<void>;
  renew?: () => Promise<void>;
  removeSharedCopy?: () => Promise<void>;
  setDefaultPolicy?: (policy: Policy) => Promise<void>;
  addModule?: (from: "npm" | "github" | "url") => Promise<void>;
  setDevtools?: (entryId: string, on: boolean) => Promise<void>;
  /** Live reload of a module under development: "off", or the module name being watched. */
  liveReload?: () => Promise<string>;
  /** What is in TizenBrew's config; null when TizenBrew is not installed. */
  tizenbrew?: () => Promise<TizenbrewFound | null>;
  /** Packs the ticked modules as apps (they go to the install queue). */
  importModules?: (ids: string[]) => Promise<void>;
  /** Takes over TizenBrew Installer's certificate. */
  adoptCertificate?: () => Promise<void>;
  /** Marks first run as done. */
  finishFirstRun?: () => Promise<void>;
}

export const extras: Extras = {};

/**
 * Connects the members the service has a route for. Not connected, so panes say "not available":
 * `lock` (the page has no PIN entry; the routes exist), `renew` (needs the Samsung account sign-in),
 * `addModule`, `importModules`, `liveReload`, `setDevtools` (runtime work, Plan 6).
 */
export function wireExtras(api: Api): void {
  extras.backup = () =>
    api.armBackup().then((passphrase) => t("settings.cert.backupReady", { pass: passphrase }));
  extras.removeSharedCopy = () => api.removeSharedCopy();
  extras.adoptCertificate = () => api.adoptCertificate();
  extras.setDefaultPolicy = (policy) => api.setSettings({ defaultPolicy: policy });
  extras.finishFirstRun = () => api.setSettings({ firstRunDone: true });
  extras.tizenbrew = () =>
    api.tizenbrew().then((found) =>
      found
        ? {
            installerCertificate: found.installerCertificate,
            modules: found.modules.map((m) => ({
              ...m,
              kind: "app" as const,
              reviewed: false,
              devtools: false
            }))
          }
        : null
    );
}
