#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// The tizenshelf command: check, pack and submit.

import { checkCommand, type Deps } from "./commands/check.js";
import { devCommand, type DevDeps } from "./commands/dev.js";
import { packCommand } from "./commands/pack.js";
import { submitCommand, type SubmitDeps } from "./commands/submit.js";
import { CliError } from "./flags.js";

const USAGE = `Usage: tizenshelf <command> [options]

  check  <dir|file|npm/name|gh/owner/repo> [--entry ENTRY.json] [--previous ENTRY.json] [--json]
         scans the package and applies the catalog's merge rule; exit 1 when the scan has findings
  pack   <dir|file|npm/name|gh/owner/repo> --out FILE [--id ID] [--sign tizenbrewInstallerConfig.json]
         makes a TV app file (unsigned unless --sign)
  dev    <dir> --tv ADDRESS --code CODE [--id ID] [--port N] [--host IP]
         serves the module to the TV and reloads it on every save (address and code: Settings >
         For developers on the TV)
  submit <npm/name|gh/owner/repo> [--asset FILE.wgt] [--id ID] [--summary TEXT] [--category NAME]
         [--author NAME] [--min-tizen X.Y] [--catalog OWNER/REPO] [--dry-run]
         forks the catalog with GITHUB_TOKEN and opens a pull request with the check report
`;

export type CliDeps = Deps & SubmitDeps & DevDeps & { stop?: Promise<void> };

export async function main(
  args: string[],
  out: (line: string) => void = console.log,
  deps: CliDeps = {}
): Promise<number> {
  const [command, ...rest] = args as [string | undefined, ...string[]];
  if (command === undefined || command === "help") {
    out(USAGE);
    return 0;
  }
  if (command !== "check" && command !== "pack" && command !== "submit" && command !== "dev") {
    out(USAGE);
    return 2;
  }
  try {
    if (command === "check") return await checkCommand(rest, out, deps);
    if (command === "pack") return await packCommand(rest, out, deps);
    if (command === "dev") return await devCommand(rest, out, deps);
    return await submitCommand(rest, out, deps);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("tizenshelf: " + message + (/[.!?]$/.test(message) ? "" : "."));
    if (error instanceof CliError && error.hint) console.error(error.hint);
    return 2;
  }
}

if (require.main === module) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
