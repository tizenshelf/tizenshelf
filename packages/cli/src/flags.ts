// SPDX-License-Identifier: GPL-3.0-only
// Command line options: `--name value`, plus the few switches that take no value.

const SWITCHES = new Set(["json", "dry-run"]);

/** A failure the person can fix: `hint` is the one line that says how. */
export class CliError extends Error {
  hint?: string;
  constructor(message: string, hint?: string) {
    super(message);
    this.hint = hint;
  }
}

/** Wrong arguments or options: the hint points at the command's own help. */
export class UsageError extends CliError {}

export interface Parsed {
  positional: string[];
  flags: Map<string, string>;
  /** Every value of each option, in order, for the options that may be given more than once. */
  lists: Map<string, string[]>;
}

/** How many letters must change, come or go to turn `a` into `b`. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const change = row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(change, row[j] + 1, next[j - 1] + 1));
    }
    row = next;
  }
  return row[b.length];
}

function unknownOption(name: string, names: string[]): UsageError {
  const [typed] = name.split("=");
  const close = names.find((known) => distance(typed, known) <= 2);
  return new UsageError(
    `unknown option --${name.slice(0, 40)}` + (close ? `. Did you mean --${close}?` : "")
  );
}

/** Splits `args` for a command that knows the options `names`; any other option is an error. */
export function parseArgs(args: string[], names: string[]): Parsed {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  const lists = new Map<string, string[]>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (!names.includes(name)) throw unknownOption(name, names);
    if (SWITCHES.has(name)) {
      flags.set(name, "1");
      continue;
    }
    const value = args[i + 1] as string | undefined;
    if (value === undefined || value.startsWith("--"))
      throw new UsageError(`--${name} needs a value`);
    flags.set(name, value);
    lists.set(name, [...(lists.get(name) ?? []), value]);
    i += 1;
  }
  return { positional, flags, lists };
}

export function target(parsed: Parsed, command: string): string {
  if (parsed.positional.length !== 1) {
    throw new UsageError(
      `${command} takes one app: a folder, a .wgt, .tpk or .tgz file, npm/NAME or gh/OWNER/REPO`
    );
  }
  return parsed.positional[0];
}
