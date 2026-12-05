// SPDX-License-Identifier: GPL-3.0-only
// Laptop only: signs an unsigned widget with the TizenBrew Installer identity in ~/share.
// The output must be outside the repository.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function readLocalIdentity(
  file = path.join(os.homedir(), "share", "tizenbrewInstallerConfig.json")
) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  return {
    author: core.readPkcs12(Buffer.from(data.authorCert, "base64"), data.password),
    distributor: core.readPkcs12(Buffer.from(data.distributorCert, "base64"), data.password)
  };
}

export async function signLocal(input, output, identity = readLocalIdentity()) {
  const relative = path.relative(repoRoot, path.resolve(output));
  if (relative === "" || !relative.startsWith("..")) {
    throw new Error("The signed package must be written outside the repository");
  }
  const signed = await core.signCheckedWgt(readFileSync(input), identity);
  writeFileSync(output, signed);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: sign-local.mjs <unsigned-in> <signed-out>");
    process.exit(2);
  }
  await signLocal(input, output);
  console.log("signed " + path.basename(output));
}
