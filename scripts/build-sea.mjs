// Builds the installer as one file for this operating system: a Node single executable application
// that carries the program, the signed-at-run-time store widget, Samsung's CA certificates and the font.
// Written for TizenShelf (GPL-3.0).
//
//   node scripts/build-sea.mjs [outDir]
//
// Run `npm run build` first. The result is outDir/tizenshelf-installer-<os>-<arch>[.exe].
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { buildWidget } from "../packages/store/scripts/build-widget.mjs";

const require = createRequire(import.meta.url);
const { inject } = require("postject");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

export function executableName(platform = process.platform, arch = process.arch) {
  const os = { win32: "windows", darwin: "macos", linux: "linux" }[platform] ?? platform;
  return "tizenshelf-installer-" + os + "-" + arch + (platform === "win32" ? ".exe" : "");
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(command + " failed: " + (result.stderr || result.stdout || result.error));
  }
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
      assets: {
        widget: widget.file,
        "author-ca": path.join(root, "packages", "core", "ca", "vd_tizen_dev_author_ca.cer"),
        "distributor-ca": path.join(root, "packages", "core", "ca", "vd_tizen_dev_partner2.crt"),
        font: path.join(root, "packages", "runtime", "fonts", "Overpass-latin.woff2")
      }
    })
  );
  run(process.execPath, ["--experimental-sea-config", config]);

  const target = path.join(outDir, executableName());
  rmSync(target, { force: true });
  copyFileSync(process.execPath, target);
  if (process.platform === "darwin") run("codesign", ["--remove-signature", target]);
  await inject(target, "NODE_SEA_BLOB", readFileSync(blob), {
    sentinelFuse: FUSE,
    ...(process.platform === "darwin" ? { machoSegmentName: "NODE_SEA" } : {})
  });
  if (process.platform === "darwin") run("codesign", ["--sign", "-", target]);
  rmSync(work, { recursive: true, force: true });
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = path.resolve(process.argv[2] ?? path.join(root, "packages", "installer", "out"));
  const file = await buildSea(outDir);
  console.log("installer built: " + file);
}
