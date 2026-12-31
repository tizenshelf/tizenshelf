// SPDX-License-Identifier: GPL-3.0-only
// tizenshelf pack: turns a module folder or a widget into a TV app file.

import { readFileSync, writeFileSync } from "node:fs";
import { buffers, packModule, readPkcs12, repackWgt, signCheckedWgt, zip } from "@tizenshelf/core";
import { draftEntry, scanPackage } from "@tizenshelf/catalog-tools";
import { runtimeFiles } from "@tizenshelf/runtime";
import { CliError, parseArgs, target, UsageError } from "../flags.js";
import { loadPackage, type LoadDeps } from "../load.js";

type SigningIdentity = Parameters<typeof signCheckedWgt>[1];

/** The identity in TizenBrew Installer's tizenbrewInstallerConfig.json. */
export function readIdentity(path: string): SigningIdentity {
  const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const { authorCert, distributorCert, password } = data;
  if (
    typeof authorCert !== "string" ||
    typeof distributorCert !== "string" ||
    typeof password !== "string"
  ) {
    throw new Error("The signing file needs authorCert, distributorCert and password");
  }
  return {
    author: readPkcs12(buffers.fromString(authorCert, "base64"), password),
    distributor: readPkcs12(buffers.fromString(distributorCert, "base64"), password)
  };
}

export async function packCommand(
  args: string[],
  out: (line: string) => void,
  deps: LoadDeps
): Promise<number> {
  const parsed = parseArgs(args, ["out", "id", "sign"]);
  const outPath = parsed.flags.get("out");
  if (!outPath) throw new UsageError("pack needs --out FILE, the app file to write");
  const files = await loadPackage(target(parsed, "pack"), deps);
  // A local build for one's own TV may reach every host its code names, as it did before review.
  const entry = { ...draftEntry(files, parsed.flags.get("id")), hosts: scanPackage(files).hosts };
  if (entry.kind === "tpk") {
    throw new CliError("A .tpk is a TV app already: there is nothing to pack.");
  }
  const input = { entry, files, counter: 1, runtime: runtimeFiles() };
  const packed = entry.kind === "wgt" ? repackWgt(input) : packModule(input);
  let archive = zip.writeZip([...packed].map(([name, data]) => ({ name, data })));
  const sign = parsed.flags.get("sign");
  if (sign) archive = await signCheckedWgt(archive, readIdentity(sign));
  writeFileSync(outPath, archive);
  out(`packed ${entry.id} (${entry.kind}) to ${outPath}${sign ? ", signed" : ", unsigned"}`);
  return 0;
}
