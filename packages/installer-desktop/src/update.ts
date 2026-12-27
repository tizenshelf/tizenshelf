// SPDX-License-Identifier: GPL-3.0-only
// The installer's update of itself, keyless as the store's catalog: the release's SHA256SUMS
// must carry a Sigstore signature by the release workflow of the same tag (the check of
// packages/core), and the package must have the hash that list gives. The host
// (src-tauri/src/update.rs) fetches the files and installs the package.

import { invoke } from "@tauri-apps/api/core";
import { verifyBundle, type SignerPolicy } from "@tizenshelf/core";
import sigstoreRoot from "../../store/src/service/trusted-root.json";

const REPOSITORY = "https://github.com/tizenshelf/tizenshelf";

/** A test build's own trusted root, for a fake release (scripts/build.mjs); else undefined. */
declare const TIZENSHELF_TEST_ROOT: string | undefined;

/** Who signs a release: the release workflow, run for that tag. */
export function releasePolicy(tag: string): SignerPolicy {
  return {
    identities: [`${REPOSITORY}/.github/workflows/release.yml@refs/tags/${tag}`],
    issuer: "https://token.actions.githubusercontent.com",
    repository: REPOSITORY,
    ref: `refs/tags/${tag}`
  };
}

/** The hash `sums` (a sha256sum list) gives for `file`, or null. */
export function hashOf(sums: string, file: string): string | null {
  for (const line of sums.split("\n")) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
    if (match?.[2] === file) return match[1];
  }
  return null;
}

/** GitHub's answer about the latest release, through the host. */
export async function latestRelease(): Promise<unknown> {
  return JSON.parse(await invoke<string>("update_latest"));
}

/**
 * Checks release `tag` and downloads this system's package of it, which the host keeps for its command
 * "update_install". Rejects when a check fails.
 */
export async function downloadUpdate(tag: string): Promise<void> {
  const sums = await invoke<string>("update_checks", { tag, file: "SHA256SUMS" });
  const bundle = await invoke<string>("update_checks", { tag, file: "SHA256SUMS.sigstore.json" });
  const root: object =
    typeof TIZENSHELF_TEST_ROOT === "string"
      ? (JSON.parse(TIZENSHELF_TEST_ROOT) as object)
      : sigstoreRoot;
  verifyBundle(JSON.parse(bundle), Buffer.from(sums, "utf8"), root, releasePolicy(tag));
  const name = await invoke<string>("update_package");
  const sha256 = hashOf(sums, name);
  if (!sha256) throw new Error(`${name} is not in the release`);
  await invoke("update_download", { tag, sha256 });
}
