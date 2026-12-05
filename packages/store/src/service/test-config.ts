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
}

export function testConfig(): TestConfig | null {
  if (!isTestBuild() || typeof TIZENSHELF_TEST_CONFIG !== "string") return null;
  return JSON.parse(TIZENSHELF_TEST_CONFIG) as TestConfig;
}
