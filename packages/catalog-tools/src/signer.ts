// SPDX-License-Identifier: GPL-3.0-only
// Signs catalog metadata with Sigstore keyless signing through cosign: no key to keep anywhere.

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Returns a Sigstore bundle (parsed JSON) over exactly `data`. */
export type Signer = (data: Buffer) => Promise<object>;

/**
 * Signs with `cosign sign-blob`: in a GitHub workflow with `id-token: write`
 * it takes the workflow's OIDC token, gets a ten-minute Fulcio certificate
 * for the workflow's identity and logs the signature in Rekor. `--new-bundle-format`
 * writes the Sigstore bundle the TV verifies (message signature, certificate,
 * Rekor entry with promise and inclusion proof). `cosign` may be another
 * program that takes the same arguments (the tests use a local one).
 */
export function cosignSigner(cosign = "cosign"): Signer {
  return (data) =>
    new Promise<object>((resolve, reject) => {
      const dir = mkdtempSync(join(tmpdir(), "tizenshelf-sign-"));
      const payload = join(dir, "payload");
      const bundle = join(dir, "bundle.sigstore.json");
      writeFileSync(payload, data);
      execFile(
        cosign,
        ["sign-blob", "--yes", "--new-bundle-format", "--bundle", bundle, payload],
        { maxBuffer: 1 << 20 },
        (error, _stdout, stderr) => {
          try {
            if (error) reject(new Error(`cosign failed: ${error.message}\n${stderr}`));
            else resolve(JSON.parse(readFileSync(bundle, "utf8")) as object);
          } catch (failure) {
            reject(new Error(`cosign's bundle could not be read: ${(failure as Error).message}`));
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        }
      );
    });
}
