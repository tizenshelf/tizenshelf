// SPDX-License-Identifier: GPL-3.0-only
// Actions of the Settings panes and first run, set once at page start from the service's routes
// (`extras.backup = () => ...`). A member is missing only before the service answers.

import type { Api, Policy } from "../api";
import { addStrings, t } from "../i18n";

addStrings({
  "settings.cert.backupReady":
    "On your phone, open the address in Search and download the backup. Keep this passphrase with it: {pass}"
});

export interface Extras {
  /** Resolves with a line to show: where to download it and the passphrase. */
  backup?: () => Promise<string>;
  removeSharedCopy?: () => Promise<void>;
  setDefaultPolicy?: (policy: Policy) => Promise<void>;
  /** Marks first run as done. */
  finishFirstRun?: () => Promise<void>;
}

export const extras: Extras = {};

/** Connects the members to the service's routes. */
export function wireExtras(api: Api): void {
  extras.backup = () =>
    api.armBackup().then((passphrase) => t("settings.cert.backupReady", { pass: passphrase }));
  extras.removeSharedCopy = () => api.removeSharedCopy();
  extras.setDefaultPolicy = (policy) => api.setSettings({ defaultPolicy: policy });
  extras.finishFirstRun = () => api.setSettings({ firstRunDone: true });
}
