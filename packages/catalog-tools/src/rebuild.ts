// SPDX-License-Identifier: GPL-3.0-only
// Rebuilds a package from its source tag and compares it with the published file.

// "Verified" means the published bytes are what the source makes. Signature
// files and zip metadata (timestamps, order, compression) are not part of the
// package's content; every other file must be equal, byte for byte.

import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTarGz, zip, type CatalogEntry } from "@tizenshelf/core";

export type ArtifactKind = "zip" | "tar";

export interface Comparison {
  equal: boolean;
  differences: string[];
}

const MAX_DIFFERENCES = 50;
// The signatures a Tizen widget carries; the author's and distributors' signing changes every time.
const SIGNATURE = /^(?:author-signature|signature\d*)\.xml$/;

function zipFiles(data: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const entry of zip.readZip(data)) {
    if (entry.directory || SIGNATURE.test(entry.name)) continue;
    files.set(entry.name, zip.inflateEntry(entry));
  }
  return files;
}

/** Whether two builds hold the same files with the same bytes, ignoring signatures and zip metadata. */
export function compareArtifacts(
  published: Buffer,
  rebuilt: Buffer,
  kind: ArtifactKind
): Comparison {
  const a = kind === "zip" ? zipFiles(published) : readTarGz(published);
  const b = kind === "zip" ? zipFiles(rebuilt) : readTarGz(rebuilt);
  const differences: string[] = [];
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const was = a.get(name);
    const now = b.get(name);
    if (!now) differences.push(`${name}: in the published file, not in the rebuild`);
    else if (!was) differences.push(`${name}: in the rebuild, not in the published file`);
    else if (!was.equals(now)) differences.push(`${name}: content differs`);
  }
  return { equal: differences.length === 0, differences: differences.slice(0, MAX_DIFFERENCES) };
}

/** What the rebuild needs from the outside world; CI uses the real one, tests a fake. */
export interface BuildRunner {
  /** Puts the source of the pinned tag in `dest`; the network is on for this. */
  fetchSource(entry: CatalogEntry, dest: string): Promise<void> | void;
  /** Runs the entry's steps in its image with no network. */
  build(entry: CatalogEntry, sourceDir: string): Promise<void> | void;
}

export type RebuildStatus = "equal" | "different" | "none" | "error";

export interface RebuildResult extends Comparison {
  status: RebuildStatus;
  /** Whether the source repository holds `.tizenshelf/author.json` naming this catalog id. */
  authorConfirmed: boolean;
}

const kindOf = (entry: CatalogEntry): ArtifactKind =>
  entry.kind === "wgt" || entry.kind === "tpk" ? "zip" : "tar";

/** Rebuilds the entry and compares the result with `published`; "none" for an entry with no recipe. */
export async function rebuild(
  entry: CatalogEntry,
  published: Buffer,
  runner: BuildRunner
): Promise<RebuildResult> {
  if (!entry.build) {
    return { status: "none", equal: false, differences: [], authorConfirmed: false };
  }
  let authorConfirmed = false;
  let failure: string;
  const work = mkdtempSync(join(tmpdir(), "tizenshelf-rebuild-"));
  try {
    const source = join(work, "src");
    mkdirSync(source);
    await runner.fetchSource(entry, source);
    authorConfirmed = authorFileNames(source, entry.id);
    await runner.build(entry, source);
    // The build wrote this folder, so nothing in it is trusted: no links, copied out and compared elsewhere.
    const built = readPlainFile(source, entry.build.output);
    if (typeof built === "string") {
      return { status: "error", equal: false, differences: [built], authorConfirmed };
    }
    const fresh = join(work, "fresh");
    mkdirSync(fresh);
    writeFileSync(join(fresh, "output"), built);
    const result = compareArtifacts(published, readFileSync(join(fresh, "output")), kindOf(entry));
    return { status: result.equal ? "equal" : "different", ...result, authorConfirmed };
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { status: "error", equal: false, differences: [failure.slice(0, 300)], authorConfirmed };
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * The real runner: a shallow clone of the pinned tag with the network on, then
 * the build in a container with `--network none`. Dependencies named in a
 * lock file are fetched first with install scripts off, so no project code
 * runs while the network is open; the steps themselves run offline.
 */
export function dockerRunner(): BuildRunner {
  return {
    fetchSource(entry, dest) {
      if (entry.source.type === "npm")
        throw new Error("An npm package has no source tag to rebuild from");
      if (!REPO.test(entry.source.repo)) throw new Error("Not a repository name");
      execFileSync(
        "git",
        [
          "clone",
          "--quiet",
          "--depth",
          "1",
          "--branch",
          entry.source.tag,
          "--",
          `https://github.com/${entry.source.repo}.git`,
          dest
        ],
        { stdio: "inherit" }
      );
      if (entry.source.type === "github-tag") {
        const head = execFileSync("git", ["-C", dest, "rev-parse", "HEAD"], {
          encoding: "utf8"
        }).trim();
        if (head !== entry.source.commit)
          throw new Error("The tag no longer points at the pinned commit");
      }
    },
    build(entry, sourceDir) {
      const recipe = entry.build;
      if (!recipe) return;
      const run = (network: string, script: string) =>
        execFileSync(
          "docker",
          [
            "run",
            "--rm",
            "--network",
            network,
            "--user",
            `${String(process.getuid?.() ?? 1000)}:${String(process.getgid?.() ?? 1000)}`,
            "-e",
            "HOME=/tmp",
            // The image's own entrypoint is code the author chose; only the shell runs.
            "--entrypoint",
            "sh",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "-v",
            `${sourceDir}:/src`,
            "-w",
            "/src",
            recipe.image,
            "-ec",
            script
          ],
          { stdio: "inherit" }
        );
      run(
        "bridge",
        "if [ -f package-lock.json ]; then npm ci --ignore-scripts --userconfig /dev/null --registry https://registry.npmjs.org/; fi"
      );
      run("none", recipe.steps.join("\n"));
    }
  };
}

const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;

/**
 * Reads `relative` under `root` only if every component is a real directory and the file is a plain
 * file with one name (a link, or a hard link to something outside, is refused). Returns the bytes,
 * or a sentence saying why not.
 */
function readPlainFile(root: string, relative: string): Buffer | string {
  let path = root;
  const parts = relative.split("/").filter((part) => part !== "");
  for (const [index, part] of parts.entries()) {
    path = join(path, part);
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      return `the build produced no ${relative}`;
    }
    if (stat.isSymbolicLink()) return `${relative} goes through a symbolic link`;
    const last = index === parts.length - 1;
    if (!last && !stat.isDirectory())
      return `${relative} goes through something that is not a folder`;
    if (last) {
      if (!stat.isFile()) return `${relative} is not a plain file`;
      if (stat.nlink > 1) return `${relative} is a hard link`;
      if (stat.size > MAX_OUTPUT_BYTES) return `${relative} is too large`;
    }
  }
  return readFileSync(path);
}

function authorFileNames(source: string, entryId: string): boolean {
  const data = readPlainFile(source, ".tizenshelf/author.json");
  if (typeof data === "string") return false;
  try {
    const parsed = JSON.parse(data.toString("utf8")) as { id?: unknown };
    return parsed.id === entryId;
  } catch {
    return false;
  }
}
