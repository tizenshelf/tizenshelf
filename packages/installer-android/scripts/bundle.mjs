// Bundles the page of the Android app: the engine and the desktop page, with Node's modules replaced
// by the shims in src/shims or by browser versions, so the same code runs in the WebView.
// Written for TizenShelf (GPL-3.0).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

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
    define: { global: "globalThis", "process.env.NODE_ENV": '"production"' },
    loader: { ".cer": "text", ".crt": "text" }
  };
}

/** Writes www/ (page, script, style, widget) for Capacitor to carry into the app. */
export async function buildWeb(wwwDir, widgetFile) {
  mkdirSync(wwwDir, { recursive: true });
  await build(bundleOptions(path.join(root, "src", "app.ts"), path.join(wwwDir, "app.js")));
  const installer = path.join(root, "..", "installer", "build");
  const { renderPage } = require(path.join(installer, "ui", "page.js"));
  const { initialState } = require(path.join(installer, "engine", "types.js"));
  const { stylesheet } = require(path.join(installer, "ui", "style.js"));
  const font = readFileSync(path.join(root, "..", "runtime", "fonts", "Overpass-latin.woff2"));
  writeFileSync(
    path.join(wwwDir, "index.html"),
    renderPage(initialState(), { update: null }).replace("<head>", '<head><base href="./">')
  );
  writeFileSync(
    path.join(wwwDir, "style.css"),
    stylesheet("data:font/woff2;base64," + font.toString("base64"))
  );
  copyFileSync(widgetFile, path.join(wwwDir, "widget.bin"));
}
