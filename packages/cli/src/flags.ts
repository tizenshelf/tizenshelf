// SPDX-License-Identifier: GPL-3.0-only
// Command line options: `--name value`, plus the few switches that take no value.

const SWITCHES = new Set(["json", "dry-run"]);

export interface Parsed {
  positional: string[];
  flags: Map<string, string>;
}

export function parseArgs(args: string[]): Parsed {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (SWITCHES.has(name)) {
      flags.set(name, "1");
      continue;
    }
    const value = args[i + 1] as string | undefined;
    if (value === undefined) throw new Error(`--${name} needs a value`);
    flags.set(name, value);
    i += 1;
  }
  return { positional, flags };
}

export function target(parsed: Parsed, command: string): string {
  if (parsed.positional.length !== 1)
    throw new Error(`Usage: tizenshelf ${command} <path-or-module>`);
  return parsed.positional[0];
}
