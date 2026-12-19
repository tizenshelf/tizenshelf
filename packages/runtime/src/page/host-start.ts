// SPDX-License-Identifier: GPL-3.0-only
// What the app's page (open-site.ts) and the host document (host.ts) tell each other.

import type { Words } from "./words";

/** In the website's storage: the host document could not show the website the last time. */
export const FAILED = "tizenshelf.failed";

/** What open-site.ts leaves for this script, as window.__tizenshelfHost. */
export interface HostStart {
  website: string;
  /** The text of the mod's script. */
  script: string;
  /** The mod runs before the website's own scripts, not once its document is read. */
  atDocumentStart: boolean;
  /** The app's own service. */
  service: string;
  name: string;
  words: Words;
}
