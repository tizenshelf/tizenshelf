import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tempDir } from "../../core/test/temp-dir.mjs";
import path from "node:path";
import test from "node:test";
import { parse } from "acorn";
import { buildWidget, PACKAGE_ID, PRIVILEGES, widgetVersion } from "../scripts/build-widget.mjs";
import { signLocal } from "../scripts/sign-local.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");

function entryText(archive, name) {
  const entry = core.zip.readZip(archive).find((item) => item.name === name);
  assert.ok(entry, name + " is in the widget");
  return core.zip.inflateEntry(entry).toString("utf8");
}

test("the built widget names the store's app, service and privileges", async () => {
  // A folder of its own: packages/store/out is npm run build's, and another run may be building there.
  const outDir = tempDir("os-store-build-");
  const { file } = await buildWidget({ outDir, env: {} });
  const archive = readFileSync(file);
  const xml = entryText(archive, "config.xml");
  const read = core.configXml.readConfigXml(xml);
  assert.equal(read.packageId, "TizenShelf");
  assert.equal(PACKAGE_ID.length, 10);
  assert.deepEqual(read.privileges, PRIVILEGES);
  assert.match(xml, /<tizen:application id="TizenShelf\.App"/);
  assert.deepEqual(
    xml.match(/<tizen:service id="[^"]+"/g).map((tag) => tag.split('"')[1]),
    ["TizenShelf.Svc", "TizenShelf.SvcA", "TizenShelf.SvcB"]
  );
  assert.match(xml, /<tizen:content src="service\/service\.js"\/>/);
  // Kept icons and screenshots are served by the service: the page may load images from it.
  assert.match(xml, /img-src &apos;self&apos; data: blob: http:\/\/127\.0\.0\.1:2790 /);
  // Voice Guide reads the store: use.voiceguide keeps its default (on)
  assert.doesNotMatch(xml, /use\.voiceguide/);
  assert.doesNotMatch(path.basename(file), /\.(wgt|zip)$/);
  // The licences of preact and the font ship with them.
  const notices = entryText(archive, "THIRD-PARTY-NOTICES.txt");
  assert.match(notices, /^preact \d+\.\d+\.\d+ \(MIT\)/m);
  assert.match(notices, /SIL OPEN FONT LICENSE Version 1\.1/);
  // A square icon with its own rounded corners: a TV draws every app icon as a square.
  const icon = core.zip.inflateEntry(
    core.zip.readZip(archive).find((item) => item.name === "icon.png")
  );
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20), icon[25]], [512, 512, 6]);
});

test("the service bundle parses as ES5 and exports what Tizen calls", async () => {
  const outDir = tempDir("os-store-build-");
  const { file } = await buildWidget({ outDir, env: {} });
  const code = entryText(readFileSync(file), "service/service.js");
  parse(code, { ecmaVersion: 5 });
  const module = { exports: {} };
  new Function("module", "exports", "require", "__dirname", code)(
    module,
    module.exports,
    require,
    "/widget/service"
  );
  for (const name of ["onStart", "onRequest", "onStop", "onExit"]) {
    assert.equal(typeof module.exports[name], "function", name);
  }
});

// A TV keeps the catalog it has only while the store's trusted root has the same hash, and the hash
// is of the root as the bundler wrote it. With another value here each TV forgets its catalog and
// the newest version it has seen: right for a new Sigstore root, a fault after a new bundler.
test("the bundled store still trusts the catalog that a TV has", async () => {
  const { file } = await buildWidget({ outDir: tempDir("os-store-build-"), env: {} });
  const code = entryText(readFileSync(file), "service/service.js");
  const module = { exports: {} };
  new Function(
    "module",
    "exports",
    "require",
    "__dirname",
    code + ";module.exports.sync=createCatalogSync"
  )(module, module.exports, require, "/widget/service");
  const stateDir = tempDir("os-store-trust-");
  const view = {
    entries: [],
    revocations: { revoked: [] },
    fetchedAt: "2026-12-01T00:00:00.000Z",
    expires: "2026-12-02T00:00:00.000Z",
    // what every store since v0.9.0 wrote
    rootDigest: "f562cf695727e9b7aa911d94794d34f9269f220498e5d290ca43e80d5498b7bf"
  };
  writeFileSync(path.join(stateDir, "view.json"), JSON.stringify(view));
  const catalog = module.exports.sync({
    mirrors: [],
    fetch: () => Promise.reject(new Error("offline")),
    stateDir,
    now: () => new Date(view.fetchedAt),
    earlyGroup: () => false
  });
  assert.equal(catalog.current()?.fetchedAt, view.fetchedAt);
});

test("a release build refuses the test-build flag", async () => {
  const outDir = tempDir("os-store-build-");
  await assert.rejects(
    buildWidget({ outDir, env: { TIZENSHELF_RELEASE: "1", TIZENSHELF_TEST_BUILD: "1" } }),
    /release build cannot be a test build/
  );
});

test("a test build can carry a throwaway catalog, and nothing else can", async () => {
  const dir = tempDir("os-store-build-");
  const config = path.join(dir, "test-config.json");
  writeFileSync(
    config,
    JSON.stringify({
      mirrors: ["http://192.0.2.7:8000/", "http://192.0.2.7:8000/"],
      root: { signed: {} },
      tickMs: 54321
    })
  );
  const env = { TIZENSHELF_TEST_BUILD: "1", TIZENSHELF_TEST_CONFIG: config };
  const { file } = await buildWidget({ outDir: dir, env });
  assert.match(entryText(readFileSync(file), "service/service.js"), /http:\/\/192\.0\.2\.7:8000\//);
  assert.match(entryText(readFileSync(file), "service/service.js"), /testArtifactUrl/);
  assert.match(entryText(readFileSync(file), "service/service.js"), /54321/);
  const plain = await buildWidget({ outDir: dir, env: {} });
  const shipped = entryText(readFileSync(plain.file), "service/service.js");
  assert.doesNotMatch(shipped, /192\.0\.2\.7/);
  // The rule that lets a test build fetch packages over http is not in a release bundle at all.
  assert.doesNotMatch(shipped, /testArtifactUrl/);
  await assert.rejects(
    buildWidget({ outDir: dir, env: { TIZENSHELF_TEST_CONFIG: config } }),
    /only goes into a test build/
  );
  await assert.rejects(
    buildWidget({ outDir: dir, env: { ...env, TIZENSHELF_RELEASE: "1" } }),
    /release build cannot be a test build/
  );
});

test("only a test build packs apps with a runtime that publishes its DevTools port", async () => {
  const dir = tempDir("os-store-build-");
  const release = await buildWidget({ outDir: path.join(dir, "a"), env: {} });
  const test = await buildWidget({
    outDir: path.join(dir, "b"),
    env: { TIZENSHELF_TEST_BUILD: "1" }
  });
  const read = (built) => entryText(readFileSync(built.file), "runtime/service.js");
  const shipped = readFileSync(
    path.join(here, "..", "..", "runtime", "dist", "service.js"),
    "utf8"
  );
  assert.equal(read(release), shipped);
  assert.notEqual(read(test), shipped);
  parse(read(test), { ecmaVersion: 5 });
  // The flag is folded to true in the test bundle: the check for it is gone, not just false.
  assert.doesNotMatch(read(test), /typeof TIZENSHELF_TEST_BUILD/);
});

test("signing refuses to write inside the repository", async () => {
  const dir = tempDir("os-store-sign-");
  const input = path.join(dir, "in.bin");
  writeFileSync(input, "x");
  await assert.rejects(
    signLocal(input, path.join(here, "signed.out"), {}),
    /outside the repository/
  );
});

test("the widget carries the release's version, not a constant", async () => {
  assert.equal(widgetVersion({ TIZENSHELF_VERSION: "v0.2.0" }), "0.2.0");
  assert.equal(widgetVersion({ TIZENSHELF_VERSION: "1.4.12-rc.1" }), "1.4.12");
  assert.equal(
    widgetVersion({ TIZENSHELF_VERSION: "0.0.0" }),
    "0.0.1",
    "all zeros is not a version"
  );
  assert.throws(() => widgetVersion({ TIZENSHELF_VERSION: "next" }), /x\.y\.z/);
  const outDir = tempDir("os-store-version-");
  const { file } = await buildWidget({ outDir, env: { TIZENSHELF_VERSION: "v0.2.0" } });
  const read = core.configXml.readConfigXml(entryText(readFileSync(file), "config.xml"));
  assert.equal(read.version, "0.2.0");
  const own = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  const other = await buildWidget({ outDir, env: {} });
  assert.equal(
    core.configXml.readConfigXml(entryText(readFileSync(other.file), "config.xml")).version,
    widgetVersion({ TIZENSHELF_VERSION: own })
  );
});

test("a release build of the store finds itself in the catalog by its version", async () => {
  const { sameVersion } = require("../build/service/catalog-sync.js");
  const outDir = tempDir("os-store-release-");
  // Every installer path builds the store here with its job's env: the .wgt (release.yml), the
  // Android APK (android.mjs) and the desktop installers (build-sea.mjs).
  const env = { TIZENSHELF_RELEASE: "1", TIZENSHELF_VERSION: "v0.5.2" };
  const { file } = await buildWidget({ outDir, env });
  const own = core.configXml.readConfigXml(entryText(readFileSync(file), "config.xml")).version;
  assert.ok(sameVersion("v0.5.2", own), own);
  assert.ok(!sameVersion("v0.5.1", own), own);
  // and it tells the page it is a release (Settings marks any other build as a test build)
  const service = entryText(readFileSync(file), "service/service.js");
  assert.doesNotMatch(service, /TIZENSHELF_RELEASE_BUILD/);
  // A release build that lost its tag would call itself 0.0.1 and never match: it is refused.
  for (const version of [undefined, "", "main", "0.0.0"])
    await assert.rejects(
      buildWidget({ outDir, env: { TIZENSHELF_RELEASE: "1", TIZENSHELF_VERSION: version } }),
      /TIZENSHELF_VERSION/
    );
});
