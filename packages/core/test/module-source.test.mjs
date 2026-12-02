import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { parseModuleSpec, moduleFileUrl, readModuleManifest } = require("../dist/index.js");
const fixture = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "tizentube-package.json")
);

test("every form of TizenBrew's module names is understood", () => {
  assert.deepEqual(parseModuleSpec("npm/@foxreis/tizentube"), {
    type: "npm",
    name: "@foxreis/tizentube"
  });
  assert.deepEqual(parseModuleSpec("npm/@foxreis/tizentube@1.15.2"), {
    type: "npm",
    name: "@foxreis/tizentube",
    version: "1.15.2"
  });
  assert.deepEqual(parseModuleSpec("npm/jellyfin-tizen"), { type: "npm", name: "jellyfin-tizen" });
  assert.deepEqual(parseModuleSpec("npm/jellyfin-tizen@next"), {
    type: "npm",
    name: "jellyfin-tizen",
    version: "next"
  });
  assert.deepEqual(parseModuleSpec("gh/GlenLowland/jellyfin-tizen-npm-publish"), {
    type: "gh",
    owner: "GlenLowland",
    repo: "jellyfin-tizen-npm-publish"
  });
  assert.deepEqual(parseModuleSpec("gh/example/demo@v1.2.0"), {
    type: "gh",
    owner: "example",
    repo: "demo",
    ref: "v1.2.0"
  });
  assert.deepEqual(parseModuleSpec(" url/https://example.invalid/mod/ "), {
    type: "url",
    base: "https://example.invalid/mod"
  });
  // A long run of slashes, at the end or not, takes linear time.
  const slashes = "/".repeat(100000);
  assert.equal(parseModuleSpec("url/https://a.invalid/m" + slashes).base, "https://a.invalid/m");
  assert.equal(
    parseModuleSpec("url/https://a.invalid/m" + slashes + "x").base,
    "https://a.invalid/m" + slashes + "x"
  );
});

test("names that are not modules are refused", () => {
  for (const bad of [
    "",
    "tizentube",
    "npm/",
    "npm/UPPER",
    "npm/@scope",
    "npm/a@",
    "npm/a b",
    "gh/owner",
    "gh/owner/repo/extra",
    "gh/-bad-/repo",
    "gh/owner/repo@",
    "gh/owner/repo@../x",
    "url/http://insecure.invalid",
    "url/https://a.invalid/x?y=1",
    "ftp/x"
  ]) {
    assert.throws(() => parseModuleSpec(bad), { code: "MODULE_SPEC_INVALID" }, bad);
  }
});

test("files are addressed on jsDelivr, or under the base for url modules", () => {
  assert.equal(
    moduleFileUrl(parseModuleSpec("npm/@foxreis/tizentube@1.15.2"), "dist/service.js"),
    "https://cdn.jsdelivr.net/npm/@foxreis/tizentube@1.15.2/dist/service.js"
  );
  assert.equal(
    moduleFileUrl(parseModuleSpec("npm/jellyfin-tizen"), "package.json"),
    "https://cdn.jsdelivr.net/npm/jellyfin-tizen/package.json"
  );
  assert.equal(
    moduleFileUrl(parseModuleSpec("gh/example/demo@v1"), "app/index.html"),
    "https://cdn.jsdelivr.net/gh/example/demo@v1/app/index.html"
  );
  // Without a ref, jsDelivr serves the repository's default branch.
  assert.equal(
    moduleFileUrl(parseModuleSpec("gh/example/demo"), "app/index.html"),
    "https://cdn.jsdelivr.net/gh/example/demo/app/index.html"
  );
  assert.equal(
    moduleFileUrl(parseModuleSpec("url/https://example.invalid/m"), "a b.js"),
    "https://example.invalid/m/a%20b.js"
  );
  for (const bad of ["", "../x", "a/../b", "/abs", "a//b", "a\\b", "a/./b"]) {
    assert.throws(
      () => moduleFileUrl(parseModuleSpec("npm/x"), bad),
      { code: "MODULE_SPEC_INVALID" },
      bad
    );
  }
});

test("TizenTube 1.15.2's real manifest is read", () => {
  const manifest = readModuleManifest(fixture);
  assert.equal(manifest.packageType, "mods");
  assert.equal(manifest.appName, "TizenTube");
  assert.equal(manifest.name, "@foxreis/tizentube");
  assert.equal(manifest.version, "1.15.2");
  assert.equal(manifest.main, "dist/userScript.js");
  assert.equal(manifest.serviceFile, "dist/service.js");
  assert.match(manifest.websiteURL, /^https:\/\/youtube\.com\/tv\?additionalDataUrl=/);
  assert.equal(manifest.keys.length, 8);
  assert.equal(manifest.evaluateScriptOnDocumentStart, undefined);
});

const json = (value) => Buffer.from(JSON.stringify(value));
const base = { name: "demo", version: "1.0.0", appName: "Demo" };

test("an app, a mod and a service each need their own fields, and the error names the field", () => {
  const app = readModuleManifest(
    json({
      ...base,
      packageType: "app",
      appPath: "app/index.html",
      keys: ["Menu"],
      evaluateScriptOnDocumentStart: true
    })
  );
  assert.equal(app.appPath, "app/index.html");
  assert.equal(app.evaluateScriptOnDocumentStart, true);
  const service = readModuleManifest(
    json({ ...base, packageType: "service", serviceFile: "svc.js" })
  );
  assert.equal(service.serviceFile, "svc.js");
  const missing = [
    [{ ...base, packageType: "app" }, "appPath"],
    [{ ...base, packageType: "mods", main: "m.js" }, "websiteURL"],
    [{ ...base, packageType: "mods", websiteURL: "https://x.invalid" }, "main"],
    [{ ...base, packageType: "service" }, "serviceFile"],
    [{ ...base, packageType: "game" }, "packageType"],
    [{ packageType: "app", appPath: "a", version: "1", name: "n" }, "appName"],
    [{ packageType: "app", appPath: "a", appName: "n", name: "n" }, "version"],
    [{ packageType: "app", appPath: "a", appName: "n", version: "1" }, "name"],
    [{ ...base, packageType: "mods", main: "m", websiteURL: "javascript:alert(1)" }, "websiteURL"],
    [{ ...base, packageType: "app", appPath: "a", keys: "Menu" }, "keys"],
    [
      { ...base, packageType: "app", appPath: "a", version: '1.0.0$` onload=alert(1) x="' },
      "version"
    ],
    [{ ...base, packageType: "app", appPath: "a", version: "1".repeat(41) }, "version"],
    [{ ...base, packageType: "app", appPath: "a", name: "bad name<" }, "name"],
    [
      { ...base, packageType: "app", appPath: "a", evaluateScriptOnDocumentStart: "yes" },
      "evaluateScriptOnDocumentStart"
    ]
  ];
  for (const [manifest, field] of missing) {
    assert.throws(
      () => readModuleManifest(json(manifest)),
      (error) => error.code === "MODULE_INVALID" && error.message.includes(field),
      field
    );
  }
  for (const junk of ["not json", "[]", "null", '"x"']) {
    assert.throws(() => readModuleManifest(Buffer.from(junk)), { code: "MODULE_INVALID" });
  }
});
