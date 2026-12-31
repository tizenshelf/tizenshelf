// SPDX-License-Identifier: GPL-3.0-only
// What the compiled code of a native app can do: the functions it takes from the TV, and the
// addresses and folders it names. Read with binutils and PowerShell's own .NET metadata reader; the
// code itself never runs. It shows what the code asks for, not that the code is safe: a library can
// load another one while it runs, and make a system call without any function.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tpk } from "@tizenshelf/core";
import { hostOf, type Finding, type Rule, type ScanResult } from "./scan.js";

/** Runs a program and returns what it prints; tests stand in for the ones they do not have. */
export type RunTool = (tool: string, args: string[], env?: Record<string, string>) => string;

const MAX_OUTPUT = 256 * 1024 * 1024;
const runTool: RunTool = (tool, args, env = {}) =>
  execFileSync(tool, args, {
    encoding: "utf8",
    maxBuffer: MAX_OUTPUT,
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", LC_ALL: "C", ...env }
  });

// One JSON line for each .NET file: the native functions it imports and the .NET ones it calls.
const DLL_SCRIPT = `
$ErrorActionPreference = "Stop"
foreach ($file in $env:DLLS -split "\\n") {
  $imports = @(); $calls = @(); $problem = $null; $pe = $null
  try {
    $pe = [Reflection.PortableExecutable.PEReader]::new([IO.File]::OpenRead($file))
    $md = [Reflection.Metadata.PEReaderExtensions]::GetMetadataReader($pe)
    foreach ($handle in $md.MethodDefinitions) {
      $import = $md.GetMethodDefinition($handle).GetImport()
      if ($import.Module.IsNil) { continue }
      $library = $md.GetString($md.GetModuleReference($import.Module).Name)
      $imports += $library + " " + $md.GetString($import.Name)
    }
    foreach ($handle in $md.MemberReferences) {
      $member = $md.GetMemberReference($handle)
      if ($member.Parent.Kind -ne "TypeReference") { continue }
      $type = $md.GetTypeReference([Reflection.Metadata.TypeReferenceHandle]$member.Parent)
      $calls += $md.GetString($type.Namespace) + "." + $md.GetString($type.Name) + "::" + $md.GetString($member.Name)
    }
  } catch { $problem = $_.Exception.Message } finally { if ($pe) { $pe.Dispose() } }
  ConvertTo-Json -Compress @{ file = $file; imports = $imports; calls = $calls; problem = $problem }
}`;

interface DllFacts {
  file: string;
  imports: string[];
  calls: string[];
  problem: string | null;
}

// What a function is for, by its name in the C library and in .NET.
const FUNCTIONS: { rule: Rule; native: RegExp; dotnet: RegExp }[] = [
  {
    rule: "starts-programs",
    native: /^(?:exec[lv]p?e?|fexecve|execveat|posix_spawnp?|system|popen|v?fork)$/,
    dotnet: /^System\.Diagnostics\.Process::Start$/
  },
  {
    rule: "loads-code",
    native: /^(?:dlm?open|mprotect)$/,
    dotnet:
      /^System\.(?:Reflection\.Assembly::(?:Unsafe)?Load|Runtime\.Loader\.AssemblyLoadContext::Load|Runtime\.InteropServices\.NativeLibrary::(?:Try)?Load|Reflection\.Emit\.)/
  },
  {
    rule: "opens-port",
    native: /^(?:listen|bind)$/,
    dotnet:
      /^System\.Net\.(?:Sockets\.TcpListener::\.ctor|HttpListener::Start|Sockets\.Socket::(?:Listen|Bind))$/
  }
];
// A folder of the TV that is not the app's. The kernel's own files and the noise sources say
// nothing about anybody's data, and /home/runner/work is where GitHub built the app.
const FOLDER =
  /(?:^|[^A-Za-z0-9_./-])(\/(?:opt|usr|home|etc|var|tmp|dev|run|mnt|media)\/[A-Za-z0-9_./%-]+)/g;
const HARMLESS_FOLDER =
  /^\/(?:dev\/(?:null|zero|u?random|tty|stdin|stdout|stderr)$|home\/runner\/work\/)/;
const ADDRESS = /(?:https?|wss?):\/\/[^\s"'<>)\\]+/gi;

const DOTNET_NAME = /\.(?:dll|exe)$/i;

/** Whether this is a .NET or Windows program, whatever its name: "MZ", then "PE" where it points. */
function isProgram(data: Buffer): boolean {
  if (data.length < 64 || data.toString("latin1", 0, 2) !== "MZ") return false;
  const header = data.readUInt32LE(60);
  return data.toString("latin1", header, header + 4) === "PE\0\0";
}

/** What was found so far: each host, and each finding once. */
class Found {
  readonly hosts = new Set<string>();
  readonly findings: Finding[] = [];
  private readonly seen = new Set<string>();

  constructor(
    private readonly files: Map<string, Buffer>,
    private readonly dir: string,
    private readonly run: RunTool
  ) {}

  add(rule: Rule, file: string, excerpt: string): void {
    const key = [rule, file, excerpt].join("\n");
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const data = this.files.get(file) ?? Buffer.alloc(0);
    const fileHash = createHash("sha256").update(data).digest("hex").slice(0, 16);
    this.findings.push({ rule, file, fileHash, excerpt });
  }

  unread(file: string, error: unknown): void {
    const { stderr, message } = error as Error & { stderr?: string };
    this.add("unreadable-code", file, (stderr?.trim() || message).split("\n")[0].slice(0, 120));
  }

  /** The addresses and folders among the strings of a file: "s" is ASCII, "l" UTF-16. */
  strings(file: string, encoding: "s" | "l"): void {
    const args = ["-a", "-n", "6", "-e", encoding, join(this.dir, file)];
    const text = this.run("strings", args);
    for (const [address] of text.matchAll(ADDRESS)) {
      const host = hostOf(address);
      if (host) this.hosts.add(host);
    }
    for (const [, folder] of text.matchAll(FOLDER)) {
      if (!HARMLESS_FOLDER.test(folder)) this.add("outside-folder", file, folder);
    }
  }
}

function readLibrary(file: string, dir: string, run: RunTool, found: Found): void {
  // By the dynamic segment (-D), which the TV itself reads: a stripped file has no sections.
  const table = run("readelf", ["-W", "-D", "-d", "-s", join(dir, file)]);
  for (const [, library] of table.matchAll(/\(NEEDED\).*\[(.+)\]/g)) {
    found.add("native-import", file, library);
  }
  const imports = importsOf(table);
  if (imports.length === 0) {
    found.add("unreadable-code", file, "it names no function that it uses");
  }
  for (const { rule, native } of FUNCTIONS) {
    for (const name of imports) if (native.test(name)) found.add(rule, file, name);
  }
  found.strings(file, "s");
}

function readDll({ file, imports, calls, problem }: DllFacts, found: Found): void {
  if (problem !== null) found.add("unreadable-code", file, problem.slice(0, 120));
  for (const name of imports) found.add("native-import", file, name);
  for (const { rule, native, dotnet } of FUNCTIONS) {
    const named = (name: string) => native.test(name.slice(name.indexOf(" ") + 1));
    for (const name of imports.filter(named)) found.add(rule, file, name);
    for (const name of calls) if (dotnet.test(name)) found.add(rule, file, name);
  }
  // (.NET keeps its strings in UTF-16)
  found.strings(file, "l");
}

/** Reads the compiled code of a native app in `dir`; a file that cannot be read is a finding. */
export function readMachineCode(
  files: Map<string, Buffer>,
  dir: string,
  run: RunTool = runTool
): Pick<ScanResult, "hosts" | "findings"> {
  const found = new Found(files, dir, run);
  const names = [...files.keys()].sort();
  for (const file of names) {
    if (!tpk.machineCodeOf(files.get(file) ?? Buffer.alloc(0))) continue;
    try {
      readLibrary(file, dir, run, found);
    } catch (error) {
      found.unread(file, error);
    }
  }
  const hidden = names.filter(
    (name) => !DOTNET_NAME.test(name) && isProgram(files.get(name) ?? Buffer.alloc(0))
  );
  for (const file of hidden) found.add("hidden-code", file, file);
  const dlls = names.filter((name) => DOTNET_NAME.test(name)).concat(hidden);
  try {
    if (dlls.length > 0) for (const facts of readDlls(dlls, dir, run)) readDll(facts, found);
  } catch (error) {
    for (const file of dlls) found.unread(file, error);
  }
  return { hosts: [...found.hosts].sort(), findings: found.findings };
}

/** The undefined symbols of `readelf -D -s`: "12: 00000000 0 FUNC GLOBAL DEFAULT UND execlp@GLIBC_2.4 (2)". */
function importsOf(table: string): string[] {
  return [...table.matchAll(/\sUND\s+([^\s@]+)/g)].map(([, name]) => name);
}

function readDlls(names: string[], dir: string, run: RunTool): DllFacts[] {
  const paths = new Map(names.map((name) => [join(dir, name), name]));
  const lines = run("pwsh", ["-NoProfile", "-NonInteractive", "-Command", DLL_SCRIPT], {
    DLLS: [...paths.keys()].join("\n"),
    POWERSHELL_TELEMETRY_OPTOUT: "1"
  });
  const facts = lines
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as DllFacts)
    .map((fact) => ({ ...fact, file: paths.get(fact.file) ?? fact.file }));
  if (facts.length !== names.length) throw new Error("PowerShell did not read every .NET file");
  return facts;
}
