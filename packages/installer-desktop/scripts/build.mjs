// SPDX-License-Identifier: GPL-3.0-only
// Makes the desktop app: the page (www/: the installer's page, its script and the engine, with
// Node's modules replaced as in the phone app), the icons, and with --bundle the packages.
//
//   node packages/installer-desktop/scripts/build.mjs [--bundle]
//
// Run `npm run build` first. --bundle needs Rust and, on Linux, the WebKitGTK 4.1 development
// files (CONTRIBUTING.md). The packages are in src-tauri/target/release/bundle/.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { buildWidget } from "../../store/scripts/build-widget.mjs";
import { bundleOptions } from "../../installer-android/scripts/bundle.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");

/** The esbuild options of the page's engine: the phone app's, with the Rust host for Capacitor. */
export function engineOptions(outfile) {
  const options = bundleOptions(path.join(root, "src", "app.ts"), outfile);
  options.alias["@capacitor/core"] = path.join(root, "src", "tcp.ts");
  options.minify = true;
  return options;
}

/** Writes www/: the first view, the page's script and style, the engine and the store's widget. */
export async function buildWeb(wwwDir, widgetFile) {
  const { renderPage, CLIENT_SCRIPT, stylesheet } = require("@tizenshelf/installer/build/ui/page");
  const { initialState } = require("@tizenshelf/installer/build/engine/types");
  rmSync(wwwDir, { recursive: true, force: true });
  mkdirSync(wwwDir, { recursive: true });
  await build(engineOptions(path.join(wwwDir, "engine.js")));
  // The engine answers the page's requests, so it loads before the page's script.
  const page = renderPage(initialState("computer"), { update: null }).replace(
    '<script src="app.js">',
    '<script src="engine.js"></script><script src="app.js">'
  );
  if (!page.includes('src="engine.js"'))
    throw new Error("The page moved its script: update build.mjs");
  writeFileSync(path.join(wwwDir, "index.html"), page);
  writeFileSync(path.join(wwwDir, "app.js"), CLIENT_SCRIPT);
  writeFileSync(path.join(wwwDir, "style.css"), stylesheet());
  copyFileSync(widgetFile, path.join(wwwDir, "widget.bin"));
}

function tauri(args) {
  const cli = require.resolve("@tauri-apps/cli/tauri.js");
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: "inherit" });
  if (result.status !== 0) throw new Error("tauri " + args.join(" ") + " failed");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const widget = await buildWidget({ outDir: path.join(root, "out", "store") });
  await buildWeb(path.join(root, "www"), widget.file);
  // The icons come from the installer's mark, the same as the Windows file's.
  tauri([
    "icon",
    path.join(root, "..", "installer", "assets", "mark.svg"),
    "-o",
    path.join(root, "src-tauri", "icons")
  ]);
  if (process.argv.includes("--bundle")) tauri(["build"]);
}
