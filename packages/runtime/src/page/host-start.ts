// SPDX-License-Identifier: GPL-3.0-only
// What the app's page (open-site.ts) and the host document (host.ts) tell each other.

import type { Words } from "./words";

/** In the website's storage: the host document could not show the website the last time. */
export const FAILED = "tizenshelf.failed";

/**
 * The value of FAILED when the website is there but went to a page that this document cannot read:
 * one of another origin, such as a sign-in, or one that refuses the frame. DevTools can show both.
 */
export const ELSEWHERE = "elsewhere";

/** What open-site.ts leaves for this script, as window.__tizenshelfHost. */
export interface HostStart {
  website: string;
  /** The text of the mod's script. */
  script: string;
  /** The mod runs before the website's own scripts, not once its document is read. */
  atDocumentStart: boolean;
  /** The app's own service. */
  service: string;
  /** Which id of that service starts the app again with DevTools (chooseService in shim.ts). */
  relauncher: string;
  name: string;
  words: Words;
}
