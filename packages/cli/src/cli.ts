#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkCommand, type Deps } from "./commands/check.js";
import { devCommand, type DevDeps } from "./commands/dev.js";
import { packCommand } from "./commands/pack.js";
import { previewCommand } from "./commands/preview.js";
import { submitCommand, type SubmitDeps } from "./commands/submit.js";
import { CliError, UsageError } from "./flags.js";

const USAGE = `Usage: tizenshelf <command> [options]

  check   Scan an app as the catalog does.
  pack    Make a TV app file from a module or a widget.
  dev     Run an app from this computer on the TV and show what it logs.
  preview Show a catalog entry file on the TV before it is in the catalog.
  submit  Propose an app to the catalog in a pull request.

Run tizenshelf <command> --help for its options.`;

const SOURCE = "APP is a folder, a .wgt, .tpk or .tgz file, npm/NAME or gh/OWNER/REPO.";

const HELP: Record<string, string> = {
  check: `Usage: tizenshelf check APP [options]

Scans the app as the catalog does and applies the catalog's merge rule.
Exits with 1 when the scan finds something. ${SOURCE}

  --entry FILE     the app's catalog entry, checked against GitHub or npm
  --previous FILE  the entry in the catalog now, to compare with
  --json           print the result as one line of JSON`,
  pack: `Usage: tizenshelf pack APP --out FILE [options]

Makes a TV app file, unsigned unless --sign is given. ${SOURCE}

  --out FILE   the app file to write
  --id ID      the app's id, when the package does not give one
  --sign FILE  sign with a TizenBrew Installer configuration
               (tizenbrewInstallerConfig.json)`,
  dev: `Usage: tizenshelf dev APP [options]

Runs an app from this computer on the TV and prints what it logs. APP is
the folder of a module, which reloads on every save, or a .wgt file, which
the TV installs again when it changes.

On the TV, turn on Testing in Settings > For developers and open
Testing > From a computer. The TV asks once whether this computer may send
apps, and remembers it for 30 days. Both must be in the same network.

  --tv ADDRESS  the TV's address, when it is not found or there are more
  --code CODE   the code the TV shows, instead of its question
  --id ID       the app's id, when the package does not give one
  --port N      the port to serve on
  --host IP     this computer's address, when the TV sees it at another`,
  preview: `Usage: tizenshelf preview ENTRY [options]

Shows the catalog entry in the file ENTRY on the TV, as the catalog would
show it, until the TV restarts. Open Testing > From a computer on the TV
first. The TV asks once whether this computer may send apps, and remembers
it for 30 days.

  --tv ADDRESS  the TV's address, when it is not found or there are more
  --code CODE   the code the TV shows, instead of its question`,
  submit: `Usage: tizenshelf submit APP [options]

Forks the catalog with your GITHUB_TOKEN and opens a pull request for the
app's newest version, with the check report. APP is npm/NAME or
gh/OWNER/REPO. For a listed app, only the version changes.

  --asset FILE          the release file to list, such as app.wgt or app.tpk
  --id ID               the app's id
  --summary TEXT        one sentence about the app
  --description TEXT    a few paragraphs about the app
  --icon URL            the app's icon: an https address of a PNG,
                        512 to 2048 pixels a side
  --host NAME           a host the app's service talks to; repeat it
  --category NAME       video, audio, photos, tools, games or developers
  --author NAME         the author's name
  --min-tizen X.Y       the lowest Tizen version it runs on; without it,
                        the required_version in the package's config.xml
  --catalog OWNER/REPO  the catalog to propose it to
  --dry-run             print the entry and the report, open nothing;
                        needs no token`
};

/** The newest release in the changelog: the CLI runs from a clone, not from a package. */
function version(): string {
  try {
    const log = readFileSync(join(__dirname, "..", "..", "..", "CHANGELOG.md"), "utf8");
    return /^## \[(\d+\.\d+\.\d+)\]/m.exec(log)?.[1] ?? "unknown";
  } catch {
    return "unknown";
  }
}

const wantsHelp = (args: string[]) => args.includes("--help") || args.includes("-h");

export type CliDeps = Deps & SubmitDeps & DevDeps & { stop?: Promise<void> };

export async function main(
  args: string[],
  out: (line: string) => void = console.log,
  deps: CliDeps = {}
): Promise<number> {
  const [command, ...rest] = args as [string | undefined, ...string[]];
  if (command === "--version" || command === "-v") {
    out(`tizenshelf ${version()}`);
    return 0;
  }
  if (command === undefined || command === "help" || wantsHelp([command])) {
    out(rest.length > 0 && Object.hasOwn(HELP, rest[0]) ? HELP[rest[0]] : USAGE);
    return 0;
  }
  if (!Object.hasOwn(HELP, command)) {
    console.error(`tizenshelf: unknown command '${command}'. Run tizenshelf --help.`);
    return 2;
  }
  if (wantsHelp(rest)) {
    out(HELP[command]);
    return 0;
  }
  try {
    if (command === "check") return await checkCommand(rest, out, deps);
    if (command === "pack") return await packCommand(rest, out, deps);
    if (command === "dev") return await devCommand(rest, out, deps);
    if (command === "preview") return await previewCommand(rest, out, deps);
    return await submitCommand(rest, out, deps);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("tizenshelf: " + message + (/[.!?]$/.test(message) ? "" : "."));
    const hint =
      error instanceof UsageError
        ? `Run tizenshelf ${command} --help.`
        : error instanceof CliError
          ? error.hint
          : undefined;
    if (hint) console.error(hint);
    return 2;
  }
}

if (require.main === module) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
