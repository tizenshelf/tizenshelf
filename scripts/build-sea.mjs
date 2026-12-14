// SPDX-License-Identifier: GPL-3.0-only
// Builds the installer as one file for this operating system: a Node single executable application
// that carries the program, the signed-at-run-time store widget and Samsung's CA certificates.
//
//   node scripts/build-sea.mjs [outDir]
//
// Run `npm run build` first. The result is outDir/tizenshelf-installer-<os>-<arch>[.exe].
// TIZENSHELF_SEA_PLATFORM (darwin or linux) and TIZENSHELF_SEA_ARCH (arm64 or x64) build the file
// for another system on macOS or Linux, from the official Node of the same version, checked
// against nodejs.org's SHASUMS256.txt. The release builds both Mac files on Linux this way:
//   TIZENSHELF_SEA_PLATFORM=darwin TIZENSHELF_SEA_ARCH=arm64 node scripts/build-sea.mjs
// A Mac file made off a Mac is signed by rcodesign (https://github.com/indygreg/apple-platform-rs),
// which must be on the PATH.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { buildWidget, thirdParty } from "../packages/store/scripts/build-widget.mjs";
import { notices } from "./notices.mjs";

const require = createRequire(import.meta.url);
const { inject } = require("postject");
const ResEdit = require("resedit");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

export function executableName(platform = process.platform, arch = process.arch) {
  const os = { win32: "windows", darwin: "macos", linux: "linux" }[platform] ?? platform;
  return "tizenshelf-installer-" + os + "-" + arch + (platform === "win32" ? ".exe" : "");
}

/** The SHA-256 that a SHASUMS256.txt lists for `name`, or throws. */
export function checksumFor(shasums, name) {
  const line = shasums.split("\n").find((entry) => entry.trim().endsWith("  " + name));
  if (!line) throw new Error("SHASUMS256.txt does not list " + name);
  return line.slice(0, 64);
}

// The official Node of this version for another system (macOS or Linux; this side needs tar).
async function nodeFor(platform, arch, work) {
  const os = { darwin: "darwin", linux: "linux" }[platform];
  if (!os || process.platform === "win32") {
    throw new Error("Building for another system works on and for macOS and Linux only");
  }
  const base = "https://nodejs.org/dist/" + process.version + "/";
  const name = "node-" + process.version + "-" + os + "-" + arch + ".tar.gz";
  const get = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(url + ": HTTP " + response.status);
    return Buffer.from(await response.arrayBuffer());
  };
  const expected = checksumFor((await get(base + "SHASUMS256.txt")).toString("utf8"), name);
  const archive = await get(base + name);
  if (createHash("sha256").update(archive).digest("hex") !== expected) {
    throw new Error(name + " does not match nodejs.org's SHASUMS256.txt");
  }
  const file = path.join(work, name);
  writeFileSync(file, archive);
  run("tar", ["-xzf", file, "-C", work]);
  return path.join(work, name.replace(/\.tar\.gz$/, ""), "bin", "node");
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(command + " failed: " + (result.stderr || result.stdout || result.error));
  }
}

const NAME = "TizenShelf Installer";

/**
 * Gives a Windows node.exe the installer's name and icon in place of Node.js's, which the firewall
 * prompt, Task Manager and the file's properties show. Done after the injection: postject moves
 * the resource section to the end of the file, so rewriting it here moves no other section, and
 * the program's resource is carried over byte for byte (the release check reads it back). Done
 * first instead, postject finds the relocations moved and complains. The result is unsigned
 * either way (node.exe's signature does not survive the injection); a release signature goes on
 * last, after this.
 */
export function brandWindows(file, version = "0.0.0") {
  const exe = ResEdit.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const icon = ResEdit.Data.IconFile.from(
    readFileSync(path.join(root, "packages", "installer", "assets", "installer.ico"))
  );
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    group.id,
    group.lang,
    icon.icons.map((item) => item.data)
  );
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  const numbers = version.split(".").map(Number);
  for (const language of info.getAllLanguagesForStringValues()) {
    for (const key of Object.keys(info.getStringValues(language))) {
      info.removeStringValue(language, key);
    }
    info.setStringValues(language, {
      FileDescription: NAME,
      ProductName: NAME,
      CompanyName: "TizenShelf",
      LegalCopyright: "GPL-3.0-only",
      InternalName: "tizenshelf-installer",
      OriginalFilename: path.basename(file),
      FileVersion: version,
      ProductVersion: version
    });
  }
  info.setFileVersion(numbers[0], numbers[1], numbers[2], 0);
  info.setProductVersion(numbers[0], numbers[1], numbers[2], 0);
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(file, Buffer.from(exe.generate()));
}

/** The name, description and icon count a Windows executable carries, as Windows reads them. */
export function windowsBrand(file) {
  const exe = ResEdit.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  const [language] = info.getAllLanguagesForStringValues();
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  return {
    ...info.getStringValues(language),
    icons: group.icons.length,
    blob: res.entries.some((entry) => entry.id === "NODE_SEA_BLOB")
  };
}

/** Builds the single file into `outDir` and returns its path. */
export async function buildSea(outDir, env = process.env) {
  if (Number(process.versions.node.split(".")[0]) < 22) {
    throw new Error("The single file needs Node 22 or newer to build (assets in the executable)");
  }
  mkdirSync(outDir, { recursive: true });
  const work = path.join(outDir, "work");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  const widget = await buildWidget({ env, outDir: path.join(work, "store") });
  const bundle = path.join(work, "installer.cjs");
  await build({
    entryPoints: [path.join(root, "packages", "installer", "build", "cli.js")],
    outfile: bundle,
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node22",
    logLevel: "warning",
    legalComments: "none",
    // The release tag (v1.2.3) is the version the update check compares against.
    define: {
      "process.env.TIZENSHELF_VERSION": JSON.stringify(
        (env.TIZENSHELF_VERSION || "0.0.0").replace(/^v/, "")
      )
    }
  });

  const blob = path.join(work, "installer.blob");
  const config = path.join(work, "sea-config.json");
  writeFileSync(
    config,
    JSON.stringify({
      main: bundle,
      output: blob,
      disableExperimentalSEAWarning: true,
      // Both tie the blob to the system that made it; without them any system's Node of this
      // version reads it (Node's documentation of single executable applications).
      useSnapshot: false,
      useCodeCache: false,
      assets: {
        widget: widget.file,
        "author-ca": path.join(root, "packages", "core", "ca", "vd_tizen_dev_author_ca.cer"),
        "distributor-ca": path.join(root, "packages", "core", "ca", "vd_tizen_dev_partner2.crt")
      }
    })
  );
  run(process.execPath, ["--experimental-sea-config", config]);

  const platform = env.TIZENSHELF_SEA_PLATFORM || process.platform;
  const arch = env.TIZENSHELF_SEA_ARCH || process.arch;
  const native = platform === process.platform && arch === process.arch;
  const node = native ? process.execPath : await nodeFor(platform, arch, work);
  // Node.js and the store's packages, with their licences, beside the file (a release puts it in
  // the archive, or next to the Windows file). Node's LICENSE is in its install folder: next to
  // node.exe on Windows, one folder above bin/node elsewhere.
  const nodeDir = path.dirname(node);
  writeFileSync(
    path.join(outDir, "THIRD-PARTY-NOTICES.txt"),
    notices("The TizenShelf installer includes the following third-party software.", [
      {
        name: "Node.js",
        version: process.version,
        licence: "MIT and the licences in its text",
        source: "https://github.com/nodejs/node",
        dir: process.platform === "win32" ? nodeDir : path.dirname(nodeDir),
        files: ["LICENSE"]
      },
      ...thirdParty()
    ])
  );
  const target = path.join(outDir, executableName(platform, arch));
  rmSync(target, { force: true });
  copyFileSync(node, target);
  // Node's signature does not cover the program: it comes off, and an ad hoc one goes on (an
  // Apple silicon Mac starts nothing unsigned). A Mac has codesign; elsewhere postject takes the
  // old signature off and rcodesign signs.
  const codesign = platform === "darwin" && process.platform === "darwin";
  if (codesign) run("codesign", ["--remove-signature", target]);
  await inject(target, "NODE_SEA_BLOB", readFileSync(blob), {
    sentinelFuse: FUSE,
    ...(platform === "darwin" ? { machoSegmentName: "NODE_SEA" } : {})
  });
  if (codesign) run("codesign", ["--sign", "-", target]);
  else if (platform === "darwin") run("rcodesign", ["sign", target]);
  if (platform === "win32") {
    brandWindows(target, (env.TIZENSHELF_VERSION || "0.0.0").replace(/^v/, ""));
  }
  rmSync(work, { recursive: true, force: true });
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--check-brand") {
    // The release check: the name, the mark in every size and the program, all still there.
    const brand = windowsBrand(process.argv[3]);
    console.log(JSON.stringify(brand));
    const ok = brand.ProductName === NAME && brand.icons === 8 && brand.blob;
    process.exit(ok ? 0 : 1);
  }
  const outDir = path.resolve(process.argv[2] ?? path.join(root, "packages", "installer", "out"));
  const file = await buildSea(outDir);
  console.log("installer built: " + file);
}
