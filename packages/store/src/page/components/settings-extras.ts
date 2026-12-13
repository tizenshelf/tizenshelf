// SPDX-License-Identifier: GPL-3.0-only
// Actions of the Settings panes and first run, set once at page start from the service's routes
// (`extras.removeSharedCopy = () => ...`). A member is missing only before the service answers.

import type { Api, Policy } from "../api";

export interface Extras {
  removeSharedCopy?: () => Promise<void>;
  setDefaultPolicy?: (policy: Policy) => Promise<void>;
  /** Marks first run as done. */
  finishFirstRun?: () => Promise<void>;
}

export const extras: Extras = {};

/** Connects the members to the service's routes. */
export function wireExtras(api: Api): void {
  extras.removeSharedCopy = () => api.removeSharedCopy();
  extras.setDefaultPolicy = (policy) => api.setSettings({ defaultPolicy: policy });
  extras.finishFirstRun = () => api.setSettings({ firstRunDone: true });
}
