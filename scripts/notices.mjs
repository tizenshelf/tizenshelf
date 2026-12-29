// SPDX-License-Identifier: GPL-3.0-only
// The licence notices of the third-party code that a shipped file carries, made at build time
// from the lock files: package-lock.json for JavaScript packages, Cargo.lock (through
// `cargo tree`) for the Rust crates of the desktop app. Each package's own licence files are
// copied. A package without one gets the text from LICENSES/ under its SPDX name, with its
// authors as the copyright holders. Equal texts are written once, after the list of their
// packages.
//
// When the build stops with "no licence text for ...": read the package's licence, and add its
// text to LICENSES/<SPDX name>.txt (from https://github.com/spdx/license-list-data, text/).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const LICENCE_FILE = /^(licen[cs]e|copying|notice|copyright)/i;

/**
 * The JavaScript packages that the workspaces (folders such as "packages/store") need at run
 * time, from package-lock.json: their dependencies and the dependencies of those.
 */
export function npmPackages(workspaces, root = ROOT) {
  const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8")).packages;
  // Node's lookup: node_modules of the folder, then of each folder above it.
  const find = (from, name) => {
    for (let dir = from; ;) {
      const key = (dir ? dir + "/" : "") + "node_modules/" + name;
      if (lock[key]) return key;
      if (!dir) return null;
      const at = dir.lastIndexOf("/node_modules/");
      dir = at < 0 ? "" : dir.slice(0, at);
    }
  };
  const found = new Map();
  const visit = (key) => {
    const entry = lock[key];
    const real = entry.link ? entry.resolved : key;
    const deps = { ...lock[real].dependencies, ...lock[real].optionalDependencies };
    for (const name of Object.keys(deps)) {
      const dep = find(real, name);
      // An optional package for another system is in the lock file but not installed.
      const optional = name in (lock[real].optionalDependencies ?? {});
      if (optional && (!dep || !existsSync(path.join(root, dep)))) continue;
      if (!dep) throw new Error(`${name}, needed by ${real}, is not in package-lock.json`);
      if (found.has(dep)) continue;
      found.set(dep, lock[dep]);
      visit(dep);
    }
  };
  for (const workspace of workspaces) visit(workspace);
  return [...found]
    .filter(([, entry]) => !entry.link)
    .map(([key, entry]) => {
      const dir = path.join(root, key);
      const manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
      const author = manifest.author?.name ?? manifest.author;
      return {
        name: key.slice(key.lastIndexOf("node_modules/") + 13),
        version: entry.version,
        licence: entry.license ?? manifest.license,
        source: manifest.repository?.url ?? manifest.repository ?? manifest.homepage,
        authors: typeof author === "string" ? [author] : [],
        dir
      };
    });
}

function cargo(args, cwd) {
  const result = spawnSync("cargo", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  if (result.status !== 0)
    throw new Error("cargo " + args.join(" ") + " failed:\n" + result.stderr);
  return result.stdout;
}

/** The crates from the registry that the crate in `dir` links for `target` (default: this machine). */
export function cargoPackages(dir, target) {
  const tree = cargo(
    ["tree", "--locked", "-e", "normal", "--prefix", "none", "-f", "{p}"].concat(
      target ? ["--target", target] : []
    ),
    dir
  );
  const linked = new Set(tree.split("\n").map((line) => line.split(" ").slice(0, 2).join(" ")));
  // (without a platform, cargo downloads the crates of every system to describe them)
  const platform = target ?? /^host: (.+)$/m.exec(cargo(["-vV"], dir))[1];
  const { packages } = JSON.parse(
    cargo(["metadata", "--locked", "--format-version", "1", "--filter-platform", platform], dir)
  );
  return packages
    .filter((crate) => crate.source && linked.has(crate.name + " v" + crate.version))
    .map((crate) => ({
      name: crate.name,
      version: crate.version,
      licence: crate.license,
      source: crate.repository ?? crate.homepage,
      authors: crate.authors,
      dir: path.dirname(crate.manifest_path)
    }));
}

/** The licence texts of one package: its own files, else its licence's text from LICENSES/. */
export function licenceTexts(pkg, root = ROOT) {
  const files = pkg.files ?? readdirSync(pkg.dir).filter((name) => LICENCE_FILE.test(name));
  if (files.length) {
    return files.sort().map((name) => readFileSync(path.join(pkg.dir, name), "utf8").trim());
  }
  // "A OR B": one of them is enough. Anything else must be a single name.
  const names = String(pkg.licence ?? "")
    .replace(/[()]/g, "")
    .split(/\s+OR\s+|\//)
    .map((name) => name.trim());
  const name = names.find(
    (one) => /^[\w.+-]+$/.test(one) && existsSync(path.join(root, "LICENSES", one + ".txt"))
  );
  if (!name) {
    throw new Error(
      `no licence text for ${pkg.name} ${pkg.version} (${pkg.licence}): add LICENSES/<SPDX name>.txt`
    );
  }
  const holders = pkg.authors.length ? pkg.authors.join(", ") : `the authors of ${pkg.name}`;
  return [
    readFileSync(path.join(root, "LICENSES", name + ".txt"), "utf8")
      .replace(/^Copyright \(c\) <year> <[^>]+>\.?[ \t]*$/m, "Copyright (c) " + holders)
      .trim()
  ];
}

/** The notices file: a heading, then each licence text after the packages that use it. */
export function notices(heading, packages, root = ROOT) {
  const groups = new Map();
  for (const pkg of packages) {
    const text = licenceTexts(pkg, root).join("\n\n");
    // Texts that differ only in spaces and line breaks are one group.
    const key = text.replace(/\s+/g, " ");
    const line =
      [pkg.name, pkg.version, `(${pkg.licence})`].filter(Boolean).join(" ") +
      (pkg.source ? ", " + pkg.source : "");
    const group = groups.get(key) ?? { text, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }
  const rule = "\n\n" + "-".repeat(72) + "\n\n";
  return (
    heading +
    "\n\nEach part below is under its own licence, whose text follows the list of its parts." +
    rule +
    [...groups.values()]
      .map(({ text, lines }) => lines.sort().join("\n") + "\n\n" + text)
      .sort()
      .join(rule) +
    "\n"
  );
}
