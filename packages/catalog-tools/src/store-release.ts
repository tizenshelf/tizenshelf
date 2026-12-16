// SPDX-License-Identifier: GPL-3.0-only
// Whether an entry is the store's own release, as its release workflow built and signed it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyBundle, type CatalogEntry } from "@tizenshelf/core";
import { httpsFetch, type FetchBytes } from "./artifact.js";

export const STORE_REPO = "tizenshelf/tizenshelf";
const MAX_LIST_BYTES = 64 * 1024;

/**
 * True when the release's SHA256SUMS carries a Sigstore signature of the store's release workflow
 * for this tag, and lists the entry's file with its pinned digest. False for any other entry, and
 * when a file is missing or the signature does not hold.
 */
export async function isSignedStoreRelease(
  entry: CatalogEntry,
  get: FetchBytes = httpsFetch,
  trustedRoot: object = JSON.parse(
    readFileSync(join(__dirname, "../../store/src/service/trusted-root.json"), "utf8")
  ) as object
): Promise<boolean> {
  const source = entry.source;
  if (source.type !== "github-release" || source.repo !== STORE_REPO) return false;
  const base = `https://github.com/${STORE_REPO}/releases/download/${encodeURIComponent(source.tag)}`;
  try {
    const sums = await get(`${base}/SHA256SUMS`, MAX_LIST_BYTES);
    const bundle = JSON.parse(
      (await get(`${base}/SHA256SUMS.sigstore.json`, MAX_LIST_BYTES)).toString("utf8")
    ) as unknown;
    const ref = `refs/tags/${source.tag}`;
    verifyBundle(bundle, sums, trustedRoot, {
      identities: [`https://github.com/${STORE_REPO}/.github/workflows/release.yml@${ref}`],
      issuer: "https://token.actions.githubusercontent.com",
      repository: `https://github.com/${STORE_REPO}`,
      ref
    });
    return sums.toString("utf8").split("\n").includes(`${entry.artifact.sha256}  ${source.asset}`);
  } catch (error) {
    console.error(`the store's release signature does not hold: ${(error as Error).message}`);
    return false;
  }
}
