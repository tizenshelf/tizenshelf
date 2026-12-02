#!/usr/bin/env node
// Stands in for `cosign sign-blob --yes --new-bundle-format --bundle OUT FILE` in the tests:
// signs FILE with the local Sigstore whose keys are in $TIZENSHELF_LOCAL_SIGSTORE, as the
// workflow in $TIZENSHELF_LOCAL_IDENTITY (the catalog's publish workflow when unset).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { localSigstore } = require("../dist/index.js");
const [command, yes, format, flag, out, file] = process.argv.slice(2);
if (
  command !== "sign-blob" ||
  yes !== "--yes" ||
  format !== "--new-bundle-format" ||
  flag !== "--bundle"
) {
  process.stderr.write("unexpected arguments\n");
  process.exit(2);
}
const keys = JSON.parse(readFileSync(process.env.TIZENSHELF_LOCAL_SIGSTORE, "utf8"));
const identity = process.env.TIZENSHELF_LOCAL_IDENTITY;
writeFileSync(
  out,
  JSON.stringify(localSigstore(keys).sign(readFileSync(file), identity ? { identity } : {}))
);
