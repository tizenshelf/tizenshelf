import assert from "node:assert/strict";
import { copyFileSync, readdirSync, readFileSync } from "node:fs";
import { tempDir } from "../../core/test/temp-dir.mjs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const { runtimeFiles } = require("../dist/files.js");
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");

test("the bundles parse as ES5, the language of the TV's browser and Node 4", () => {
  for (const name of ["shim.js", "host.js", "offer.js", "service.js", "files.js"]) {
    assert.doesNotThrow(
      () => parse(readFileSync(path.join(dist, name), "utf8"), { ecmaVersion: 5 }),
      name
    );
  }
  assert.throws(() => parse("const a = () => 1;", { ecmaVersion: 5 }));
});

test("the runtime files can be read from a copy of dist", () => {
  const copy = tempDir("os-runtime-copy-");
  for (const name of readdirSync(dist)) copyFileSync(path.join(dist, name), path.join(copy, name));
  const files = runtimeFiles(copy);
  assert.deepEqual(files.pageShim, readFileSync(path.join(dist, "shim.js")));
  assert.deepEqual(files.serviceRuntime, readFileSync(path.join(dist, "service.js")));
  assert.deepEqual(files.markPng, readFileSync(path.join(dist, "mark.png")));
  assert.deepEqual([...files.assets.keys()].sort(), [
    "host.js",
    "offer.css",
    "offer.js",
    "overpass.woff2",
    "start.css"
  ]);
});

test("the service bundle exports the functions Tizen calls", () => {
  const service = require(path.join(dist, "service.js"));
  for (const name of ["onStart", "onRequest", "onStop", "onExit"])
    assert.equal(typeof service[name], "function", name);
});

test("the start screen is a template with no inline script and external styles", () => {
  const { startScreen, assets, markPng } = runtimeFiles();
  const html = startScreen.toString("utf8");
  for (const placeholder of ["{{name}}", "{{o}}start.css", "{{o}}shim.js", "{{attrs}}"]) {
    assert.ok(html.includes(placeholder), placeholder);
  }
  for (const script of html.match(/<script\b[^>]*>/gi) ?? []) assert.match(script, /\ssrc="/);
  assert.ok(!/<script[^>]*>[^<]+<\/script>/i.test(html));
  assert.ok(!/\sstyle="|<style/i.test(html));
  assert.deepEqual([...assets.keys()].sort(), [
    "host.js",
    "offer.css",
    "offer.js",
    "overpass.woff2",
    "start.css"
  ]);
  assert.equal(markPng.subarray(1, 4).toString(), "PNG");
  assert.equal(assets.get("overpass.woff2").subarray(0, 4).toString(), "wOF2");
});

test("the shim reads no file but its own font", () => {
  const shim = readFileSync(path.join(dist, "shim.js"), "utf8");
  assert.ok(!shim.includes("/home/owner/share"));
  assert.deepEqual(shim.match(/filesystem,"[^"]*"/g), [
    'filesystem,"wgt-package/tizenshelf/overpass.woff2"'
  ]);
  assert.ok(shim.includes("/appcontrol/operation/service"));
});

test("the runtime packs a module into pages with no inline script", () => {
  const entry = core.validateEntry({
    id: "demo-mod",
    name: "Demo",
    summary: "A demo.",
    category: "video",
    kind: "tizenbrew-mods",
    source: { type: "npm", package: "demo", version: "1.0.0", maintainers: ["a"] },
    artifact: { url: "https://example.invalid/d.tgz", sha256: "a".repeat(64), size: 10 },
    author: { name: "A", confirmed: true },
    badge: "reviewed",
    privileges: [],
    hosts: [],
    minTizen: "5.5",
    debugStart: true,
    rollout: { approvedBy: "human", mergedAt: "2026-12-01T00:00:00Z" }
  });
  const files = new Map([
    [
      "package.json",
      Buffer.from(
        JSON.stringify({
          name: "demo",
          version: "1.0.0",
          appName: "Demo",
          packageType: "mods",
          websiteURL: "https://example.invalid/",
          main: "m.js"
        })
      )
    ],
    ["m.js", Buffer.from("1")]
  ]);
  const packed = core.packModule({ entry, files, counter: 1, runtime: runtimeFiles() });
  for (const name of ["index.html", "tizenshelf/start.html"]) {
    const html = packed.get(name).toString("utf8");
    assert.match(html, /<title>Demo<\/title>/);
    assert.ok(!html.includes("{{"));
    assert.ok(!/<script[^>]*>[^<]+<\/script>/i.test(html));
  }
  assert.equal(packed.get("service/service.js").length > 100, true);
});

test("a copy without the dev loader packs store apps only; without a folder the files are read beside files.js", () => {
  // build/files.js is what dist/files.js bundles; it reads the same way.
  const built = require("../build/files.js");
  const copy = tempDir("os-runtime-copy-");
  for (const name of readdirSync(dist))
    if (name !== "dev-loader.js") copyFileSync(path.join(dist, name), path.join(copy, name));
  assert.equal(built.runtimeFiles(copy).devLoader, undefined);
  copyFileSync(path.join(dist, "dev-loader.js"), path.join(copy, "dev-loader.js"));
  assert.deepEqual(
    built.runtimeFiles(copy).devLoader,
    readFileSync(path.join(dist, "dev-loader.js"))
  );
  const beside = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "build");
  assert.throws(
    () => built.runtimeFiles(),
    (error) => error.code === "ENOENT" && path.dirname(error.path) === beside
  );
});
