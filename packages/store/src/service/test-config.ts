// SPDX-License-Identifier: GPL-3.0-only
// Test builds only: the catalog mirrors and trusted root a laptop check puts into the bundle.

// A TV check serves a throwaway catalog from the laptop and needs the store to
// trust it. The build script defines TIZENSHELF_TEST_CONFIG from a file, and only
// for TIZENSHELF_TEST_BUILD=1 builds; a release build refuses both, and a bundle
// built without the file has the constant undefined and uses the real catalog.

import { isTestBuild } from "./test-status";

declare const TIZENSHELF_TEST_CONFIG: string | undefined;

export interface TestConfig {
  mirrors: [string, string];
  /** The trusted root metadata of the throwaway catalog. */
  root: object;
  /** How often the store looks for updates to do, so that a check does not wait five minutes for it. */
  tickMs?: number;
}

export function testConfig(): TestConfig | null {
  if (!isTestBuild() || typeof TIZENSHELF_TEST_CONFIG !== "string") return null;
  return JSON.parse(TIZENSHELF_TEST_CONFIG) as TestConfig;
}

/**
 * The rule for an entry's artifact address in a test build: https, or the throwaway catalog's own
 * first mirror. The emulator check serves store packages built on the laptop from that mirror over
 * http, because the TV trusts no https host on the laptop. Any other http address is refused.
 */
export function testArtifactUrl(): RegExp | undefined {
  const config = testConfig();
  if (!config) return undefined;
  const mirror = config.mirrors[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("^(?:https://|" + mirror + ')[^\\s"<>]+$');
}
