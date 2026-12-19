// Bundles what ships inside every packed app into dist/: the page shim, the
// host document's script, the service runtime, the start screen, its styles and font, the mark and
// files.js. tsc has already lowered the sources to ES5 in build/; esbuild only
// joins them, and the result is checked to parse as ES5.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { build } from "esbuild";
import { words } from "./words.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = { bundle: true, target: "es5", logLevel: "warning", legalComments: "none" };
await build({
  ...common,
  entryPoints: [path.join(root, "build", "page", "shim.js")],
  outfile: path.join(dist, "shim.js"),
  format: "iife",
  platform: "browser",
  charset: "utf8",
  minify: true,
  define: { TIZENSHELF_WORDS: words((key) => /^start\.app/.test(key)) }
});
await build({
  ...common,
  entryPoints: [path.join(root, "build", "page", "host.js")],
  outfile: path.join(dist, "host.js"),
  format: "iife",
  platform: "browser",
  charset: "utf8",
  minify: true
});
await build({
  ...common,
  entryPoints: [path.join(root, "build", "page", "offer.js")],
  outfile: path.join(dist, "offer.js"),
  format: "iife",
  platform: "browser",
  charset: "utf8",
  minify: true,
  define: { TIZENSHELF_WORDS: words((key) => /^offer\.|^app\.ready$/.test(key)) }
});
await build({
  ...common,
  entryPoints: [path.join(root, "build", "service", "index.js")],
  outfile: path.join(dist, "service.js"),
  format: "cjs",
  platform: "node",
  // The release bundle never reaches a global of that name (the store's test build rebuilds it as true).
  define: { TIZENSHELF_TEST_BUILD: "false" }
});
await build({
  ...common,
  entryPoints: [path.join(root, "build", "page", "dev-loader.js")],
  outfile: path.join(dist, "dev-loader.js"),
  format: "iife",
  platform: "browser"
});
await build({
  ...common,
  bundle: false,
  entryPoints: [path.join(root, "build", "files.js")],
  outfile: path.join(dist, "files.js"),
  format: "cjs",
  platform: "node"
});

const copies = [
  ["src/page/start.html", "start.html"],
  ["src/page/start.css", "start.css"],
  ["src/page/offer.css", "offer.css"],
  ["assets/mark.png", "mark.png"],
  ["fonts/Overpass-latin.woff2", "overpass.woff2"]
];
for (const [from, to] of copies) copyFileSync(path.join(root, from), path.join(dist, to));

// The bundles run on Tizen 5.5 (Chromium 56, Node 4.4.3): anything past ES5 is a bug.
for (const name of ["shim.js", "host.js", "offer.js", "dev-loader.js", "service.js", "files.js"]) {
  parse(readFileSync(path.join(dist, name), "utf8"), { ecmaVersion: 5 });
}
console.log("runtime bundled: " + copies.length + " files, shim.js and service.js parse as ES5");
