// SPDX-License-Identifier: GPL-3.0-only
// Bundles the headless page of the Android app: the engine, with Node's modules replaced by the
// shims in src/shims or by browser versions, so the same code runs in the WebView.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { widgetVersion } from "../../store/scripts/build-widget.mjs";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const shim = (name) => path.join(root, "src", "shims", name);
const pkg = (name) => path.dirname(require.resolve(name + "/package.json"));

const replacements = {
  net: shim("net.ts"),
  fs: shim("fs.ts"),
  os: shim("os.ts"),
  path: pkg("path-browserify"),
  crypto: shim("crypto.ts"),
  zlib: pkg("browserify-zlib"),
  stream: pkg("stream-browserify"),
  events: pkg("events"),
  buffer: pkg("buffer"),
  util: pkg("util"),
  assert: pkg("assert"),
  url: pkg("url"),
  querystring: pkg("querystring-es3"),
  // Named by imported files, never called in the page.
  http: shim("unused.ts"),
  https: shim("unused.ts"),
  dgram: shim("unused.ts"),
  child_process: shim("unused.ts")
};

/** The esbuild alias table: each module under both its plain and its `node:` name. */
/**
 * The APK's versionName and versionCode from the release version (TIZENSHELF_VERSION), the same
 * x.y.z as the store's widget. versionCode is major * 10000 + minor * 100 + patch, so it grows with
 * every release while minor and patch stay below 100.
 */
export function androidVersion(env = process.env) {
  const name = widgetVersion(env);
  const [major, minor, patch] = name.split(".").map(Number);
  if (minor > 99 || patch > 99)
    throw new Error("versionCode needs minor and patch below 100: " + name);
  return { name, code: major * 10000 + minor * 100 + patch };
}

export function aliases() {
  const table = {};
  for (const [name, target] of Object.entries(replacements)) {
    table[name] = target;
    table["node:" + name] = target;
  }
  return table;
}

export function bundleOptions(entry, outfile) {
  return {
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    logLevel: "warning",
    legalComments: "none",
    alias: aliases(),
    inject: [shim("globals.ts")],
    define: {
      global: "globalThis",
      "process.env.NODE_ENV": '"production"',
      // The update check compares the latest release with the APK's own version.
      "process.env.TIZENSHELF_VERSION": JSON.stringify(widgetVersion())
    },
    loader: { ".cer": "text", ".crt": "text" }
  };
}

/**
 * The page holds the author key of a TV: it runs the app's own script only, and speaks to the app's own
 * files (the widget) and GitHub's API (the update check). What goes to the TV goes through the plugin.
 */
const POLICY =
  "default-src 'none'; script-src 'self'; connect-src 'self' https://api.github.com; " +
  "form-action 'none'; base-uri 'none'";

/** Writes www/ (an empty page, the engine's script, the widget) for Capacitor to carry into the app. */
export async function buildWeb(wwwDir, widgetFile) {
  mkdirSync(wwwDir, { recursive: true });
  await build(bundleOptions(path.join(root, "src", "app.ts"), path.join(wwwDir, "app.js")));
  // Nothing is drawn: the native screens show the engine's state. The policy stands last in the head: on
  // an old WebView Capacitor writes its bridge there, first, as an inline script.
  writeFileSync(
    path.join(wwwDir, "index.html"),
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>TizenShelf</title>' +
      '<meta http-equiv="Content-Security-Policy" content="' +
      POLICY +
      '"></head>' +
      '<body><script src="app.js"></script></body></html>\n'
  );
  copyFileSync(widgetFile, path.join(wwwDir, "widget.bin"));
}
