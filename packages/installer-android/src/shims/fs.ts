// SPDX-License-Identifier: GPL-3.0-only
// The few file calls the engine makes to keep its progress, on a small file system kept in localStorage.

const KEY = "tizenshelf-installer-files";
type Files = Record<string, { data: string; time: number }>;

function load(): Files {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Files;
  } catch {
    return {};
  }
}

function save(files: Files): void {
  localStorage.setItem(KEY, JSON.stringify(files));
}

function missing(path: string): Error {
  return Object.assign(new Error("ENOENT: " + path), { code: "ENOENT" });
}

export function mkdirSync(): void {
  // folders exist by having files in them
}

export function writeFileSync(path: string, data: string | Uint8Array): void {
  const files = load();
  files[path] = {
    data: typeof data === "string" ? data : new TextDecoder().decode(data),
    time: Date.now()
  };
  save(files);
}

export function readFileSync(path: string): string {
  const file = load()[path] as Files[string] | undefined;
  if (!file) throw missing(path);
  return file.data;
}

export function renameSync(from: string, to: string): void {
  const files = load();
  if (!(from in files)) throw missing(from);
  const { [from]: moved, ...rest } = files;
  save({ ...rest, [to]: moved });
}

export function rmSync(path: string): void {
  const files = load();
  save(Object.fromEntries(Object.entries(files).filter(([name]) => name !== path)));
}

export function readdirSync(dir: string): string[] {
  const names = new Set<string>();
  for (const path of Object.keys(load())) {
    if (path.startsWith(dir + "/")) names.add(path.slice(dir.length + 1).split("/")[0]);
  }
  return [...names];
}

export function statSync(path: string): { mtimeMs: number } {
  const file = load()[path] as Files[string] | undefined;
  if (!file) throw missing(path);
  return { mtimeMs: file.time };
}

export default {
  mkdirSync,
  writeFileSync,
  readFileSync,
  renameSync,
  rmSync,
  readdirSync,
  statSync
};
