// SPDX-License-Identifier: GPL-3.0-only
// Signs a throwaway catalog with Sigstore keyless signing from a GitHub workflow, through cosign,
// as the catalog's publish workflow does, and writes the policy that names this workflow next to it.
//
//   node scripts/sigstore-e2e.mjs SITE_DIR      (in a workflow with id-token: write and cosign)
//
// publish checks every bundle with the TV's verifier before it writes it; then
// scripts/sigstore-e2e-verify.cjs reads the site back as the TV does, on Node 22 and on 4.4.3.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tools = require(path.join(root, "packages", "catalog-tools", "dist", "index.js"));

const site = process.argv[2];
const env = process.env;
if (!site || !env.GITHUB_WORKFLOW_REF) {
  throw new Error("Run it in a GitHub workflow, with the site folder to write");
}
const policy = {
  identities: [`${env.GITHUB_SERVER_URL}/${env.GITHUB_WORKFLOW_REF}`],
  issuer: "https://token.actions.githubusercontent.com",
  repository: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`,
  ref: env.GITHUB_REF
};
const sigstore = JSON.parse(
  readFileSync(path.join(root, "packages", "store", "src", "service", "trusted-root.json"), "utf8")
);
const entries = path.join(site, "..", "e2e-entries");
mkdirSync(entries, { recursive: true });
const merged = { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" };
writeFileSync(
  path.join(entries, "e2e-app.json"),
  JSON.stringify({
    id: "e2e-app",
    name: "End to end",
    summary: "Signed by the sigstore job.",
    category: "tools",
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "e2e-app", version: "1.0.0", maintainers: ["e2e"] },
    artifact: { url: "https://example.invalid/e2e.tgz", sha256: "a".repeat(64), size: 10 },
    author: { name: "E2E", confirmed: true },
    badge: "community",
    privileges: [],
    hosts: [],
    minTizen: "5.5",
    debugStart: false,
    rollout: merged
  })
);
const result = await tools.publish({
  entriesDir: entries,
  siteDir: site,
  now: new Date(),
  signer: tools.cosignSigner(),
  trust: { sigstore, signers: policy },
  rollout: { "e2e-app": merged }
});
writeFileSync(path.join(site, "policy.json"), JSON.stringify(policy));
console.log(
  `signed targets ${result.targets} and timestamp ${result.timestamp} as ${policy.identities[0]}`
);
